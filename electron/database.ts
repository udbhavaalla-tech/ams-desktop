import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import initSqlJs, { Database, SqlJsStatic, type SqlValue } from 'sql.js';
import { migrations, initialAcademicProfilePreset } from '../src/shared/schema';
import { findTimetableConflict } from '../src/shared/business';

const ENTITY_COLUMNS: Record<string, string[]> = {
  programmes: ['name', 'code', 'description', 'start_date', 'end_date', 'status'],
  semesters: ['programme_id', 'name', 'start_date', 'end_date', 'status'],
  subjects: ['semester_id', 'name', 'code', 'credits', 'color', 'description'],
  units: ['subject_id', 'name', 'description', 'order_index'],
  topics: ['unit_id', 'name', 'completed', 'notes', 'order_index'],
  calendar_events: ['title', 'description', 'event_type', 'start_at', 'end_at', 'all_day', 'subject_id', 'location', 'recurrence', 'color'],
  tasks: ['title', 'description', 'subject_id', 'due_at', 'priority', 'status', 'estimated_minutes'],
  reminders: ['title', 'message', 'scheduled_at', 'recurrence', 'until_at', 'completed', 'entity_type', 'entity_id', 'notification_id'],
  habits: ['name', 'description', 'frequency', 'target', 'color', 'active'],
  habit_entries: ['habit_id', 'entry_date', 'completed', 'count', 'notes'],
  study_sessions: ['subject_id', 'task_id', 'title', 'started_at', 'ended_at', 'duration_minutes', 'elapsed_seconds', 'notes'],
  availability: ['day_of_week', 'start_time', 'end_time', 'label', 'available'],
  timetable_sessions: ['title', 'subject_id', 'day_of_week', 'start_time', 'end_time', 'location', 'recurrence', 'active'],
  ai_divisions: ['name', 'color', 'description', 'active'],
  ai_projects: ['name', 'division_id', 'description', 'status'],
  ai_tools: ['name', 'provider', 'model', 'category', 'access_type', 'modalities', 'capabilities', 'website', 'notes', 'availability_status'],
  ai_agents: ['name', 'avatar', 'model_name', 'primary_division_id', 'role', 'responsibility', 'description', 'specializations', 'capabilities', 'modalities', 'current_status', 'instructions', 'notes'],
  ai_agent_tools: ['agent_id', 'tool_id'],
  ai_agent_projects: ['agent_id', 'project_id'],
  agent_tasks: ['agent_id', 'task_id', 'status', 'assigned_at', 'completed_at', 'notes'],
  task_agents: ['agent_id', 'task_id'],
  agent_activity: ['agent_id', 'activity_type', 'description', 'task_id', 'project_id'],
  work_sessions: ['agent_id', 'task_id', 'started_at', 'ended_at', 'status', 'summary'],
  task_workflows: ['task_id', 'project_id', 'division_id', 'modality', 'execution_status', 'review_status', 'input_reference', 'expected_output', 'notes', 'actual_output', 'started_at', 'completed_at', 'submitted_at', 'submitted_by_assignment_id', 'reviewed_at', 'reviewed_by'],
  task_tools: ['task_id', 'tool_id'],
  task_submissions: ['task_id', 'assignment_id', 'revision_number', 'actual_output', 'notes', 'submitted_at'],
  task_reviews: ['task_id', 'submission_id', 'decision', 'reviewed_by', 'feedback', 'reviewed_at'],
  task_activity: ['task_id', 'event_type', 'actor_type', 'actor_id', 'description', 'created_at'],
};

const TASK_EXECUTION_TRANSITIONS: Record<string, string[]> = {
  inbox: ['planned', 'assigned', 'cancelled'],
  planned: ['inbox', 'assigned', 'in_progress', 'blocked', 'cancelled'],
  assigned: ['planned', 'in_progress', 'waiting', 'blocked', 'cancelled'],
  in_progress: ['assigned', 'waiting', 'blocked', 'cancelled'],
  waiting: ['in_progress', 'blocked', 'cancelled'],
  completed: ['in_progress', 'cancelled'],
  blocked: ['planned', 'assigned', 'in_progress', 'cancelled'],
  cancelled: ['inbox', 'planned'],
};

export class AmsDatabase {
  private db!: Database;
  private SQL!: SqlJsStatic;
  private dataFile: string;

  constructor() {
    this.dataFile = path.join(app.getPath('userData'), 'ams.sqlite');
  }

  async initialize(): Promise<void> {
    const developmentWasmCandidates = [
      path.join(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
      path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    ];
    const wasmPath = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
      : developmentWasmCandidates.find(candidate => fs.existsSync(candidate)) || developmentWasmCandidates[0];
    const SQL: SqlJsStatic = await initSqlJs({
      locateFile: () => wasmPath,
      useOldExtensionFunctions: false,
    });
    this.SQL = SQL;
    if (fs.existsSync(this.dataFile)) {
      this.db = new SQL.Database(fs.readFileSync(this.dataFile));
    } else {
      this.db = new SQL.Database();
    }
    this.db.run('PRAGMA foreign_keys = ON');
    this.runMigrations();
    this.seedInitialProfileIfEmpty();
  }

  private seedInitialProfileIfEmpty(): void {
    const result = this.db.exec('SELECT COUNT(*) FROM programmes');
    if (!result.length || Number(result[0].values[0][0]) === 0) {
      try {
        this.db.run('BEGIN');
        this.db.run(initialAcademicProfilePreset);
        this.db.run("INSERT OR IGNORE INTO schema_migrations (id, name) VALUES (3, 'seed_personal_academic_profile')");
        this.db.run('COMMIT');
        this.persist();
      } catch (error) {
        this.db.run('ROLLBACK');
        throw error;
      }
    } else {
      this.db.run("INSERT OR IGNORE INTO schema_migrations (id, name) VALUES (3, 'seed_personal_academic_profile')");
      this.persist();
    }
  }

  private runMigrations(): void {
    this.db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const [id, name, sql] of migrations) {
      const result = this.db.exec('SELECT id FROM schema_migrations WHERE id = ?', [id]);
      if (!result.length) {
        this.db.run('BEGIN');
        try {
          this.db.run(sql);
          this.db.run('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [id, name]);
          this.db.run('COMMIT');
        } catch (error) {
          this.db.run('ROLLBACK');
          throw error;
        }
      }
    }
    this.persist();
  }

  saveAgent(id: number | undefined, input: Record<string, unknown>, toolIds: number[], projectIds: number[]): unknown {
    const existing = id === undefined ? undefined : this.get('ai_agents', id) as Record<string, unknown> | undefined;
    if (id !== undefined && !existing) throw new Error('Agent not found');
    const normalized = existing ? { ...existing, ...input } : input;
    this.validate('ai_agents', normalized, id);
    const columns = ENTITY_COLUMNS.ai_agents.filter(column => column in input);
    if (!columns.length && !existing) throw new Error('No valid agent fields supplied');

    let agentId = id;
    this.db.run('BEGIN');
    try {
      if (agentId === undefined) {
        this.db.run(
          `INSERT INTO ai_agents (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
          columns.map(column => this.normalizeValue('ai_agents', column, input[column])),
        );
        agentId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
      } else if (columns.length) {
        this.db.run(
          `UPDATE ai_agents SET ${columns.map(column => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [...columns.map(column => this.normalizeValue('ai_agents', column, input[column])), agentId],
        );
      }

      this.db.run('UPDATE ai_agents SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?', [agentId]);
      this.db.run('DELETE FROM ai_agent_tools WHERE agent_id = ?', [agentId]);
      this.db.run('DELETE FROM ai_agent_projects WHERE agent_id = ?', [agentId]);
      for (const toolId of [...new Set(toolIds)]) {
        if (!Number.isInteger(toolId) || toolId <= 0) throw new Error('Invalid AI tool selection');
        this.db.run('INSERT INTO ai_agent_tools(agent_id, tool_id) VALUES (?, ?)', [agentId, toolId]);
      }
      for (const projectId of [...new Set(projectIds)]) {
        if (!Number.isInteger(projectId) || projectId <= 0) throw new Error('Invalid project selection');
        this.db.run('INSERT INTO ai_agent_projects(agent_id, project_id) VALUES (?, ?)', [agentId, projectId]);
      }
      this.db.run(
        'INSERT INTO agent_activity(agent_id, activity_type, description) VALUES (?, ?, ?)',
        [agentId, existing ? 'profile_updated' : 'agent_created', existing ? 'Agent profile updated.' : 'Agent profile created.'],
      );
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    if (agentId === undefined) throw new Error('Could not determine saved agent ID');
    this.persist();
    return this.get('ai_agents', agentId);
  }

  archiveAgent(id: number): unknown {
    const existing = this.get('ai_agents', id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Agent not found');
    if (existing.archived_at) return existing;
    this.db.run('BEGIN');
    try {
      this.db.run(
        `UPDATE ai_agents
         SET archived_at = CURRENT_TIMESTAMP, archived_status = current_status,
             current_status = 'Disabled', last_active_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [id],
      );
      this.db.run(
        'INSERT INTO agent_activity(agent_id, activity_type, description) VALUES (?, ?, ?)',
        [id, 'agent_archived', 'Agent archived.'],
      );
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get('ai_agents', id);
  }

  restoreAgent(id: number): unknown {
    const existing = this.get('ai_agents', id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Agent not found');
    if (!existing.archived_at) return existing;
    this.db.run('BEGIN');
    try {
      this.db.run(
        `UPDATE ai_agents
         SET current_status = COALESCE(NULLIF(archived_status, ''), 'Available'),
             archived_status = NULL, archived_at = NULL, last_active_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [id],
      );
      this.db.run(
        'INSERT INTO agent_activity(agent_id, activity_type, description) VALUES (?, ?, ?)',
        [id, 'agent_restored', 'Agent restored.'],
      );
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get('ai_agents', id);
  }

  saveDelegatedTask(
    id: number | undefined,
    input: Record<string, unknown>,
    assignments: Array<{ agent_id: number; responsibility: string }>,
    toolIds: number[],
  ): Record<string, unknown> {
    const taskColumns = ['title', 'description', 'subject_id', 'due_at', 'priority', 'estimated_minutes'];
    const taskInput = Object.fromEntries(taskColumns.filter(column => column in input).map(column => [column, input[column]]));
    if (typeof taskInput.title !== 'string' || !taskInput.title.trim()) throw new Error('Task title is required');
    if ('priority' in taskInput && !['low', 'medium', 'high'].includes(String(taskInput.priority))) {
      throw new Error('Invalid task priority');
    }
    if ('modality' in input && !['text', 'image', 'audio', 'video', 'multimodal'].includes(String(input.modality))) {
      throw new Error('Invalid task modality');
    }

    const projectId = input.project_id === '' || input.project_id === undefined || input.project_id === null
      ? null
      : Number(input.project_id);
    let divisionId = input.division_id === '' || input.division_id === undefined || input.division_id === null
      ? null
      : Number(input.division_id);
    if (projectId !== null) {
      const project = this.get('ai_projects', projectId) as Record<string, unknown> | undefined;
      if (!project) throw new Error('Selected project does not exist');
      if (divisionId !== null && divisionId !== Number(project.division_id)) {
        throw new Error('Task division must match the selected project division');
      }
      divisionId = Number(project.division_id);
    }

    const executionStatuses = ['inbox', 'planned', 'assigned', 'in_progress', 'waiting', 'completed', 'blocked', 'cancelled'];
    const existing = id === undefined ? undefined : this.get('tasks', id) as Record<string, unknown> | undefined;
    if (id !== undefined && !existing) throw new Error('Task not found');
    const currentWorkflow = id === undefined ? undefined : this.get('task_workflows', id) as Record<string, unknown> | undefined;
    const requestedStatus = typeof input.execution_status === 'string'
      ? input.execution_status
      : String(currentWorkflow?.execution_status || (assignments.length ? 'assigned' : 'inbox'));
    if (!executionStatuses.includes(requestedStatus)) throw new Error('Invalid task execution status');
    if (requestedStatus === 'completed' && currentWorkflow?.execution_status !== 'completed') {
      throw new Error('Agent submissions are required to complete a task');
    }
    if (currentWorkflow?.review_status === 'submitted') {
      throw new Error('A task submitted for Director review cannot be changed until it is reviewed');
    }
    if (currentWorkflow && ['approved', 'rejected'].includes(String(currentWorkflow.review_status))) {
      throw new Error('A task with a final Director decision is read-only');
    }
    if (currentWorkflow && requestedStatus !== currentWorkflow.execution_status &&
      !TASK_EXECUTION_TRANSITIONS[String(currentWorkflow.execution_status)]?.includes(requestedStatus)) {
      throw new Error('Invalid task execution status transition');
    }

    const normalizedAssignments = new Map<number, string>();
    for (const assignment of assignments) {
      if (!Number.isInteger(assignment.agent_id) || assignment.agent_id <= 0) throw new Error('Invalid agent assignment');
      if (normalizedAssignments.has(assignment.agent_id)) throw new Error('An agent can only be assigned once per task');
      const agent = this.get('ai_agents', assignment.agent_id) as Record<string, unknown> | undefined;
      if (!agent || agent.archived_at || agent.current_status === 'Disabled') throw new Error('Selected agent is unavailable');
      const responsibility = String(assignment.responsibility || '').trim();
      if (!responsibility) throw new Error(`Responsibility is required for ${String(agent.name)}`);
      normalizedAssignments.set(assignment.agent_id, responsibility);
    }
    const uniqueTools = [...new Set(toolIds)];
    for (const toolId of uniqueTools) {
      if (!Number.isInteger(toolId) || toolId <= 0 || !this.get('ai_tools', toolId)) {
        throw new Error('Selected AI tool does not exist');
      }
    }
    if (requestedStatus === 'assigned' && normalizedAssignments.size === 0) {
      throw new Error('Assign at least one agent before marking a task assigned');
    }
    if (requestedStatus === 'in_progress' && normalizedAssignments.size === 0) {
      throw new Error('Assign at least one agent before starting delegated work');
    }
    if (requestedStatus === 'cancelled') normalizedAssignments.clear();

    let taskId = id;
    this.db.run('BEGIN');
    try {
      if (taskId === undefined) {
        const columns = taskColumns.filter(column => column in taskInput);
        const values = columns.map(column => this.sqlValue(taskInput[column]));
        this.db.run(
          `INSERT INTO tasks (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
          values,
        );
        taskId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
        this.db.run(
          `INSERT INTO task_workflows(
             task_id, project_id, division_id, modality, execution_status, input_reference, expected_output, notes, started_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [taskId, projectId, divisionId, String(input.modality || 'text'), requestedStatus,
           this.sqlValue(input.input_reference), this.sqlValue(input.expected_output), this.sqlValue(input.notes), this.sqlValue(input.started_at)],
        );
        this.recordTaskActivity(taskId, 'task_created', 'director', null, 'Delegated task created.');
      } else {
        const columns = taskColumns.filter(column => column in taskInput);
        if (columns.length) {
          this.db.run(
            `UPDATE tasks SET ${columns.map(column => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [...columns.map(column => this.sqlValue(taskInput[column])), taskId],
          );
        }
        if (!currentWorkflow) {
          this.db.run(
            `INSERT INTO task_workflows(
               task_id, project_id, division_id, modality, execution_status, input_reference, expected_output, notes, started_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [taskId, projectId, divisionId, String(input.modality || 'text'), requestedStatus,
              this.sqlValue(input.input_reference), this.sqlValue(input.expected_output), this.sqlValue(input.notes), this.sqlValue(input.started_at)],
          );
          this.recordTaskActivity(taskId, 'task_created', 'director', null, 'Task added to delegation workflow.');
        } else {
          const nextProjectId = 'project_id' in input ? projectId : this.sqlValue(currentWorkflow.project_id);
          const nextDivisionId = 'division_id' in input || 'project_id' in input ? divisionId : this.sqlValue(currentWorkflow.division_id);
          const nextModality = 'modality' in input ? String(input.modality || 'text') : String(currentWorkflow.modality);
          const nextInputReference = 'input_reference' in input ? this.sqlValue(input.input_reference) : this.sqlValue(currentWorkflow.input_reference);
          const nextExpectedOutput = 'expected_output' in input ? this.sqlValue(input.expected_output) : this.sqlValue(currentWorkflow.expected_output);
          const nextNotes = 'notes' in input ? this.sqlValue(input.notes) : this.sqlValue(currentWorkflow.notes);
          const nextStartedAt = 'started_at' in input ? this.sqlValue(input.started_at) : this.sqlValue(currentWorkflow.started_at);
          const statusChanged = requestedStatus !== currentWorkflow.execution_status;
          if (columns.length || 'project_id' in input || 'division_id' in input || 'modality' in input ||
            'input_reference' in input || 'expected_output' in input || 'notes' in input || statusChanged) {
            this.recordTaskActivity(taskId, 'task_updated', 'director', null, 'Delegated task details updated.');
          }
          const starting = requestedStatus === 'in_progress' && !currentWorkflow.started_at;
          this.db.run(
            `UPDATE task_workflows
             SET project_id = ?, division_id = ?, modality = ?, execution_status = ?,
                 input_reference = ?, expected_output = ?, notes = ?, started_at = COALESCE(?, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE started_at END),
                 updated_at = CURRENT_TIMESTAMP
             WHERE task_id = ?`,
            [this.sqlValue(nextProjectId), this.sqlValue(nextDivisionId), nextModality, requestedStatus, nextInputReference, nextExpectedOutput, nextNotes, nextStartedAt, starting ? 1 : 0, taskId],
          );
          if (statusChanged) this.recordTaskActivity(taskId, 'execution_status_changed', 'director', null, `Execution status changed to ${requestedStatus}.`);
        }
      }

      const status = requestedStatus === 'in_progress' || requestedStatus === 'waiting' || requestedStatus === 'blocked'
        ? 'in_progress'
        : requestedStatus === 'completed' ? 'completed' : 'pending';
      this.db.run('UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [status, taskId]);

      const activeAssignments = this.rows(
        'agent_tasks',
        "SELECT id, agent_id, responsibility FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working')",
        [taskId],
      ) as Array<Record<string, unknown>>;
      for (const active of activeAssignments) {
        const agentId = Number(active.agent_id);
        const responsibility = normalizedAssignments.get(agentId);
        if (responsibility === active.responsibility) {
          normalizedAssignments.delete(agentId);
          continue;
        }
        this.db.run(
          `UPDATE agent_tasks SET status = 'cancelled', notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [responsibility ? 'Responsibility changed; previous assignment retained in history.' : 'Contributor removed; assignment retained in history.', Number(active.id)],
        );
        this.recordTaskActivity(
          taskId,
          responsibility ? 'assignment_changed' : 'contributor_removed',
          'director',
          null,
          responsibility ? `Responsibility changed for agent ${agentId}; prior assignment retained.` : `Agent ${agentId} removed; prior assignment retained.`,
        );
      }
      for (const [agentId, responsibility] of normalizedAssignments) {
        this.db.run(
          `INSERT INTO agent_tasks(agent_id, task_id, status, responsibility)
           VALUES (?, ?, 'assigned', ?)`,
          [agentId, taskId, responsibility],
        );
        this.recordTaskActivity(taskId, 'contributor_assigned', 'director', null, `Agent ${agentId} assigned.`);
      }

      this.syncAssignmentStatuses(taskId, requestedStatus);

      const existingTools = (this.rows('task_tools', 'SELECT tool_id FROM task_tools WHERE task_id = ?', [taskId]) as Array<{ tool_id: number }>)
        .map(row => Number(row.tool_id));
      if (existingTools.length !== uniqueTools.length || existingTools.some(toolId => !uniqueTools.includes(toolId))) {
        this.db.run('DELETE FROM task_tools WHERE task_id = ?', [taskId]);
        for (const toolId of uniqueTools) this.db.run('INSERT INTO task_tools(task_id, tool_id) VALUES (?, ?)', [taskId, toolId]);
        this.recordTaskActivity(taskId, 'tools_changed', 'director', null, 'Related AI tools updated.');
      }
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.db.run('COMMIT');
    if (taskId === undefined) throw new Error('Could not determine task ID');
    this.persist();
    return this.get('tasks', taskId) as Record<string, unknown>;
  }

  transitionTask(taskId: number, status: string): void {
    const workflow = this.get('task_workflows', taskId) as Record<string, unknown> | undefined;
    if (!workflow) throw new Error('Delegated task not found');
    if (status === 'completed') throw new Error('Agent submissions are required to complete a task');
    if (!TASK_EXECUTION_TRANSITIONS[String(workflow.execution_status)]?.includes(status)) throw new Error('Invalid task execution status transition');
    if (workflow.review_status === 'submitted') throw new Error('A task submitted for Director review cannot be changed until it is reviewed');
    if (['approved', 'rejected'].includes(String(workflow.review_status))) throw new Error('A task with a final Director decision is read-only');
    if (status === 'assigned' && !this.rows(
      'agent_tasks',
      "SELECT id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working')",
      [taskId],
    ).length) throw new Error('Assign at least one agent before marking a task assigned');
    if (status === 'in_progress' && !this.rows(
      'agent_tasks',
      "SELECT id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working')",
      [taskId],
    ).length) throw new Error('Assign at least one agent before starting delegated work');
    this.db.run('BEGIN');
    try {
      this.db.run(
        `UPDATE task_workflows
         SET execution_status = ?, started_at = CASE WHEN ? = 'in_progress' AND started_at IS NULL THEN CURRENT_TIMESTAMP ELSE started_at END,
             updated_at = CURRENT_TIMESTAMP WHERE task_id = ?`,
        [status, status, taskId],
      );
      const legacyStatus = status === 'in_progress' || status === 'waiting' || status === 'blocked' ? 'in_progress' : 'pending';
      this.db.run('UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [legacyStatus, taskId]);
      this.syncAssignmentStatuses(taskId, status);
      this.recordTaskActivity(taskId, 'execution_status_changed', 'director', null, `Execution status changed to ${status}.`);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
  }

  submitTask(taskId: number, assignmentId: number, actualOutput: string, notes = ''): Record<string, unknown> {
    const output = actualOutput.trim();
    if (!output) throw new Error('Submission output is required');
    const workflow = this.get('task_workflows', taskId) as Record<string, unknown> | undefined;
    if (!workflow) throw new Error('Delegated task not found');
    if (!['in_progress', 'assigned', 'waiting'].includes(String(workflow.execution_status))) {
      throw new Error('Task must be assigned or in progress before submission');
    }
    if (!['not_submitted', 'revision_requested'].includes(String(workflow.review_status))) {
      throw new Error('Task is not ready for submission');
    }
    const assignment = this.get('agent_tasks', assignmentId) as Record<string, unknown> | undefined;
    if (!assignment || Number(assignment.task_id) !== taskId || !['assigned', 'working'].includes(String(assignment.status))) {
      throw new Error('Active task assignment not found');
    }
    const agentId = Number(assignment.agent_id);
    let submissionId = 0;
    this.db.run('BEGIN');
    try {
      const latestRevision = Number(this.db.exec(
        'SELECT COALESCE(MAX(revision_number), 0) FROM task_submissions WHERE task_id = ?',
        [taskId],
      )[0].values[0][0]);
      this.db.run(
        `INSERT INTO task_submissions(task_id, assignment_id, revision_number, actual_output, notes)
         VALUES (?, ?, ?, ?, ?)`,
        [taskId, assignmentId, latestRevision + 1, output, notes],
      );
      submissionId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
      this.db.run(
        `UPDATE agent_tasks SET status = 'completed', completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [assignmentId],
      );
      this.db.run(
        `UPDATE task_workflows
         SET actual_output = ?, execution_status = 'completed', review_status = 'submitted',
             completed_at = CURRENT_TIMESTAMP, submitted_at = CURRENT_TIMESTAMP,
             submitted_by_assignment_id = ?, reviewed_at = NULL, reviewed_by = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE task_id = ?`,
        [output, assignmentId, taskId],
      );
      this.db.run('UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', ['completed', taskId]);
      this.recordTaskActivity(taskId, 'submitted_for_review', 'agent', agentId, `Agent ${agentId} submitted revision ${latestRevision + 1}.`);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get('task_submissions', submissionId) as Record<string, unknown>;
  }

  reviewTask(taskId: number, decision: string, feedback: string, reviewedBy = 'Director'): Record<string, unknown> {
    if (!['approved', 'revision_requested', 'rejected', 'feedback'].includes(decision)) throw new Error('Invalid review decision');
    if (decision !== 'approved' && !feedback.trim()) throw new Error('Feedback is required for this review action');
    const workflow = this.get('task_workflows', taskId) as Record<string, unknown> | undefined;
    if (!workflow || workflow.review_status !== 'submitted') throw new Error('Task is not awaiting Director review');
    const submission = this.rows(
      'task_submissions',
      'SELECT * FROM task_submissions WHERE task_id = ? ORDER BY revision_number DESC LIMIT 1',
      [taskId],
    )[0] as Record<string, unknown> | undefined;
    if (!submission) throw new Error('Task submission history is missing');
    const reviewer = reviewedBy.trim();
    if (!reviewer) throw new Error('Reviewer name is required');

    let reviewId = 0;
    this.db.run('BEGIN');
    try {
      this.db.run(
        'INSERT INTO task_reviews(task_id, submission_id, decision, reviewed_by, feedback) VALUES (?, ?, ?, ?, ?)',
        [taskId, Number(submission.id), decision, reviewer, feedback.trim()],
      );
      reviewId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
      if (decision !== 'feedback') {
        const nextReviewStatus = decision;
        const executionStatus = decision === 'revision_requested' ? 'in_progress' : 'completed';
        this.db.run(
          `UPDATE task_workflows
           SET review_status = ?, execution_status = ?, completed_at = CASE WHEN ? = 'in_progress' THEN NULL ELSE completed_at END,
               reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ?, updated_at = CURRENT_TIMESTAMP
           WHERE task_id = ?`,
          [nextReviewStatus, executionStatus, executionStatus, reviewer, taskId],
        );
        this.db.run('UPDATE tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [executionStatus === 'completed' ? 'completed' : 'in_progress', taskId]);
        if (decision === 'revision_requested') {
          const oldAssignmentId = Number(submission.assignment_id);
          const oldAssignment = this.get('agent_tasks', oldAssignmentId) as Record<string, unknown> | undefined;
          if (oldAssignment && !this.rows(
            'agent_tasks',
            "SELECT id FROM agent_tasks WHERE task_id = ? AND agent_id = ? AND status IN ('assigned','working')",
            [taskId, Number(oldAssignment.agent_id)],
          ).length) {
            this.db.run(
              `INSERT INTO agent_tasks(agent_id, task_id, status, responsibility)
               VALUES (?, ?, 'working', ?)`,
              [Number(oldAssignment.agent_id), taskId, String(oldAssignment.responsibility || 'Complete the requested revision.')],
            );
          }
          this.syncAssignmentStatuses(taskId, executionStatus);
        } else {
          const unfinished = this.rows(
            'agent_tasks',
            "SELECT id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working')",
            [taskId],
          ) as Array<{ id: number }>;
          for (const assignment of unfinished) {
            this.db.run(
              `UPDATE agent_tasks SET status = 'cancelled', notes = 'Closed after final Director decision.', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
              [Number(assignment.id)],
            );
          }
        }
      } else {
        this.db.run(
          'UPDATE task_workflows SET reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ?, updated_at = CURRENT_TIMESTAMP WHERE task_id = ?',
          [reviewer, taskId],
        );
      }
      this.recordTaskActivity(taskId, `review_${decision}`, 'director', null, `${reviewer} recorded ${decision.replaceAll('_', ' ')}${feedback.trim() ? `: ${feedback.trim()}` : '.'}`);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get('task_reviews', reviewId) as Record<string, unknown>;
  }

  private recordTaskActivity(taskId: number, eventType: string, actorType: 'director' | 'agent' | 'system', actorId: number | null, description: string): void {
    this.db.run(
      'INSERT INTO task_activity(task_id, event_type, actor_type, actor_id, description) VALUES (?, ?, ?, ?, ?)',
      [taskId, eventType, actorType, actorId, description],
    );
  }

  private syncAssignmentStatuses(taskId: number, executionStatus: string): void {
    if (executionStatus === 'cancelled') {
      this.db.run(
        `UPDATE agent_tasks
         SET status = 'cancelled', notes = 'Task cancelled; assignment retained in history.', updated_at = CURRENT_TIMESTAMP
         WHERE task_id = ? AND status IN ('assigned','working')`,
        [taskId],
      );
      return;
    }
    const assignmentStatus = executionStatus === 'in_progress' ? 'working' : 'assigned';
    this.db.run(
      `UPDATE agent_tasks SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE task_id = ? AND status IN ('assigned','working') AND status != ?`,
      [assignmentStatus, taskId, assignmentStatus],
    );
  }

  list(entity: string, orderBy = 'id DESC'): unknown[] {
    this.assertEntity(entity);
    const safeOrder = /^[a-zA-Z_ ,]+$/.test(orderBy) ? orderBy : 'id DESC';
    return this.rows(entity, `SELECT * FROM ${entity} ORDER BY ${safeOrder}`);
  }

  get(entity: string, id: number): unknown | undefined {
    this.assertEntity(entity);
    const primaryKey = entity === 'task_workflows' ? 'task_id' : 'id';
    return this.rows(entity, `SELECT * FROM ${entity} WHERE ${primaryKey} = ?`, [id])[0];
  }

  create(entity: string, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    this.validate(entity, input);
    const columns = ENTITY_COLUMNS[entity].filter(column => column in input);
    if (!columns.length) throw new Error('No valid fields supplied');
    this.db.run(
      `INSERT INTO ${entity} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map(column => this.normalizeValue(entity, column, input[column])),
    );
    this.persist();
    return this.get(entity, this.db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0] as number);
  }

  update(entity: string, id: number, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    const existing = this.get(entity, id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Record not found');
    const normalized = { ...existing, ...input };
    this.validate(entity, normalized, id);
    const columns = ENTITY_COLUMNS[entity].filter(column => column in input);
    if (!columns.length) throw new Error('No valid fields supplied');
    const requiredDefaults: Record<string, Record<string, unknown>> = {
      habits: { frequency: 'daily', target: 1, color: '#10b981', active: 1, name: '' },
      programmes: { name: '', status: 'active' },
      semesters: { name: '', status: 'active' },
      subjects: { name: '', semester_id: existing.semester_id, color: '#4f46e5', credits: 0 },
      units: { name: '', subject_id: existing.subject_id, order_index: 0 },
      topics: { name: '', unit_id: existing.unit_id, completed: 0, order_index: 0 },
      calendar_events: { title: '', start_at: existing.start_at, event_type: 'event', all_day: 0, recurrence: 'none', color: '#7c3aed' },
      tasks: { title: '', priority: 'medium', status: 'pending', estimated_minutes: 0 },
      reminders: { title: '', scheduled_at: existing.scheduled_at, recurrence: 'once', completed: 0 },
      habit_entries: { habit_id: existing.habit_id, entry_date: existing.entry_date, completed: 0, count: 0 },
      study_sessions: { title: '', started_at: existing.started_at, duration_minutes: 0, elapsed_seconds: 0 },
      availability: { day_of_week: existing.day_of_week, start_time: existing.start_time, end_time: existing.end_time, available: 1 },
      timetable_sessions: { title: '', day_of_week: existing.day_of_week, start_time: existing.start_time, end_time: existing.end_time, recurrence: 'weekly', active: 1 },
      ai_divisions: { name: '', color: '#8b5cf6', active: 1 },
      ai_projects: { name: '', division_id: existing.division_id, status: 'active' },
      ai_tools: { name: '', provider: '', category: 'General', access_type: 'Web', modalities: '[]', capabilities: '[]', availability_status: 'Available' },
      ai_agents: { name: '', primary_division_id: existing.primary_division_id, role: '', responsibility: '', specializations: '[]', capabilities: '[]', modalities: '[]', current_status: 'Available' },
      ai_agent_tools: { agent_id: existing.agent_id, tool_id: existing.tool_id },
      ai_agent_projects: { agent_id: existing.agent_id, project_id: existing.project_id },
      agent_tasks: { agent_id: existing.agent_id, task_id: existing.task_id, status: 'assigned', assigned_at: existing.assigned_at },
      task_agents: { agent_id: existing.agent_id, task_id: existing.task_id },
      agent_activity: { agent_id: existing.agent_id, activity_type: '', description: '' },
      work_sessions: { agent_id: existing.agent_id, started_at: existing.started_at, status: 'running' },
    };
    const defaults = requiredDefaults[entity] || {};
    this.db.run(
      `UPDATE ${entity} SET ${columns.map(column => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [...columns.map(column => {
        const value = input[column];
        if (['ai_divisions', 'ai_projects', 'ai_tools'].includes(entity) &&
          (value === null || value === undefined || value === '')) {
          if (entity === 'ai_tools' && (column === 'modalities' || column === 'capabilities')) return '';
          return null;
        }
        if (value === null || value === undefined || value === '') {
          const existingValue = existing[column];
          if (existingValue !== null && existingValue !== undefined && existingValue !== '') {
            return this.sqlValue(existingValue);
          }
          if (Object.hasOwn(defaults, column)) return this.sqlValue(defaults[column]);
        }
        return this.normalizeValue(entity, column, value);
      }), id],
    );
    this.persist();
    return this.get(entity, id);
  }

  delete(entity: string, id: number): void {
    this.assertEntity(entity);
    if (entity === 'tasks' && this.get('task_workflows', id)) {
      throw new Error('Delegated tasks with activity or review history cannot be deleted; cancel them instead');
    }
    if (entity === 'ai_agents' && this.rows('agent_tasks', 'SELECT id FROM agent_tasks WHERE agent_id = ? LIMIT 1', [id]).length) {
      throw new Error('Agents with assignment history cannot be deleted; archive them instead');
    }
    if (entity === 'agent_tasks') {
      const assignment = this.get('agent_tasks', id) as Record<string, unknown> | undefined;
      if (assignment && this.get('task_workflows', Number(assignment.task_id))) {
        throw new Error('Delegated task assignments are history records and cannot be deleted');
      }
    }
    if (['task_submissions', 'task_reviews', 'task_activity'].includes(entity)) {
      throw new Error('Delegated task submission, review and activity history cannot be deleted');
    }
    this.db.run(`DELETE FROM ${entity} WHERE id = ?`, [id]);
    this.persist();
  }

  custom(sql: string, params: unknown[] = []): unknown[] {
    const forbidden = /^\s*(insert|update|delete|drop|alter|create|pragma|attach|detach)/i;
    if (forbidden.test(sql)) throw new Error('Only read-only analytical queries are allowed');
    return this.rows('_custom', sql, params);
  }

  backup(destination: string): void {
    fs.writeFileSync(destination, Buffer.from(this.db.export()));
  }

  restore(source: string): void {
    if (!fs.existsSync(source)) throw new Error('Backup file does not exist');
    const restored = new this.SQL.Database(fs.readFileSync(source));
    this.db.close();
    this.db = restored;
    this.db.run('PRAGMA foreign_keys = ON');
    this.runMigrations();
    this.seedInitialProfileIfEmpty();
    this.persist();
  }

  private assertEntity(entity: string): void {
    if (!Object.hasOwn(ENTITY_COLUMNS, entity)) throw new Error(`Unknown entity: ${entity}`);
  }

  private validate(entity: string, input: Record<string, unknown>, excludeId?: number): void {
    const requiredFields: Record<string, string[]> = {
      programmes: ['name'],
      semesters: ['programme_id', 'name'],
      subjects: ['semester_id', 'name'],
      units: ['subject_id', 'name'],
      topics: ['unit_id', 'name'],
      calendar_events: ['title', 'start_at'],
      tasks: ['title'],
      reminders: ['title', 'scheduled_at'],
      habits: ['name'],
      habit_entries: ['habit_id', 'entry_date'],
      study_sessions: ['title', 'started_at'],
      availability: ['day_of_week', 'start_time', 'end_time'],
      timetable_sessions: ['title', 'day_of_week', 'start_time', 'end_time'],
      ai_divisions: ['name'],
      ai_projects: ['name', 'division_id'],
      ai_tools: ['name', 'provider', 'category', 'access_type'],
      ai_agents: ['name', 'primary_division_id', 'role', 'responsibility'],
      ai_agent_tools: ['agent_id', 'tool_id'],
      ai_agent_projects: ['agent_id', 'project_id'],
      agent_tasks: ['agent_id', 'task_id'],
      task_agents: ['agent_id', 'task_id'],
      agent_activity: ['agent_id', 'activity_type', 'description'],
      work_sessions: ['agent_id', 'started_at'],
    };
    for (const field of requiredFields[entity] || []) {
      const value = input[field];
      if (value === null || value === undefined || String(value).trim() === '') {
        throw new Error(`Missing required field: ${field}`);
      }
    }
    if (entity === 'habit_entries') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.entry_date || ''))) throw new Error('Invalid entry date');
    }
    if (entity === 'availability' || entity === 'timetable_sessions') {
      if (input.start_time && input.end_time && String(input.start_time) >= String(input.end_time)) {
        throw new Error('Start time must be before end time');
      }
    }
    if (entity === 'timetable_sessions') {
      const day = Number(input.day_of_week);
      const start = String(input.start_time || '');
      const end = String(input.end_time || '');
      const title = String(input.title || '').trim();
      const active = input.active === undefined || Number(input.active) === 1;
      if (!title) throw new Error('Timetable session title is required');
      if (!start || !end) throw new Error('Timetable start and end times are required');
      if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error('Invalid timetable day');
      const rows = this.rows(entity, 'SELECT id, title, day_of_week, start_time, end_time, active FROM timetable_sessions') as Array<Record<string, unknown>>;
      const conflict = findTimetableConflict(
        { id: excludeId, title, day: String(day), start, end, active: active ? 1 : 0 },
        rows.map(row => ({
          id: Number(row.id),
          title: String(row.title || ''),
          day_of_week: Number(row.day_of_week),
          start_time: String(row.start_time || ''),
          end_time: String(row.end_time || ''),
          active: Number(row.active),
        })),
      );
      if (conflict) throw new Error(conflict);
    }
    if (entity === 'ai_agents' && !['Available', 'Working', 'Waiting', 'Offline', 'Disabled'].includes(String(input.current_status || 'Available'))) {
      throw new Error('Invalid agent availability status');
    }
    if (entity === 'ai_divisions' && input.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(input.color))) {
      throw new Error('Division colour must be a six-digit hex value');
    }
    if (entity === 'ai_projects' && !['active', 'paused', 'completed', 'archived'].includes(String(input.status || 'active'))) {
      throw new Error('Invalid project status');
    }
    if (entity === 'ai_tools' && !['Available', 'Limited', 'Unavailable', 'Disabled'].includes(String(input.availability_status || 'Available'))) {
      throw new Error('Invalid tool availability status');
    }
    if (entity === 'agent_tasks' && !['assigned', 'working', 'completed', 'cancelled'].includes(String(input.status || 'assigned'))) {
      throw new Error('Invalid agent task status');
    }
    if (entity === 'work_sessions' && !['running', 'completed', 'cancelled'].includes(String(input.status || 'running'))) {
      throw new Error('Invalid work session status');
    }
  }

  private rows(_entity: string, sql: string, params: unknown[] = []): unknown[] {
    const statement = this.db.prepare(sql);
    if (params.length) statement.bind(params.map(param => this.sqlValue(param)));
    const result: unknown[] = [];
    while (statement.step()) result.push(statement.getAsObject());
    statement.free();
    return result;
  }

  private sqlValue(value: unknown): SqlValue {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' || typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value instanceof Uint8Array) return value;
    return String(value);
  }

  private normalizeValue(entity: string, column: string, value: unknown): SqlValue {
    if ((entity === 'ai_tools' || entity === 'ai_agents') &&
      ['specializations', 'modalities', 'capabilities'].includes(column)) {
      const encodeList = (items: unknown[]) => entity === 'ai_tools'
        ? items.map(String).map(item => item.trim()).filter(Boolean).join(', ')
        : JSON.stringify(items.map(String).map(item => item.trim()).filter(Boolean));
      if (Array.isArray(value)) return encodeList(value);
      const text = String(value ?? '').trim();
      if (!text) return entity === 'ai_tools' ? '' : '[]';
      try {
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed)) return encodeList(parsed);
      } catch {
        return encodeList(text.split(','));
      }
      return encodeList(text.split(','));
    }
    if (entity === 'ai_tools' && column === 'availability_status' && (value === null || value === undefined || value === '')) return 'Available';
    if (entity === 'ai_projects' && column === 'status' && (value === null || value === undefined || value === '')) return 'active';
    if (entity === 'ai_agents' && column === 'current_status' && (value === null || value === undefined || value === '')) return 'Available';
    if (['ai_divisions', 'ai_projects', 'ai_tools', 'ai_agents'].includes(entity) &&
      (value === null || value === undefined || value === '')) {
      return null;
    }
    return this.sqlValue(value);
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    fs.writeFileSync(this.dataFile, Buffer.from(this.db.export()));
  }

  close(): void {
    this.persist();
    this.db.close();
  }
}
