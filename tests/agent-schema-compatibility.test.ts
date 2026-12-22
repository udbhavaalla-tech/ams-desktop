import { queryTestDatabase } from "./database-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import type { AmsDatabase } from '../electron/database';
import { migrations } from '../src/shared/schema';

const electronState = vi.hoisted(() => ({ userDataPath: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => electronState.userDataPath,
    isPackaged: false,
  },
}));

const remoteSchema = `
  CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO schema_migrations(id, name) VALUES (4, 'ai_agents_corner');
  CREATE TABLE programmes(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, code TEXT, description TEXT, start_date TEXT, end_date TEXT, status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO programmes(id, name) VALUES (1, 'Existing programme');
  CREATE TABLE tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, subject_id INTEGER, due_at TEXT, priority TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'pending', estimated_minutes INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO tasks(id, title) VALUES (42, 'Existing academic task'), (100, 'Another academic task');
  CREATE TABLE ai_divisions(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL DEFAULT '#6366f1', description TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE ai_tools(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, provider TEXT, category TEXT NOT NULL DEFAULT 'Other', model TEXT, access_type TEXT NOT NULL DEFAULT 'Other', modalities TEXT, capabilities TEXT, website TEXT, status TEXT NOT NULL DEFAULT 'active', notes TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE ai_agents(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, avatar TEXT, tool_id INTEGER REFERENCES ai_tools(id) ON DELETE SET NULL, division_id INTEGER REFERENCES ai_divisions(id) ON DELETE SET NULL, role TEXT, purpose TEXT, specialization TEXT, capabilities TEXT, modalities TEXT, status TEXT NOT NULL DEFAULT 'available', system_prompt TEXT, notes TEXT, last_active_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE agent_tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, project TEXT, division_id INTEGER REFERENCES ai_divisions(id) ON DELETE SET NULL, agent_ids TEXT NOT NULL DEFAULT '[]', tool_ids TEXT NOT NULL DEFAULT '[]', priority TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'inbox', modality TEXT, due_at TEXT, started_at TEXT, completed_at TEXT, input_notes TEXT, output_result TEXT, handoff_instructions TEXT, review_notes TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE agent_activity(id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL, description TEXT NOT NULL, agent_id INTEGER REFERENCES ai_agents(id) ON DELETE SET NULL, task_id INTEGER REFERENCES agent_tasks(id) ON DELETE SET NULL, division_id INTEGER REFERENCES ai_divisions(id) ON DELETE SET NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE work_sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', started_at TEXT NOT NULL, last_resumed_at TEXT, paused_at TEXT, ended_at TEXT, elapsed_seconds INTEGER NOT NULL DEFAULT 0, paused_seconds INTEGER NOT NULL DEFAULT 0, task_id INTEGER REFERENCES agent_tasks(id) ON DELETE SET NULL, agent_id INTEGER REFERENCES ai_agents(id) ON DELETE SET NULL, division_id INTEGER REFERENCES ai_divisions(id) ON DELETE SET NULL, summary TEXT, notes TEXT, result TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO ai_divisions(id, name, color, description) VALUES
    (3, 'Green — One For Grind & Growth', '#22c55e', 'Imported division.');
  INSERT INTO ai_tools(id, name, category, access_type, modalities, capabilities, status)
    VALUES (7, 'Legacy tool', 'Research', 'Web', '["text"]', '["search"]', 'active');
  INSERT INTO ai_agents(id, name, tool_id, division_id, role, purpose, specialization, capabilities, modalities, status, system_prompt, notes, last_active_at)
    VALUES
      (11, 'Legacy working agent', 7, 3, 'Researcher', 'Research supplied material', 'science', '["search"]', '["text"]', 'busy', 'Follow supplied sources', 'Agent notes', '2026-11-30T10:00:00.000Z'),
      (12, 'Legacy unassigned agent', NULL, NULL, NULL, NULL, NULL, '[]', '[]', 'available', NULL, NULL, NULL);
  INSERT INTO agent_tasks(id, title, description, project, division_id, agent_ids, tool_ids, priority, status, modality, due_at, started_at, completed_at, input_notes, output_result, handoff_instructions, review_notes, created_at, updated_at)
    VALUES
      (42, 'Legacy review task', 'Task description', 'Project X', 3, '[11,12]', '[7]', 'high', 'review', 'text', '2027-01-02T10:00:00.000Z', '2026-11-30T10:00:00.000Z', NULL, 'Input reference', 'Submitted output', 'Expected handoff', 'Review note', '2026-11-29T10:00:00.000Z', '2026-11-30T10:00:00.000Z'),
      (43, 'Legacy approved status', NULL, NULL, 3, '[11]', '[]', 'medium', 'approved', 'text', NULL, NULL, '2026-11-30T12:00:00.000Z', NULL, NULL, NULL, NULL, '2026-11-29T10:00:00.000Z', '2026-11-30T12:00:00.000Z');
  INSERT INTO agent_activity(id, event_type, description, agent_id, task_id, division_id, created_at)
    VALUES
      (50, 'task_created', 'Legacy task event', 11, 42, 3, '2026-11-29T10:00:00.000Z'),
      (51, 'task_created', 'Legacy event without an agent', NULL, 43, 3, '2026-11-29T11:00:00.000Z');
  INSERT INTO work_sessions(id, title, status, started_at, last_resumed_at, paused_at, ended_at, elapsed_seconds, paused_seconds, task_id, agent_id, division_id, summary, notes, result, created_at, updated_at)
    VALUES
      (60, 'Paused legacy session', 'paused', '2026-11-30T10:00:00.000Z', NULL, '2026-11-30T10:03:00.000Z', NULL, 180, 30, 42, 11, 3, 'Session summary', 'Session notes', 'Session result', '2026-11-30T10:00:00.000Z', '2026-11-30T10:03:00.000Z'),
      (61, 'Legacy session without an agent', 'completed', '2026-11-30T11:00:00.000Z', NULL, NULL, '2026-11-30T11:05:00.000Z', 300, 0, 43, NULL, 3, NULL, NULL, NULL, '2026-11-30T11:00:00.000Z', '2026-11-30T11:05:00.000Z');
`;

describe('agent schema compatibility migration', () => {
  let database: AmsDatabase;
  let userDataPath = '';
  let initialized = false;

  const createFixture = async (sql: string): Promise<void> => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const fixture = new SQL.Database();
    fixture.run('PRAGMA foreign_keys = ON');
    fixture.run(sql);
    fs.writeFileSync(path.join(userDataPath, 'ams.sqlite'), Buffer.from(fixture.export()));
    fixture.close();
  };

  const openAppDatabase = async (): Promise<void> => {
    const { AmsDatabase: Database } = await import('../electron/database');
    database = new Database();
    await database.initialize();
    initialized = true;
  };

  beforeEach(() => {
    userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-agent-compat-'));
    electronState.userDataPath = userDataPath;
    initialized = false;
  });

  afterEach(() => {
    if (initialized) database.close();
    initialized = false;
    if (userDataPath) fs.rmSync(userDataPath, { recursive: true, force: true });
  });

  it('converts the remote schema with ID maps, archived source rows, unapproved review state, and valid foreign keys', async () => {
    await createFixture(remoteSchema);
    await openAppDatabase();

    const taskMap = queryTestDatabase(database, 'SELECT * FROM agent_schema_compatibility_id_map') as Array<Record<string, unknown>>;
    const mappedReviewTask = taskMap.find(row => row.entity === 'agent_tasks' && row.source_id === 42);
    const targetTaskId = Number(mappedReviewTask?.target_id);
    expect(targetTaskId).toBeGreaterThan(100);
    expect(await database.get('tasks', 42)).toMatchObject({ title: 'Existing academic task' });
    expect(await database.get('tasks', targetTaskId)).toMatchObject({ title: 'Legacy review task', priority: 'high' });

    expect(await database.get('ai_agents', 11)).toMatchObject({
      current_status: 'Working',
      responsibility: 'Research supplied material',
      primary_division_id: 3,
      last_active_at: '2026-11-30T10:00:00.000Z',
    });
    expect(await database.get('ai_agents', 12)).toMatchObject({
      current_status: 'Available',
      primary_division_id: 4,
    });
    expect(await database.list('ai_agent_tools')).toHaveLength(1);
    expect(await database.list('task_agents')).toHaveLength(3);
    expect(await database.list('task_tools')).toHaveLength(1);
    expect(queryTestDatabase(database, 'SELECT id, status, agent_ids, tool_ids FROM compat_source_agent_tasks ORDER BY id')).toEqual([
      { id: 42, status: 'review', agent_ids: '[11,12]', tool_ids: '[7]' },
      { id: 43, status: 'approved', agent_ids: '[11]', tool_ids: '[]' },
    ]);

    const workflow = await database.get('task_workflows', targetTaskId) as Record<string, unknown>;
    expect(workflow).toMatchObject({
      execution_status: 'completed',
      review_status: 'submitted',
      input_reference: 'Input reference',
      expected_output: 'Expected handoff',
      actual_output: 'Submitted output',
    });
    const legacyApprovedMap = taskMap.find(row => row.entity === 'agent_tasks' && row.source_id === 43);
    const legacyApprovedWorkflow = await database.get('task_workflows', Number(legacyApprovedMap?.target_id)) as Record<string, unknown>;
    expect(legacyApprovedWorkflow.review_status).toBe('not_submitted');
    expect(await database.list('task_reviews')).toHaveLength(0);
    expect((await database.list('task_submissions')).map((row: any) => row.actual_output)).toEqual(['Submitted output']);
    expect(await database.list('agent_activity')).toMatchObject([
      { id: 50, activity_type: 'task_created', description: 'Legacy task event' },
    ]);
    expect(await database.list('task_activity')).toHaveLength(2);
    expect(queryTestDatabase(database, 'SELECT id, elapsed_seconds, paused_seconds, status FROM compat_source_work_sessions ORDER BY id')).toEqual([
      { id: 60, elapsed_seconds: 180, paused_seconds: 30, status: 'paused' },
      { id: 61, elapsed_seconds: 300, paused_seconds: 0, status: 'completed' },
    ]);
    expect(taskMap).toContainEqual(expect.objectContaining({
      entity: 'work_sessions',
      source_id: 60,
      target_id: null,
    }));
    expect(taskMap).toContainEqual(expect.objectContaining({
      entity: 'agent_activity',
      source_id: 51,
      target_id: null,
    }));

    for (const table of ['ai_divisions', 'ai_tools', 'ai_agents', 'agent_tasks', 'agent_activity', 'work_sessions']) {
      const archivedCount = Number(queryTestDatabase(database, `SELECT COUNT(*) AS count FROM compat_source_${table}`)[0].count);
      const mapCount = taskMap.filter(row => row.entity === table).length;
      expect(archivedCount).toBeGreaterThan(0);
      expect(mapCount).toBe(archivedCount);
    }
    expect(queryTestDatabase(database, 'SELECT * FROM pragma_foreign_key_check')).toHaveLength(0);
    expect(queryTestDatabase(database, "SELECT id, name FROM schema_migrations WHERE id IN (4, 6, 7) ORDER BY id")).toMatchObject([
      { id: 4, name: 'ai_agents_corner' },
      { id: 6, name: 'task_delegation_and_director_review' },
      { id: 7, name: 'agent_schema_compatibility' },
    ]);

    database.close();
    initialized = false;
    await openAppDatabase();
    expect((await database.list('ai_agents')).map((row: any) => row.id).sort()).toEqual([11, 12]);
    expect(queryTestDatabase(database, 'SELECT * FROM agent_schema_compatibility_id_map')).toHaveLength(taskMap.length);
    expect(queryTestDatabase(database, 'SELECT * FROM pragma_foreign_key_check')).toHaveLength(0);
  });

  it('leaves the existing normalized local schema and records intact', async () => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const fixture = new SQL.Database();
    fixture.run(`CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    const migrationOne = migrations.find(([id]) => id === 1)!;
    const migrationFour = migrations.find(([id]) => id === 4)!;
    const migrationSix = migrations.find(([id]) => id === 6)!;
    fixture.run(migrationOne[2]);
    fixture.run(migrationFour[2]);
    fixture.run(migrationSix[2]);
    fixture.run('INSERT INTO schema_migrations(id, name) VALUES (1, ?), (4, ?), (6, ?)', [
      migrationOne[1], migrationFour[1], migrationSix[1],
    ]);
    fixture.run("INSERT INTO programmes(id, name) VALUES (1, 'Existing programme')");
    fixture.run(`INSERT INTO ai_agents(name, primary_division_id, role, responsibility)
      VALUES ('Existing local agent', 1, 'Planner', 'Preserve this record')`);
    fs.writeFileSync(path.join(userDataPath, 'ams.sqlite'), Buffer.from(fixture.export()));
    fixture.close();

    await openAppDatabase();
    expect(await database.list('ai_agents')).toMatchObject([
      { name: 'Existing local agent', responsibility: 'Preserve this record' },
    ]);
    expect(queryTestDatabase(database, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'compat_source_%'")).toHaveLength(0);
    expect(queryTestDatabase(database, 'SELECT * FROM pragma_foreign_key_check')).toHaveLength(0);
    expect(queryTestDatabase(database, "SELECT id, name FROM schema_migrations WHERE id = 7")).toMatchObject([
      { id: 7, name: 'agent_schema_compatibility' },
    ]);
  });

  it('fails closed on an unknown legacy status without changing source tables', async () => {
    await createFixture(remoteSchema.replace("'busy'", "'unrecognized-status'"));
    await expect(openAppDatabase()).rejects.toThrow('Unsupported legacy agent status');

    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const sourceFile = fs.readFileSync(path.join(userDataPath, 'ams.sqlite'));
    const reopened = new SQL.Database(sourceFile);
    expect(reopened.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_agents'")).toHaveLength(1);
    expect(reopened.exec('SELECT status FROM ai_agents WHERE id = 11')[0].values[0][0]).toBe('unrecognized-status');
    expect(reopened.exec('SELECT id FROM schema_migrations WHERE id = 7')).toHaveLength(0);
    reopened.close();
  });
});
