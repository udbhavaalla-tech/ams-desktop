import { queryTestDatabase } from "./database-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AmsDatabase } from '../electron/database';
import { filterDelegatedTasks, sortDelegatedTasks, type DelegatedTask } from '../src/shared/taskDelegation';

const electronState = vi.hoisted(() => ({ userDataPath: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => electronState.userDataPath,
    isPackaged: false,
  },
}));

describe('task delegation and Director review', () => {
  let database: AmsDatabase;
  let userDataPath = '';
  let initialized = false;

  beforeEach(async () => {
    userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-task-delegation-'));
    electronState.userDataPath = userDataPath;
    const { AmsDatabase: Database } = await import('../electron/database');
    database = new Database();
    await database.initialize();
    initialized = true;
  });

  afterEach(() => {
    if (initialized) database.close();
    initialized = false;
    if (userDataPath) fs.rmSync(userDataPath, { recursive: true, force: true });
  });

  async function createAgent(name: string, divisionId?: number): Promise<number> {
    const division = divisionId ?? Number((await database.list('ai_divisions'))[0].id);
    const agent = await database.saveAgent(undefined, {
      name,
      primary_division_id: division,
      role: 'Test agent',
      responsibility: 'Only perform explicitly assigned work',
    }, [], []) as Record<string, unknown>;
    return Number(agent.id);
  }

  async function createTool(): Promise<number> {
    const tool = await database.create('ai_tools', {
      name: 'User-selected tool',
      provider: 'Test provider',
      category: 'Research',
      access_type: 'Web',
    }) as Record<string, unknown>;
    return Number(tool.id);
  }

  it('migrates delegation, submissions, reviews and timeline tables on a disposable DB', async () => {
    const migrations = await queryTestDatabase(database, 'SELECT id, name FROM schema_migrations ORDER BY id') as Array<Record<string, unknown>>;
    expect(migrations.some(item => Number(item.id) === 6 && item.name === 'task_delegation_and_director_review')).toBe(true);
    for (const table of ['task_workflows', 'task_tools', 'task_submissions', 'task_reviews', 'task_activity']) {
      expect((await queryTestDatabase(database,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
        [table],
      ))).toHaveLength(1);
    }
    const columns = await queryTestDatabase(database, "SELECT name FROM pragma_table_info('agent_tasks')");
    expect(columns.some((column: any) => column.name === 'responsibility')).toBe(true);
    const workflowColumns = await queryTestDatabase(database, "SELECT name FROM pragma_table_info('task_workflows')");
    expect(workflowColumns.some((column: any) => column.name === 'notes')).toBe(true);
  });

  it('keeps individual assignment responsibility and history during multi-agent reassignment', async () => {
    const [agentA, agentB, agentC] = await Promise.all([
      createAgent('Agent A'),
      createAgent('Agent B'),
      createAgent('Agent C'),
    ]);
    const toolId = await createTool();
    const task = await database.saveDelegatedTask(undefined, {
      title: 'Review supplied references',
      description: 'Use only the references attached by the Director.',
      project_id: null,
      division_id: null,
      modality: 'text',
      priority: 'high',
      due_at: '2026-12-10T12:00:00.000Z',
      input_reference: 'https://example.invalid/reference',
      expected_output: 'A cited summary',
      notes: 'Do not invent sources.',
      execution_status: 'assigned',
    }, [
      { agent_id: agentA, responsibility: 'Extract source claims' },
      { agent_id: agentB, responsibility: 'Check the supplied citations' },
    ], [toolId]);

    expect(await database.list('task_tools')).toHaveLength(1);
    expect(await database.get('task_workflows', Number(task.id))).toMatchObject({
      review_status: 'not_submitted',
      notes: 'Do not invent sources.',
    });
    expect((await database.list('agent_tasks')).map((row: any) => row.responsibility).sort()).toEqual([
      'Extract source claims',
      'Check the supplied citations',
    ].sort());
    expect(() => database.saveDelegatedTask(Number(task.id), {
      title: 'Review supplied references',
      execution_status: 'assigned',
    }, [], [])).toThrow(/at least one agent/i);

    await database.saveDelegatedTask(Number(task.id), {
      title: 'Review supplied references',
      description: 'Use only the references attached by the Director.',
      project_id: null,
      division_id: null,
      modality: 'text',
      priority: 'high',
      due_at: '2026-12-10T12:00:00.000Z',
      input_reference: 'https://example.invalid/reference',
      expected_output: 'A cited summary',
      execution_status: 'assigned',
    }, [
      { agent_id: agentA, responsibility: 'Write the cited summary' },
      { agent_id: agentC, responsibility: 'Cross-check the source claims' },
    ], [toolId]);

    expect((await database.get('task_workflows', Number(task.id))).notes).toBe('Do not invent sources.');
    const assignmentHistory = await database.list('agent_tasks', 'id ASC') as Array<Record<string, unknown>>;
    expect(assignmentHistory).toHaveLength(4);
    expect(assignmentHistory.filter(row => row.status === 'cancelled')).toHaveLength(2);
    expect(assignmentHistory.filter(row => row.status === 'assigned').map(row => row.responsibility)).toEqual([
      'Write the cited summary',
      'Cross-check the source claims',
    ]);
    expect((await database.list('task_activity')).some((row: any) => row.event_type === 'contributor_removed')).toBe(true);
    expect((await database.list('task_activity')).some((row: any) => row.event_type === 'assignment_changed')).toBe(true);
  });

  it('runs the complete multi-agent submission, revision, review, approval and persistence lifecycle', async () => {
    const agentA = await createAgent('Submitting agent');
    const agentB = await createAgent('Contributing agent');
    const task = await database.saveDelegatedTask(undefined, {
      title: 'Prepare requested deliverable',
      description: 'Produce the requested output.',
      execution_status: 'assigned',
      expected_output: 'A reviewed deliverable',
      modality: 'text',
    }, [
      { agent_id: agentA, responsibility: 'Draft the deliverable' },
      { agent_id: agentB, responsibility: 'Check the provided inputs' },
    ], []);
    const taskId = Number(task.id);

    expect(() => database.transitionTask(taskId, 'completed')).toThrow(/submissions are required/i);
    database.transitionTask(taskId, 'in_progress');
    expect((await database.get('task_workflows', taskId)).started_at).toBeTruthy();
    expect((await database.list('agent_tasks')).every((row: any) => row.status === 'working')).toBe(true);
    database.transitionTask(taskId, 'waiting');
    expect((await database.list('agent_tasks')).every((row: any) => row.status === 'assigned')).toBe(true);
    database.transitionTask(taskId, 'in_progress');
    expect((await database.list('agent_tasks')).every((row: any) => row.status === 'working')).toBe(true);

    const firstAssignment = (await database.list('agent_tasks', 'id ASC') as Array<Record<string, unknown>>)
      .find(row => Number(row.agent_id) === agentA && row.status === 'working')!;
    const firstSubmission = await database.submitTask(taskId, Number(firstAssignment.id), 'Draft v1', 'Initial submission');
    let workflow = await database.get('task_workflows', taskId);
    expect(firstSubmission.revision_number).toBe(1);
    expect(workflow.execution_status).toBe('completed');
    expect(workflow.review_status).toBe('submitted');
    expect(workflow.review_status).not.toBe('approved');
    expect(workflow.submitted_by_assignment_id).toBe(firstAssignment.id);
    expect(workflow.submitted_at).toBeTruthy();
    expect(() => database.saveDelegatedTask(taskId, {
      title: 'Prepare requested deliverable',
      execution_status: 'completed',
    }, [], [])).toThrow(/submitted for Director review/i);

    await database.reviewTask(taskId, 'feedback', 'Please add the source list.');
    workflow = await database.get('task_workflows', taskId);
    expect(workflow.review_status).toBe('submitted');
    expect(await database.list('task_reviews')).toHaveLength(1);

    await database.reviewTask(taskId, 'revision_requested', 'Add a source list and clarify the second claim.');
    workflow = await database.get('task_workflows', taskId);
    expect(workflow.review_status).toBe('revision_requested');
    expect(workflow.execution_status).toBe('in_progress');
    const revisionAssignment = (await database.list('agent_tasks', 'id DESC') as Array<Record<string, unknown>>)
      .find(row => Number(row.agent_id) === agentA && row.status === 'working')!;
    const secondSubmission = await database.submitTask(taskId, Number(revisionAssignment.id), 'Draft v2 with source list', 'Revision requested by Director');
    expect(secondSubmission.revision_number).toBe(2);
    workflow = await database.get('task_workflows', taskId);
    expect(workflow.review_status).toBe('submitted');
    expect(workflow.execution_status).toBe('completed');
    expect(await database.list('task_submissions')).toHaveLength(2);

    await database.reviewTask(taskId, 'approved', 'Approved.');
    workflow = await database.get('task_workflows', taskId);
    expect(workflow.review_status).toBe('approved');
    expect(workflow.execution_status).toBe('completed');
    expect(workflow.reviewed_by).toBe('Director');
    expect(() => database.delete('tasks', taskId)).toThrow(/history cannot be deleted/i);
    const submissionId = Number((await database.list('task_submissions', 'id ASC') as Array<Record<string, unknown>>)[0].id);
    const reviewId = Number((await database.list('task_reviews', 'id ASC') as Array<Record<string, unknown>>)[0].id);
    const activityId = Number((await database.list('task_activity', 'id ASC') as Array<Record<string, unknown>>)
      .find(row => Number(row.task_id) === taskId)!.id);
    const assignmentId = Number((await database.list('agent_tasks', 'id ASC') as Array<Record<string, unknown>>)
      .find(row => Number(row.task_id) === taskId)!.id);
    expect(() => database.delete('task_submissions', submissionId)).toThrow(/history cannot be deleted/i);
    expect(() => database.delete('task_reviews', reviewId)).toThrow(/history cannot be deleted/i);
    expect(() => database.delete('task_activity', activityId)).toThrow(/history cannot be deleted/i);
    expect(() => database.delete('agent_tasks', assignmentId)).toThrow(/history records/i);
    expect(() => database.delete('ai_agents', agentA)).toThrow(/archive them instead/i);

    const history = await database.list('task_activity', 'created_at ASC, id ASC') as Array<Record<string, unknown>>;
    const events = history.filter(event => Number(event.task_id) === taskId).map(event => event.event_type);
    expect(events).toEqual(expect.arrayContaining([
      'task_created',
      'execution_status_changed',
      'submitted_for_review',
      'review_feedback',
      'review_revision_requested',
      'review_approved',
    ]));
    expect(events.indexOf('review_feedback')).toBeLessThan(events.indexOf('review_revision_requested'));
    expect(events.indexOf('review_revision_requested')).toBeLessThan(events.indexOf('review_approved'));

    database.close();
    initialized = false;
    const { AmsDatabase: Database } = await import('../electron/database');
    database = new Database();
    await database.initialize();
    initialized = true;
    expect(await database.get('task_workflows', taskId)).toMatchObject({
      execution_status: 'completed',
      review_status: 'approved',
      actual_output: 'Draft v2 with source list',
    });
    expect((await database.list('task_submissions')).filter((row: any) => Number(row.task_id) === taskId)).toHaveLength(2);
    expect((await database.list('task_reviews')).filter((row: any) => Number(row.task_id) === taskId)).toHaveLength(3);
    expect((await database.list('agent_tasks')).filter((row: any) => Number(row.task_id) === taskId)).toHaveLength(3);
  });

  it('records rejection separately from completion and closes remaining contributors without deleting history', async () => {
    const [agentA, agentB] = await Promise.all([createAgent('Rejectable agent'), createAgent('Other contributor')]);
    const task = await database.saveDelegatedTask(undefined, {
      title: 'Rejected deliverable',
      execution_status: 'assigned',
    }, [
      { agent_id: agentA, responsibility: 'Prepare draft' },
      { agent_id: agentB, responsibility: 'Check draft' },
    ], []);
    const first = (await database.list('agent_tasks', 'id ASC') as Array<Record<string, unknown>>)[0];
    await database.submitTask(Number(task.id), Number(first.id), 'Submitted output');
    await database.reviewTask(Number(task.id), 'rejected', 'This does not meet the stated requirements.');

    const workflow = await database.get('task_workflows', Number(task.id));
    const history = (await database.list('agent_tasks') as Array<Record<string, unknown>>).filter(row => Number(row.task_id) === Number(task.id));
    expect(workflow.execution_status).toBe('completed');
    expect(workflow.review_status).toBe('rejected');
    expect(history.filter(row => row.status === 'cancelled')).toHaveLength(1);
    expect(history).toHaveLength(2);
    expect((await database.list('task_reviews'))[0]).toMatchObject({
      decision: 'rejected',
      reviewed_by: 'Director',
      feedback: 'This does not meet the stated requirements.',
    });
  });

  it('filters delegated tasks by search, statuses, assignment, division, project and priority', () => {
    const tasks = [
      {
        id: 1, title: 'Research sources', description: 'Find supplied papers', subject_id: null, priority: 'high',
        estimated_minutes: null, notes: null, due_at: null,
        project_id: 3, division_id: 1, modality: 'text', execution_status: 'in_progress', review_status: 'not_submitted',
        input_reference: 'ref', expected_output: null, actual_output: null, started_at: null, completed_at: null, submitted_at: null,
      },
      {
        id: 2, title: 'Write summary', description: null, subject_id: null, priority: 'medium',
        estimated_minutes: null, notes: null, due_at: null,
        project_id: 4, division_id: 2, modality: 'text', execution_status: 'completed', review_status: 'submitted',
        input_reference: null, expected_output: null, actual_output: 'Draft', started_at: null, completed_at: null, submitted_at: null,
      },
    ] as DelegatedTask[];
    const assignments = [
      { task_id: 1, agent_id: 7, status: 'working' },
      { task_id: 2, agent_id: 8, status: 'cancelled' },
    ];
    const filters = { search: '', executionStatus: '', reviewStatus: '', agentId: '', divisionId: '', projectId: '', priority: '' };
    expect(filterDelegatedTasks(tasks, assignments, { ...filters, search: 'supplied papers' }).map(task => task.id)).toEqual([1]);
    expect(filterDelegatedTasks(tasks, assignments, { ...filters, executionStatus: 'completed', reviewStatus: 'submitted' }).map(task => task.id)).toEqual([2]);
    expect(filterDelegatedTasks(tasks, assignments, { ...filters, agentId: '7' }).map(task => task.id)).toEqual([1]);
    expect(filterDelegatedTasks(tasks, assignments, { ...filters, agentId: '8' })).toHaveLength(0);
    expect(filterDelegatedTasks(tasks, assignments, { ...filters, divisionId: '2', projectId: '4', priority: 'medium' }).map(task => task.id)).toEqual([2]);
    expect(sortDelegatedTasks(tasks, 'priority').map(task => task.id)).toEqual([1, 2]);
    expect(sortDelegatedTasks(tasks, 'title').map(task => task.id)).toEqual([1, 2]);
    expect(sortDelegatedTasks(tasks, 'newest').map(task => task.id)).toEqual([2, 1]);
  });
});
