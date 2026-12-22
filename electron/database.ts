import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import initSqlJs, { Database, SqlJsStatic, type SqlValue } from 'sql.js';
import { migrations, initialAcademicProfilePreset } from '../src/shared/schema';
import { findTimetableConflict, studyTopicMatchesSubject } from '../src/shared/business';
import { generateStudyPlan, replaceablePlan, validateStudyPlan, type PlannerData, type PlannedStudy } from '../src/shared/studyPlanner';

const ENTITY_COLUMNS: Record<string, string[]> = {
  programmes: ['name', 'code', 'description', 'start_date', 'end_date', 'status'],
  semesters: ['programme_id', 'name', 'start_date', 'end_date', 'status'],
  subjects: ['semester_id', 'name', 'code', 'credits', 'color', 'description'],
  units: ['subject_id', 'name', 'description', 'order_index'],
  topics: ['unit_id', 'name', 'completed', 'notes', 'order_index'],
  calendar_events: ['title', 'description', 'event_type', 'start_at', 'end_at', 'all_day', 'subject_id', 'location', 'recurrence', 'color'],
  tasks: ['title', 'description', 'programme_id', 'semester_id', 'subject_id', 'unit_id', 'topic_id', 'due_at', 'priority', 'status', 'estimated_minutes', 'inbox', 'completed_at', 'output_reference'],
  reminders: ['title', 'message', 'scheduled_at', 'recurrence', 'until_at', 'completed', 'entity_type', 'entity_id', 'notification_id'],
  habits: ['name', 'description', 'frequency', 'target', 'color', 'active'],
  habit_entries: ['habit_id', 'entry_date', 'completed', 'count', 'notes'],
  study_sessions: ['subject_id', 'task_id', 'topic_id', 'title', 'started_at', 'ended_at', 'duration_minutes', 'elapsed_seconds', 'notes', 'source', 'status', 'last_resumed_at', 'paused_seconds'],
  planned_study_sessions: [],
  availability: ['day_of_week', 'start_time', 'end_time', 'label', 'available'],
  timetable_sessions: ['title', 'subject_id', 'task_id', 'day_of_week', 'start_time', 'end_time', 'location', 'recurrence', 'active'],
  ai_divisions: ['name', 'color', 'description', 'active'],
  ai_projects: ['name', 'division_id', 'description', 'status'],
  ai_tools: ['name', 'provider', 'model', 'category', 'access_type', 'modalities', 'capabilities', 'website', 'notes', 'availability_status'],
  ai_agents: ['name', 'avatar', 'model_name', 'primary_division_id', 'role', 'responsibility', 'description', 'specializations', 'capabilities', 'modalities', 'current_status', 'instructions', 'notes', 'designation', 'characteristics', 'responsibilities', 'is_leadership'],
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

type DatabaseRow = Record<string, SqlValue | undefined>;

const LEGACY_DIVISION_NAMES: Record<string, string> = {
  'Purple — Personal Development & Academics': 'PURPLE — Personal Development and Academics',
  'Yellow — Creative & Content Division': 'YELLOW — Creative Projects and Content',
  'Green — One For Grind & Growth': 'GREEN — One For Grind, Organisation and Growth',
};

const legacyList = (value: unknown, label: string): string[] => {
  if (value === null || value === undefined || value === '') return [];
  if (typeof value !== 'string') throw new Error(`Invalid legacy ${label} value`);
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String).map(item => item.trim()).filter(Boolean);
  } catch {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  throw new Error(`Invalid legacy ${label} value`);
};

const legacyIds = (value: unknown, label: string): number[] => {
  const parsed = legacyList(value, label);
  const ids = parsed.map(item => Number(item));
  if (ids.some(id => !Number.isInteger(id) || id <= 0)) throw new Error(`Invalid legacy ${label} reference`);
  return [...new Set(ids)];
};

const legacyAgentStatus = (value: unknown): string => {
  const status = String(value || '').trim().toLowerCase();
  const statuses: Record<string, string> = {
    available: 'Available',
    working: 'Working',
    busy: 'Working',
    waiting: 'Waiting',
    offline: 'Offline',
    disabled: 'Disabled',
  };
  if (!statuses[status]) throw new Error(`Unsupported legacy agent status: ${status || '(empty)'}`);
  return statuses[status];
};

const legacyToolStatus = (value: unknown): string => {
  const status = String(value || '').trim().toLowerCase();
  const statuses: Record<string, string> = {
    active: 'Available',
    available: 'Available',
    limited: 'Limited',
    inactive: 'Unavailable',
    unavailable: 'Unavailable',
    disabled: 'Disabled',
  };
  if (!statuses[status]) throw new Error(`Unsupported legacy tool status: ${status || '(empty)'}`);
  return statuses[status];
};

const legacyTaskState = (value: unknown): { execution: string; assignment: string; submitted: boolean } => {
  const status = String(value || '').trim().toLowerCase();
  const states: Record<string, { execution: string; assignment: string; submitted: boolean }> = {
    inbox: { execution: 'inbox', assignment: 'assigned', submitted: false },
    planned: { execution: 'planned', assignment: 'assigned', submitted: false },
    assigned: { execution: 'assigned', assignment: 'assigned', submitted: false },
    in_progress: { execution: 'in_progress', assignment: 'working', submitted: false },
    waiting: { execution: 'waiting', assignment: 'assigned', submitted: false },
    review: { execution: 'completed', assignment: 'completed', submitted: true },
    revision: { execution: 'in_progress', assignment: 'working', submitted: false },
    completed: { execution: 'completed', assignment: 'completed', submitted: false },
    approved: { execution: 'completed', assignment: 'completed', submitted: false },
    rejected: { execution: 'completed', assignment: 'completed', submitted: false },
    blocked: { execution: 'blocked', assignment: 'assigned', submitted: false },
    cancelled: { execution: 'cancelled', assignment: 'cancelled', submitted: false },
  };
  if (!states[status]) throw new Error(`Unsupported legacy task status: ${status || '(empty)'}`);
  return states[status];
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
      if (result.length && id === 7) {
        const appliedName = this.rows('_migration', 'SELECT name FROM schema_migrations WHERE id = ?', [id]) as Array<{ name: string }>;
        if (appliedName[0]?.name !== name) throw new Error('Agent schema compatibility migration ledger does not match');
      }
      if (!result.length) {
        const isCompatibilityMigration = id === 7;
        if (isCompatibilityMigration) this.db.run('PRAGMA foreign_keys = OFF');
        this.db.run('BEGIN');
        try {
          if (isCompatibilityMigration) this.applyAgentSchemaCompatibility();
          else this.db.run(sql);
          this.db.run('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [id, name]);
          if (isCompatibilityMigration) {
            const violations = this.rows('_migration', 'PRAGMA foreign_key_check') as DatabaseRow[];
            if (violations.length) throw new Error(`Agent schema migration would leave ${violations.length} foreign-key violation(s)`);
          }
          this.db.run('COMMIT');
        } catch (error) {
          this.db.run('ROLLBACK');
          if (isCompatibilityMigration) this.db.run('PRAGMA foreign_keys = ON');
          throw error;
        }
        if (isCompatibilityMigration) this.db.run('PRAGMA foreign_keys = ON');
      }
    }
    this.persist();
  }

  private applyAgentSchemaCompatibility(): void {
    const tableRows = this.rows(
      '_migration',
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    ) as Array<{ name: string }>;
    const tables = new Set(tableRows.map(row => row.name));
    const migrationFour = this.rows('_migration', 'SELECT name FROM schema_migrations WHERE id = 4') as Array<{ name: string }>;
    const hasAgentTables = ['ai_divisions', 'ai_tools', 'ai_agents', 'agent_tasks', 'agent_activity', 'work_sessions']
      .some(table => tables.has(table));
    if (!hasAgentTables) {
      if (migrationFour.length) throw new Error('Agent schema migration ledger exists without its tables');
      return;
    }

    const agentColumns = new Set(
      (this.rows('_migration', 'PRAGMA table_info(ai_agents)') as Array<{ name: string }>).map(column => column.name),
    );
    const isLocalSchema = agentColumns.has('primary_division_id') && agentColumns.has('current_status');
    const isRemoteSchema = agentColumns.has('tool_id') && agentColumns.has('division_id') && agentColumns.has('status');
    if (isLocalSchema) {
      if (migrationFour[0]?.name !== 'agent_command_centre') {
        throw new Error('Agent schema does not match its migration ledger');
      }
      const requiredTables = ['ai_projects', 'ai_agent_tools', 'ai_agent_projects', 'agent_tasks', 'task_agents', 'agent_activity', 'work_sessions'];
      if (requiredTables.some(table => !tables.has(table))) throw new Error('Local agent schema is incomplete; compatibility migration aborted');
      return;
    }
    if (!isRemoteSchema || migrationFour[0]?.name !== 'ai_agents_corner') {
      throw new Error('Unrecognized or mixed agent schema; compatibility migration aborted');
    }

    const requiredColumns: Record<string, string[]> = {
      ai_divisions: ['id', 'name', 'color', 'description', 'created_at', 'updated_at'],
      ai_tools: ['id', 'name', 'provider', 'category', 'model', 'access_type', 'modalities', 'capabilities', 'website', 'status', 'notes', 'created_at', 'updated_at'],
      ai_agents: ['id', 'name', 'avatar', 'tool_id', 'division_id', 'role', 'purpose', 'specialization', 'capabilities', 'modalities', 'status', 'system_prompt', 'notes', 'last_active_at', 'created_at', 'updated_at'],
      agent_tasks: ['id', 'title', 'description', 'project', 'division_id', 'agent_ids', 'tool_ids', 'priority', 'status', 'modality', 'due_at', 'started_at', 'completed_at', 'input_notes', 'output_result', 'handoff_instructions', 'review_notes', 'created_at', 'updated_at'],
      agent_activity: ['id', 'event_type', 'description', 'agent_id', 'task_id', 'division_id', 'created_at'],
      work_sessions: ['id', 'title', 'status', 'started_at', 'last_resumed_at', 'paused_at', 'ended_at', 'elapsed_seconds', 'paused_seconds', 'task_id', 'agent_id', 'division_id', 'summary', 'notes', 'result', 'created_at', 'updated_at'],
    };
    for (const [table, required] of Object.entries(requiredColumns)) {
      if (!tables.has(table)) throw new Error(`Legacy agent schema is missing ${table}`);
      const columns = new Set(
        (this.rows('_migration', `PRAGMA table_info(${table})`) as Array<{ name: string }>).map(column => column.name),
      );
      if (required.some(column => !columns.has(column))) throw new Error(`Legacy ${table} schema is incomplete`);
    }
    if (tables.has('ai_projects') || tables.has('ai_agent_tools') || tables.has('ai_agent_projects')) {
      throw new Error('Mixed agent schema detected; compatibility migration aborted');
    }
    this.convertRemoteAgentSchema(requiredColumns);
  }

  private convertRemoteAgentSchema(requiredColumns: Record<string, string[]>): void {
    const migrationSix = migrations.find(([id]) => id === 6);
    if (!migrationSix) throw new Error('Task workflow migration is unavailable');
    const appliedSix = this.rows('_migration', 'SELECT name FROM schema_migrations WHERE id = 6') as Array<{ name: string }>;
    if (appliedSix.length) {
      if (appliedSix[0].name !== 'task_delegation_and_director_review') {
        throw new Error('Task workflow migration ledger does not match');
      }
    } else {
      this.db.run(migrationSix[2]);
      this.db.run('INSERT INTO schema_migrations (id, name) VALUES (6, ?)', [migrationSix[1]]);
    }

    const sourceTables = ['ai_divisions', 'ai_tools', 'ai_agents', 'agent_tasks', 'agent_activity', 'work_sessions'];
    const source: Record<string, DatabaseRow[]> = {};
    for (const table of sourceTables) {
      source[table] = this.rows('_migration', `SELECT * FROM ${table} ORDER BY id`) as DatabaseRow[];
      if (this.db.exec(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [`compat_source_${table}`]).length) {
        throw new Error(`Compatibility archive already exists for ${table}`);
      }
    }
    const existingWorkflows = Number(this.db.exec('SELECT COUNT(*) FROM task_workflows')[0].values[0][0]);
    if (existingWorkflows) throw new Error('Task workflow data already exists beside the legacy schema');

    for (const table of sourceTables) {
      this.db.run(`CREATE TABLE compat_source_${table} AS SELECT * FROM ${table}`);
    }
    for (const table of ['work_sessions', 'agent_activity', 'agent_tasks', 'ai_agents', 'ai_tools', 'ai_divisions']) {
      this.db.run(`DROP TABLE ${table}`);
    }

    const agentMigration = migrations.find(([id]) => id === 4);
    if (!agentMigration) throw new Error('Canonical agent schema migration is unavailable');
    const seedStart = agentMigration[2].indexOf('    INSERT OR IGNORE INTO ai_divisions(name, color, description) VALUES');
    if (seedStart < 0) throw new Error('Canonical agent schema migration could not be separated from its seed data');
    const canonicalAgentSchema = agentMigration[2].slice(0, seedStart);
    this.db.run(canonicalAgentSchema);
    this.db.run("ALTER TABLE agent_tasks ADD COLUMN responsibility TEXT NOT NULL DEFAULT ''");
    for (const trigger of [
      'trg_agent_tasks_insert_link',
      'trg_agent_tasks_delete_link',
      'trg_agent_tasks_update_link',
      'trg_agent_task_activity_insert',
      'trg_agent_task_activity_update',
      'trg_work_session_activity_insert',
      'trg_work_session_activity_update',
    ]) {
      this.db.run(`DROP TRIGGER IF EXISTS ${trigger}`);
    }

    this.db.run(`CREATE TABLE agent_schema_compatibility_id_map (
      entity TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      target_id INTEGER,
      preservation_note TEXT,
      PRIMARY KEY(entity, source_id),
      UNIQUE(entity, target_id)
    )`);

    const insertedDivisions = new Set<number>();
    for (const row of source.ai_divisions) {
      const id = Number(row.id);
      if (!Number.isInteger(id) || id <= 0 || !String(row.name || '').trim()) throw new Error('Invalid legacy division record');
      const name = LEGACY_DIVISION_NAMES[String(row.name)] || String(row.name);
      this.db.run(
        `INSERT INTO ai_divisions(id, name, color, description, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        [id, name, row.color ?? '#6366f1', row.description ?? null, row.created_at ?? null, row.updated_at ?? null],
      );
      this.addCompatibilityId('ai_divisions', id, id);
      insertedDivisions.add(id);
    }

    const sourceToolIds = new Set<number>();
    for (const row of source.ai_tools) sourceToolIds.add(Number(row.id));
    for (const row of source.ai_tools) {
      const id = Number(row.id);
      if (!Number.isInteger(id) || id <= 0 || !String(row.name || '').trim()) throw new Error('Invalid legacy AI tool record');
      this.db.run(
        `INSERT INTO ai_tools(
          id, name, provider, model, category, access_type, modalities, capabilities, website, notes,
          availability_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, String(row.name), row.provider ?? '', row.model ?? null, row.category ?? 'Other', row.access_type ?? 'Other',
          JSON.stringify(legacyList(row.modalities, 'tool modalities')),
          JSON.stringify(legacyList(row.capabilities, 'tool capabilities')),
          row.website ?? null, row.notes ?? null, legacyToolStatus(row.status),
          row.created_at ?? null, row.updated_at ?? null,
        ],
      );
      this.addCompatibilityId('ai_tools', id, id);
    }

    const sourceAgentIds = new Set<number>();
    const unassignedDivisionId = source.ai_agents.some(row => row.division_id === null || row.division_id === undefined)
      ? source.ai_divisions.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
      : null;
    if (unassignedDivisionId !== null) {
      this.db.run(
        `INSERT INTO ai_divisions(id, name, color, description, active)
         VALUES (?, 'Legacy unassigned division', '#808080', 'Migration placeholder for legacy agents without a primary division.', 0)`,
        [unassignedDivisionId],
      );
    }
    for (const row of source.ai_agents) {
      const id = Number(row.id);
      const sourceDivisionId = row.division_id === null || row.division_id === undefined ? null : Number(row.division_id);
      const divisionId = sourceDivisionId ?? unassignedDivisionId;
      if (!Number.isInteger(id) || id <= 0 || !String(row.name || '').trim() || divisionId === null ||
          (!insertedDivisions.has(divisionId) && divisionId !== unassignedDivisionId)) {
        throw new Error('Legacy agent has an invalid ID, name, or division reference');
      }
      if (row.tool_id !== null && row.tool_id !== undefined && !sourceToolIds.has(Number(row.tool_id))) {
        throw new Error(`Legacy agent ${id} references a missing AI tool`);
      }
      this.db.run(
        `INSERT INTO ai_agents(
          id, name, avatar, model_name, primary_division_id, role, responsibility, description, specializations,
          capabilities, modalities, current_status, instructions, notes, created_at, last_active_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id, String(row.name), row.avatar ?? null, row.model_name ?? null, divisionId, row.role ?? '',
          row.purpose ?? '', null, JSON.stringify(legacyList(row.specialization, 'agent specialization')),
          JSON.stringify(legacyList(row.capabilities, 'agent capabilities')),
          JSON.stringify(legacyList(row.modalities, 'agent modalities')), legacyAgentStatus(row.status),
          row.system_prompt ?? null, row.notes ?? null, row.created_at ?? null, row.last_active_at ?? null,
          row.updated_at ?? null,
        ],
      );
      this.addCompatibilityId('ai_agents', id, id);
      sourceAgentIds.add(id);
      if (row.tool_id !== null && row.tool_id !== undefined) {
        this.db.run(
          'INSERT INTO ai_agent_tools(agent_id, tool_id, created_at) VALUES (?, ?, ?)',
          [id, Number(row.tool_id), row.created_at ?? null],
        );
      }
    }
    const sourceTaskIds = new Set<number>();
    const sourceTaskAgents = new Map<number, number[]>();
    const sourceTaskTools = new Map<number, number[]>();
    for (const row of source.agent_tasks) {
      const sourceId = Number(row.id);
      if (!Number.isInteger(sourceId) || sourceId <= 0 || !String(row.title || '').trim()) throw new Error('Invalid legacy task record');
      sourceTaskIds.add(sourceId);
      const agentIds = legacyIds(row.agent_ids, `task ${sourceId} agent IDs`);
      const toolIds = legacyIds(row.tool_ids, `task ${sourceId} tool IDs`);
      if (agentIds.some(id => !sourceAgentIds.has(id))) throw new Error(`Legacy task ${sourceId} references a missing agent`);
      if (toolIds.some(id => !sourceToolIds.has(id))) throw new Error(`Legacy task ${sourceId} references a missing AI tool`);
      sourceTaskAgents.set(sourceId, agentIds);
      sourceTaskTools.set(sourceId, toolIds);
    }

    const taskMap = new Map<number, number>();
    const projectMap = new Map<number, number | null>();
    let nextTaskId = Number(this.db.exec('SELECT COALESCE(MAX(id), 0) + 1 FROM tasks')[0].values[0][0]);
    for (const row of source.agent_tasks) {
      const sourceId = Number(row.id);
      const targetId = nextTaskId++;
      const state = legacyTaskState(row.status);
      const priority = String(row.priority || 'medium').toLowerCase();
      if (!['low', 'medium', 'high'].includes(priority)) throw new Error(`Unsupported legacy task priority: ${priority}`);
      const divisionId = row.division_id === null || row.division_id === undefined ? null : Number(row.division_id);
      if (divisionId !== null && !insertedDivisions.has(divisionId)) throw new Error(`Legacy task ${sourceId} references a missing division`);
      this.db.run(
        `INSERT INTO tasks(id, title, description, due_at, priority, status, estimated_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [targetId, String(row.title), row.description ?? null, row.due_at ?? null, priority, state.execution, row.created_at ?? null, row.updated_at ?? null],
      );
      taskMap.set(sourceId, targetId);
      this.db.run(
        'INSERT INTO agent_schema_compatibility_id_map(entity, source_id, target_id) VALUES (?, ?, ?)',
        ['agent_tasks', sourceId, targetId],
      );

      let projectId: number | null = null;
      const projectName = String(row.project || '').trim();
      if (projectName && divisionId !== null) {
        const found = this.rows(
          '_migration',
          'SELECT id FROM ai_projects WHERE name = ? AND division_id = ?',
          [projectName, divisionId],
        ) as Array<{ id: number }>;
        if (found.length) projectId = Number(found[0].id);
        else {
          this.db.run(
            'INSERT INTO ai_projects(name, division_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
            [projectName, divisionId, 'active', row.created_at ?? null, row.updated_at ?? null],
          );
          projectId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
        }
      }
      projectMap.set(sourceId, projectId);

      const assignmentIds: number[] = [];
      for (const agentId of sourceTaskAgents.get(sourceId) || []) {
        this.db.run(
          `INSERT INTO agent_tasks(agent_id, task_id, status, assigned_at, completed_at, responsibility)
           VALUES (?, ?, ?, ?, ?, '')`,
          [
            agentId, targetId, state.assignment, row.created_at ?? null,
            state.assignment === 'completed' ? row.completed_at ?? null : null,
          ],
        );
        const assignmentId = Number(this.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
        this.db.run(
          'INSERT OR IGNORE INTO task_agents(agent_id, task_id, created_at) VALUES (?, ?, ?)',
          [agentId, targetId, row.created_at ?? null],
        );
        assignmentIds.push(assignmentId);
      }
      for (const toolId of sourceTaskTools.get(sourceId) || []) {
        this.db.run('INSERT INTO task_tools(task_id, tool_id) VALUES (?, ?)', [targetId, toolId]);
      }

      const actualOutput = String(row.output_result || '');
      const submitted = state.submitted && actualOutput.trim().length > 0 && assignmentIds.length > 0;
      const submittedAt = submitted ? String(row.updated_at || row.created_at || '') : null;
      this.db.run(
        `INSERT INTO task_workflows(
          task_id, project_id, division_id, modality, execution_status, review_status,
          input_reference, expected_output, notes, actual_output, started_at, completed_at,
          submitted_at, submitted_by_assignment_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          targetId, projectId, divisionId, row.modality ?? 'text', state.execution,
          submitted ? 'submitted' : 'not_submitted', row.input_notes ?? null, row.handoff_instructions ?? null,
          row.review_notes ?? null, row.output_result ?? null, row.started_at ?? null, row.completed_at ?? null,
          submittedAt, submitted ? assignmentIds[0] : null, row.created_at ?? null, row.updated_at ?? null,
        ],
      );
      if (submitted) {
        this.db.run(
          `INSERT INTO task_submissions(task_id, assignment_id, revision_number, actual_output, notes, submitted_at)
           VALUES (?, ?, 1, ?, ?, ?)`,
          [targetId, assignmentIds[0], actualOutput, row.review_notes ?? null, submittedAt],
        );
      }
    }

    for (const row of source.agent_activity) {
      const sourceId = Number(row.id);
      const agentId = row.agent_id === null || row.agent_id === undefined ? null : Number(row.agent_id);
      const sourceTaskId = row.task_id === null || row.task_id === undefined ? null : Number(row.task_id);
      const targetTaskId = sourceTaskId === null ? null : taskMap.get(sourceTaskId);
      if (agentId !== null && !sourceAgentIds.has(agentId)) throw new Error(`Legacy activity ${sourceId} references a missing agent`);
      if (sourceTaskId !== null && targetTaskId === undefined) throw new Error(`Legacy activity ${sourceId} references a missing task`);
      const divisionId = row.division_id === null || row.division_id === undefined ? null : Number(row.division_id);
      if (divisionId !== null && !insertedDivisions.has(divisionId)) throw new Error(`Legacy activity ${sourceId} references a missing division`);
      if (agentId !== null) {
        const projectId = sourceTaskId === null ? null : projectMap.get(sourceTaskId) ?? null;
        this.db.run(
          `INSERT INTO agent_activity(id, agent_id, activity_type, description, task_id, project_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [sourceId, agentId, String(row.event_type), String(row.description), targetTaskId ?? null, projectId, row.created_at ?? null],
        );
        this.addCompatibilityId('agent_activity', sourceId, sourceId);
      } else {
        this.addCompatibilityId('agent_activity', sourceId, null, 'Source event has no agent; retained in archive and task timeline');
      }
      if (targetTaskId !== null && targetTaskId !== undefined) {
        this.db.run(
          `INSERT INTO task_activity(task_id, event_type, actor_type, actor_id, description, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [targetTaskId, String(row.event_type), agentId === null ? 'system' : 'agent', agentId, String(row.description), row.created_at ?? null],
        );
      }
    }

    const runningSessionAgents = new Set<number>();
    for (const row of source.work_sessions) {
      const sourceId = Number(row.id);
      const agentId = row.agent_id === null || row.agent_id === undefined ? null : Number(row.agent_id);
      const sourceTaskId = row.task_id === null || row.task_id === undefined ? null : Number(row.task_id);
      const targetTaskId = sourceTaskId === null ? null : taskMap.get(sourceTaskId);
      if (agentId !== null && !sourceAgentIds.has(agentId)) throw new Error(`Legacy work session ${sourceId} references a missing agent`);
      if (sourceTaskId !== null && targetTaskId === undefined) throw new Error(`Legacy work session ${sourceId} references a missing task`);
      const status = String(row.status || '').toLowerCase();
      const canMap = agentId !== null && ['running', 'completed', 'cancelled'].includes(status) &&
        !(status === 'running' && runningSessionAgents.has(agentId));
      if (canMap && agentId !== null) {
        if (status === 'running') runningSessionAgents.add(agentId);
        this.db.run(
          `INSERT INTO work_sessions(id, agent_id, task_id, started_at, ended_at, status, summary, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sourceId, agentId, targetTaskId ?? null, row.started_at,
            row.ended_at ?? null, status, row.summary ?? row.result ?? row.notes ?? null,
            row.created_at ?? null, row.updated_at ?? null,
          ],
        );
        this.addCompatibilityId('work_sessions', sourceId, sourceId);
      } else {
        const reason = agentId === null
          ? 'Source session has no agent'
          : status === 'paused'
            ? 'Paused-session state is preserved in the source archive but is not representable in the local session model'
            : status === 'running'
              ? 'Multiple running sessions for one agent are not representable in the local session model'
              : `Unsupported legacy session status: ${status || '(empty)'}`;
        this.addCompatibilityId('work_sessions', sourceId, null, reason);
      }
    }

    for (const sourceId of sourceTaskIds) {
      if (!taskMap.has(sourceId)) throw new Error(`Legacy task ${sourceId} was not mapped`);
    }

    for (const table of Object.keys(requiredColumns)) {
      const archivedCount = Number(this.db.exec(`SELECT COUNT(*) FROM compat_source_${table}`)[0].values[0][0]);
      if (archivedCount !== source[table].length) throw new Error(`Legacy ${table} archive verification failed`);
    }
    this.db.run(canonicalAgentSchema);
  }

  private addCompatibilityId(entity: string, sourceId: number, targetId: number | null, note?: string): void {
    this.db.run(
      `INSERT INTO agent_schema_compatibility_id_map(entity, source_id, target_id, preservation_note)
       VALUES (?, ?, ?, ?)`,
      [entity, sourceId, targetId, note ?? null],
    );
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
    const records = this.rows(entity, `SELECT * FROM ${entity} ORDER BY ${safeOrder}`);
    return entity === 'tasks' ? records.map(row => this.decorateTask(row as Record<string, unknown>)) : records;
  }

  private plannerData(): PlannerData {
    return {
      tasks: this.list('tasks') as PlannerData['tasks'],
      availability: this.list('availability') as PlannerData['availability'],
      timetable: this.list('timetable_sessions') as PlannerData['timetable'],
      events: this.list('calendar_events') as PlannerData['events'],
      plans: this.list('planned_study_sessions') as PlannedStudy[],
      sessions: this.list('study_sessions') as PlannerData['sessions'],
      subjects: this.list('subjects') as PlannerData['subjects'],
      topics: this.list('topics') as PlannerData['topics'],
    };
  }

  previewStudyPlan(startAt: string, endAt: string): PlannedStudy[] {
    const start = Date.parse(startAt), end = Date.parse(endAt);
    validateStudyPlan(this.plannerData(), [], start, end);
    return generateStudyPlan(this.plannerData(), start, end);
  }

  saveStudyPlan(startAt: string, endAt: string, proposals: PlannedStudy[]): void {
    const start = Date.parse(startAt), end = Date.parse(endAt);
    if (start < Date.now() - 60_000) throw new Error('The planning window has started. Generate a new preview.');
    if (!Array.isArray(proposals) || !proposals.length) throw new Error('No sessions to save');
    const data = this.plannerData();
    validateStudyPlan(data, proposals, start, end);
    this.db.run('BEGIN');
    try {
      this.db.run("UPDATE planned_study_sessions SET status = 'missed' WHERE status = 'planned' AND end_at <= ?", [new Date(start).toISOString()]);
      for (const plan of data.plans) if (replaceablePlan(plan, start, end)) {
        this.db.run('DELETE FROM planned_study_sessions WHERE id = ?', [plan.id!]);
      }
      for (const plan of proposals) this.db.run(
        "INSERT INTO planned_study_sessions (task_id, start_at, end_at, locked, status, reason) VALUES (?, ?, ?, ?, 'planned', ?)",
        [plan.task_id, new Date(plan.start_at).toISOString(), new Date(plan.end_at).toISOString(), plan.locked ? 1 : 0, String(plan.reason || '').slice(0, 500)],
      );
      this.db.run('COMMIT');
    } catch (error) { this.db.run('ROLLBACK'); throw error; }
    this.persist();
  }

  markStudyPlan(id: number, status: string): void {
    if (!Number.isInteger(id) || !['completed', 'missed', 'cancelled'].includes(status)) throw new Error('Invalid plan update');
    const plan = this.get('planned_study_sessions', id) as PlannedStudy | undefined;
    if (!plan || plan.status !== 'planned') throw new Error('Only planned sessions can be updated');
    this.db.run('UPDATE planned_study_sessions SET status = ? WHERE id = ?', [status, id]);
    this.persist();
  }

  get(entity: string, id: number): unknown | undefined {
    this.assertEntity(entity);
    this.assertEntity(entity);
    const primaryKey = entity === 'task_workflows' ? 'task_id' : 'id';
    const row = this.rows(entity, `SELECT * FROM ${entity} WHERE ${primaryKey} = ?`, [id])[0] as Record<string, unknown> | undefined;
    return entity === 'tasks' && row ? this.decorateTask(row) : row;
  }

  create(entity: string, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    if (entity === 'planned_study_sessions') throw new Error('Use the study planner to change plans');
    this.validate(entity, input);
    const columns = ENTITY_COLUMNS[entity].filter(column => column in input);
    if (!columns.length) throw new Error('No valid fields supplied');
    this.db.run('BEGIN');
    let createdId: number;
    try {
      this.db.run(
        `INSERT INTO ${entity} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        columns.map(column => this.normalizeValue(entity, column, input[column])),
      );
      createdId = Number(this.db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]);
      if (entity === 'tasks' && Array.isArray(input.assigned_agent_ids)) this.replaceTaskAgents(createdId, input.assigned_agent_ids);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get(entity, createdId!);
  }

  update(entity: string, id: number, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    if (entity === 'planned_study_sessions') throw new Error('Use the study planner to change plans');
    const existing = this.get(entity, id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Record not found');
    const normalized = { ...existing, ...input };
    this.validate(entity, normalized, id);
    if (entity === 'tasks' && input.status !== undefined && input.status !== existing.status && this.get('task_workflows', id)) {
      throw new Error('This task is in delegation review. Change its execution status in Delegation & Review.');
    }
    if (entity === 'tasks' && input.status === 'completed' && !normalized.completed_at) {
      normalized.completed_at = new Date().toISOString();
    }
    if (entity === 'tasks' && input.status !== undefined && input.status !== 'completed') normalized.completed_at = null;
    const columns = ENTITY_COLUMNS[entity].filter(column => column in input);
    if (entity === 'tasks' && input.status !== undefined && !columns.includes('completed_at')) columns.push('completed_at');
    const hasAssignmentUpdate = entity === 'tasks' && Array.isArray(input.assigned_agent_ids);
    if (!columns.length && !hasAssignmentUpdate) throw new Error('No valid fields supplied');
    if (hasAssignmentUpdate) this.validateTaskAssignments(id, input.assigned_agent_ids as unknown[]);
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
    this.db.run('BEGIN');
    try {
      if (columns.length) {
        this.db.run(
          `UPDATE ${entity} SET ${columns.map(column => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [...columns.map(column => {
            const value = column === 'completed_at' ? normalized.completed_at : input[column];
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
      }
      if (hasAssignmentUpdate) this.replaceTaskAgents(id, input.assigned_agent_ids as unknown[]);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get(entity, id);
  }

  private validateTaskAssignments(taskId: number, requested: unknown[]): number[] {
    const ids = [...new Set(requested.map(Number))];
    for (const agentId of ids) {
      if (!Number.isInteger(agentId) || agentId <= 0 || !this.rows('ai_agents',
        'SELECT id FROM ai_agents WHERE id = ? AND archived_at IS NULL', [agentId]).length) {
        throw new Error(`Unknown or archived agent assignment: ${String(agentId)}`);
      }
    }
    const workflow = this.get('task_workflows', taskId) as Record<string, unknown> | undefined;
    if (workflow) {
      const active = (this.rows('agent_tasks',
        "SELECT agent_id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working') ORDER BY agent_id", [taskId]) as Array<{ agent_id: number }>)
        .map(row => Number(row.agent_id));
      if (active.length !== ids.length || active.some(agentId => !ids.includes(agentId))) {
        throw new Error('This task is in delegation review. Change its assignments in Delegation & Review so the review history stays intact.');
      }
    }
    return ids;
  }

  private replaceTaskAgents(taskId: number, requested: unknown[]): void {
    const ids = this.validateTaskAssignments(taskId, requested);
    const active = this.rows('agent_tasks',
      "SELECT id, agent_id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working')", [taskId]) as Array<{ id: number; agent_id: number }>;
    const activeIds = new Set(active.map(row => Number(row.agent_id)));
    for (const assignment of active) {
      if (!ids.includes(Number(assignment.agent_id))) {
        this.db.run("UPDATE agent_tasks SET status = 'cancelled', notes = 'Removed from task assignments.', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [assignment.id]);
      }
    }
    for (const agentId of ids) {
      if (!activeIds.has(agentId)) {
        this.db.run("INSERT INTO agent_tasks(agent_id, task_id, status, responsibility) VALUES (?, ?, 'assigned', '')", [agentId, taskId]);
      }
    }
  }

  private decorateTask(row: Record<string, unknown>): Record<string, unknown> {
    const taskId = Number(row.id);
    const actual = this.rows('study_sessions',
      "SELECT COALESCE(SUM(CASE WHEN elapsed_seconds > 0 THEN elapsed_seconds ELSE duration_minutes * 60 END), 0) AS seconds FROM study_sessions WHERE task_id = ? AND status = 'completed'", [taskId]) as Array<{ seconds: number }>;
    const assignments = this.rows('agent_tasks',
      "SELECT agent_id FROM agent_tasks WHERE task_id = ? AND status IN ('assigned','working') ORDER BY agent_id", [taskId]) as Array<{ agent_id: number }>;
    return { ...row, actual_minutes: Number(actual[0]?.seconds || 0) / 60, assigned_agent_ids: assignments.map(item => Number(item.agent_id)) };
  }

  delete(entity: string, id: number): void {
    this.assertEntity(entity);
    if (entity === 'planned_study_sessions') throw new Error('Use the study planner to change plans');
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
    if (entity === 'study_sessions' && input.topic_id !== null && input.topic_id !== undefined &&
      String(input.topic_id).trim() !== '') {
      const topic = this.rows(
        'topics',
        'SELECT u.subject_id FROM topics t JOIN units u ON u.id = t.unit_id WHERE t.id = ?',
        [input.topic_id],
      ) as Array<{ subject_id: number }>;
      if (!topic.length) throw new Error('Selected study topic does not exist');
      if (input.subject_id !== null && input.subject_id !== undefined &&
        String(input.subject_id).trim() !== '' &&
        !studyTopicMatchesSubject(Number(topic[0].subject_id), Number(input.subject_id))) {
        throw new Error('Selected study topic does not belong to the selected subject');
      }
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
