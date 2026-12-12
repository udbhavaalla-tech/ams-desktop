import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import initSqlJs, { Database, SqlJsStatic, type SqlValue } from 'sql.js';
import { migrations, initialAcademicProfilePreset, aiAgentOrganisationPreset } from '../src/shared/schema';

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
  availability: ['day_of_week', 'start_time', 'end_time', 'label', 'available'],
  timetable_sessions: ['title', 'subject_id', 'task_id', 'day_of_week', 'start_time', 'end_time', 'location', 'recurrence', 'active'],
  ai_divisions: ['name', 'color', 'description'],
  ai_tools: ['name', 'provider', 'category', 'model', 'access_type', 'modalities', 'capabilities', 'website', 'status', 'notes'],
  ai_agents: ['name', 'avatar', 'tool_id', 'division_id', 'role', 'designation', 'purpose', 'specialization', 'characteristics', 'responsibilities', 'is_leadership', 'capabilities', 'modalities', 'status', 'system_prompt', 'notes', 'last_active_at'],
  agent_tasks: ['title', 'description', 'project', 'division_id', 'agent_ids', 'tool_ids', 'priority', 'status', 'modality', 'due_at', 'started_at', 'completed_at', 'input_notes', 'output_result', 'handoff_instructions', 'review_notes'],
  agent_activity: ['event_type', 'description', 'agent_id', 'task_id', 'division_id'],
  work_sessions: ['title', 'status', 'started_at', 'last_resumed_at', 'paused_at', 'ended_at', 'elapsed_seconds', 'paused_seconds', 'task_id', 'agent_id', 'division_id', 'summary', 'notes', 'result'],
};

export class AmsDatabase {
  private db!: Database;
  private SQL!: SqlJsStatic;
  private dataFile: string;

  constructor() {
    this.dataFile = path.join(app.getPath('userData'), 'ams.sqlite');
  }

  async initialize(): Promise<void> {
    const wasmPath = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm')
      : path.join(__dirname, '..', '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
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
    this.seedAIAgentOrganisation();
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

  list(entity: string, orderBy = 'id DESC'): unknown[] {
    this.assertEntity(entity);
    const safeOrder = /^[a-zA-Z_ ,]+$/.test(orderBy) ? orderBy : 'id DESC';
    const records = this.rows(entity, `SELECT * FROM ${entity} ORDER BY ${safeOrder}`);
    return entity === 'tasks' ? records.map(row => this.decorateTask(row as Record<string, unknown>)) : records;
  }

  get(entity: string, id: number): unknown | undefined {
    this.assertEntity(entity);
    const row = this.rows(entity, 'SELECT * FROM ' + entity + ' WHERE id = ?', [id])[0] as Record<string, unknown> | undefined;
    return entity === 'tasks' && row ? this.decorateTask(row) : row;
  }

  create(entity: string, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    const valuesToSave = this.normalizeReferences(entity, { ...input });
    this.validate(entity, valuesToSave);
    const assignments = entity === 'tasks' ? valuesToSave.assigned_agent_ids : undefined;
    if (entity === 'tasks' && valuesToSave.status === 'completed' && !valuesToSave.completed_at) {
      valuesToSave.completed_at = new Date().toISOString();
    }
    const columns = ENTITY_COLUMNS[entity].filter(column => column in valuesToSave);
    const values = columns.map(column => this.sqlValue(valuesToSave[column]));
    if (!columns.length) throw new Error('No valid fields supplied');
    let createdId = 0;
    this.db.run('BEGIN');
    try {
      this.db.run(
        `INSERT INTO ${entity} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        values,
      );
      createdId = Number(this.db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0]);
      if (entity === 'tasks' && Array.isArray(assignments)) this.replaceTaskAgents(createdId, assignments);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get(entity, createdId);
  }

  update(entity: string, id: number, input: Record<string, unknown>): unknown {
    this.assertEntity(entity);
    const valuesToSave = this.normalizeReferences(entity, { ...input });
    this.validate(entity, valuesToSave);
    if (entity === 'tasks' && 'status' in valuesToSave) {
      const current = this.rows(entity, 'SELECT status, completed_at FROM tasks WHERE id = ?', [id])[0] as Record<string, unknown> | undefined;
      if (valuesToSave.status === 'completed') valuesToSave.completed_at ??= current?.completed_at || new Date().toISOString();
      else valuesToSave.completed_at = null;
    }
    if (entity === 'study_sessions' && valuesToSave.status === 'completed') {
      const current = this.rows(entity, 'SELECT status FROM study_sessions WHERE id = ?', [id])[0] as Record<string, unknown> | undefined;
      if (current?.status === 'completed') throw new Error('This study session has already been saved.');
    }
    const assignments = entity === 'tasks' ? valuesToSave.assigned_agent_ids : undefined;
    const columns = ENTITY_COLUMNS[entity].filter(column => column in valuesToSave);
    if (!columns.length) throw new Error('No valid fields supplied');
    const hasUpdatedAt = this.rows(entity, `SELECT name FROM pragma_table_info('${entity}') WHERE name = 'updated_at'`).length > 0;
    const updatedAtSql = hasUpdatedAt ? ', updated_at = CURRENT_TIMESTAMP' : '';
    this.db.run('BEGIN');
    try {
      this.db.run(
        `UPDATE ${entity} SET ${columns.map(column => `${column} = ?`).join(', ')}${updatedAtSql} WHERE id = ?`,
        [...columns.map(column => this.sqlValue(valuesToSave[column])), id],
      );
      if (entity === 'tasks' && Array.isArray(assignments)) this.replaceTaskAgents(id, assignments);
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.persist();
    return this.get(entity, id);
  }

  delete(entity: string, id: number): void {
    this.assertEntity(entity);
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
    this.persist();
  }

  private assertEntity(entity: string): void {
    if (!Object.hasOwn(ENTITY_COLUMNS, entity)) throw new Error(`Unknown entity: ${entity}`);
  }

  private validate(entity: string, input: Record<string, unknown>): void {
    if (entity === 'habit_entries') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.entry_date || ''))) throw new Error('Invalid entry date');
    }
    if (entity === 'availability' || entity === 'timetable_sessions') {
      if (input.start_time && input.end_time && String(input.start_time) >= String(input.end_time)) {
        throw new Error('Start time must be before end time');
      }
    }
    if (entity === 'tasks') {
      if (input.title !== undefined && !String(input.title).trim()) throw new Error('Task title is required');
      if (input.estimated_minutes !== undefined && Number(input.estimated_minutes) < 0) throw new Error('Estimated minutes cannot be negative');
      if (input.priority !== undefined && !['low', 'medium', 'high'].includes(String(input.priority))) throw new Error('Invalid task priority');
      if (input.status !== undefined && !['pending', 'in_progress', 'completed', 'blocked'].includes(String(input.status))) throw new Error('Invalid task status');
      if (input.assigned_agent_ids !== undefined && !Array.isArray(input.assigned_agent_ids)) throw new Error('Agent assignments must be a list');
    }
    if (entity === 'study_sessions') {
      if (input.title !== undefined && !String(input.title).trim()) throw new Error('Study session title is required');
      if (input.duration_minutes !== undefined && Number(input.duration_minutes) < 0) throw new Error('Duration cannot be negative');
      if (input.elapsed_seconds !== undefined && Number(input.elapsed_seconds) < 0) throw new Error('Elapsed time cannot be negative');
      if (input.status !== undefined && !['running', 'paused', 'completed'].includes(String(input.status))) throw new Error('Invalid study session status');
      if (input.source !== undefined && !['timer', 'manual'].includes(String(input.source))) throw new Error('Invalid study session source');
      if (input.started_at !== undefined && isNaN(Date.parse(String(input.started_at)))) throw new Error('Invalid session start time');
      if (input.ended_at && isNaN(Date.parse(String(input.ended_at)))) throw new Error('Invalid session end time');
      if (input.started_at && input.ended_at && Date.parse(String(input.ended_at)) < Date.parse(String(input.started_at))) throw new Error('Session end must be after its start');
    }
    if (entity === 'timetable_sessions' && input.task_id) {
      if (!this.rows('tasks', 'SELECT id FROM tasks WHERE id = ?', [Number(input.task_id)]).length) throw new Error('The linked task does not exist');
    }
  }

  private normalizeReferences(entity: string, input: Record<string, unknown>): Record<string, unknown> {
    if (!['tasks', 'study_sessions'].includes(entity)) {
      if (entity === 'timetable_sessions' && input.task_id) {
        const task = this.rows('tasks', 'SELECT subject_id FROM tasks WHERE id = ?', [Number(input.task_id)])[0] as Record<string, unknown> | undefined;
        if (!task) throw new Error('The linked task does not exist');
        if (task.subject_id != null) input.subject_id = task.subject_id;
      }
      return input;
    }

    if (entity === 'study_sessions' && input.task_id) {
      const task = this.rows('tasks', 'SELECT subject_id, unit_id, topic_id FROM tasks WHERE id = ?', [Number(input.task_id)])[0] as Record<string, unknown> | undefined;
      if (!task) throw new Error('The linked task does not exist');
      if (input.subject_id == null) input.subject_id = task.subject_id;
      if (input.unit_id == null) input.unit_id = task.unit_id;
      if (input.topic_id == null) input.topic_id = task.topic_id;
    }

    if (input.topic_id) {
      const topic = this.rows('topics', 'SELECT topics.id, units.id AS unit_id, units.subject_id FROM topics JOIN units ON units.id = topics.unit_id WHERE topics.id = ?', [Number(input.topic_id)])[0] as Record<string, unknown> | undefined;
      if (!topic) throw new Error('The linked topic does not exist');
      if (input.unit_id != null && Number(input.unit_id) !== Number(topic.unit_id)) throw new Error('The selected topic does not belong to the selected unit');
      input.unit_id = topic.unit_id;
      input.subject_id = topic.subject_id;
    } else if (input.unit_id) {
      const unit = this.rows('units', 'SELECT id, subject_id FROM units WHERE id = ?', [Number(input.unit_id)])[0] as Record<string, unknown> | undefined;
      if (!unit) throw new Error('The linked unit does not exist');
      input.subject_id = unit.subject_id;
    } else if (input.subject_id && !this.rows('subjects', 'SELECT id FROM subjects WHERE id = ?', [Number(input.subject_id)]).length) {
      throw new Error('The linked subject does not exist');
    }
    if (entity === 'tasks') {
      if (input.subject_id != null) {
        const hierarchy = this.rows('subjects JOIN semesters ON semesters.id = subjects.semester_id', 'SELECT semesters.id AS semester_id, semesters.programme_id FROM subjects JOIN semesters ON semesters.id = subjects.semester_id WHERE subjects.id = ?', [Number(input.subject_id)])[0] as Record<string, unknown> | undefined;
        if (!hierarchy) throw new Error('The linked subject does not exist');
        if (input.semester_id != null && Number(input.semester_id) !== Number(hierarchy.semester_id)) throw new Error('The selected subject does not belong to the selected semester');
        if (input.programme_id != null && Number(input.programme_id) !== Number(hierarchy.programme_id)) throw new Error('The selected subject does not belong to the selected programme');
        input.semester_id = hierarchy.semester_id;
        input.programme_id = hierarchy.programme_id;
      } else if (input.semester_id != null) {
        const semester = this.rows('semesters', 'SELECT programme_id FROM semesters WHERE id = ?', [Number(input.semester_id)])[0] as Record<string, unknown> | undefined;
        if (!semester) throw new Error('The linked semester does not exist');
        if (input.programme_id != null && Number(input.programme_id) !== Number(semester.programme_id)) throw new Error('The selected semester does not belong to the selected programme');
        input.programme_id = semester.programme_id;
      } else if (input.programme_id != null && !this.rows('programmes', 'SELECT id FROM programmes WHERE id = ?', [Number(input.programme_id)]).length) {
        throw new Error('The linked programme does not exist');
      }
    }
    return input;
  }

  private replaceTaskAgents(taskId: number, agentIds: unknown[]): void {
    const ids = [...new Set(agentIds.map(Number))];
    for (const id of ids) {
      if (!Number.isInteger(id) || !this.rows('ai_agents', 'SELECT id FROM ai_agents WHERE id = ?', [id]).length) {
        throw new Error(`Unknown agent assignment: ${String(id)}`);
      }
    }
    this.db.run('DELETE FROM task_agents WHERE task_id = ?', [taskId]);
    for (const id of ids) this.db.run('INSERT INTO task_agents(task_id, agent_id) VALUES (?, ?)', [taskId, id]);
  }

  private decorateTask(row: Record<string, unknown>): Record<string, unknown> {
    const id = Number(row.id);
    const actual = this.rows('study_sessions', 'SELECT COALESCE(SUM(elapsed_seconds), 0) AS seconds FROM study_sessions WHERE task_id = ? AND status = \'completed\'', [id])[0] as Record<string, unknown>;
    const assigned = this.rows('task_agents', 'SELECT agent_id FROM task_agents WHERE task_id = ? ORDER BY agent_id', [id]) as Array<{ agent_id: number }>;
    return { ...row, actual_minutes: Number(actual.seconds || 0) / 60, assigned_agent_ids: assigned.map(item => item.agent_id) };
  }

  private seedAIAgentOrganisation(): void {
    const divisions = {
      purple: { name: 'Purple Division — Personal Development', color: '#8b5cf6', description: 'Academics, engineering, programming, research, scientific learning and personal development.' },
      yellow: { name: 'Yellow Division — Creative Studio', color: '#eab308', description: 'Creative projects, content creation, storytelling, visual design, branding, market research and experimentation.' },
      green: { name: 'Green Division — One For Grind Management', color: '#22c55e', description: 'Community development, educational resources, documentation, presentations, design, automation and organisational projects.' },
    };
    const divisionIds: Record<string, number> = {};
    for (const [key, value] of Object.entries(divisions)) {
      let row = this.rows('ai_divisions', 'SELECT id FROM ai_divisions WHERE name = ?', [value.name])[0] as { id: number } | undefined;
      if (!row) row = this.create('ai_divisions', value) as { id: number };
      divisionIds[key] = Number(row.id);
    }
    const toolIds = new Map<string, number>();
    for (const member of aiAgentOrganisationPreset) {
      let tool = this.rows('ai_tools', 'SELECT id FROM ai_tools WHERE name = ? ORDER BY id LIMIT 1', [member.platform])[0] as { id: number } | undefined;
      if (!tool) tool = this.create('ai_tools', { name: member.platform, provider: member.platform.split(' ')[0], category: 'Assigned platform', access_type: 'External platform', status: 'active' }) as { id: number };
      toolIds.set(member.platform, Number(tool.id));
      const divisionId = member.division === 'leadership' ? null : divisionIds[member.division];
      const existing = this.rows('ai_agents', 'SELECT * FROM ai_agents WHERE name = ? ORDER BY id LIMIT 1', [member.name])[0] as Record<string, unknown> | undefined;
      if (!existing) {
        this.create('ai_agents', {
          name: member.name,
          avatar: member.name.split(' ').map(part => part[0]).join('').slice(0, 2).toUpperCase(),
          tool_id: toolIds.get(member.platform),
          division_id: divisionId,
          role: member.designation,
          designation: member.designation,
          purpose: member.responsibilities,
          responsibilities: member.responsibilities,
          characteristics: member.characteristics,
          specialization: member.characteristics,
          status: 'available',
          is_leadership: member.division === 'leadership' ? 1 : 0,
          notes: 'Preset profile for task organisation and tracking. The platform label does not indicate an active integration.',
        });
      } else {
        this.db.run(`UPDATE ai_agents SET
          tool_id = COALESCE(tool_id, ?), division_id = COALESCE(division_id, ?), role = COALESCE(NULLIF(role, ''), ?),
          designation = COALESCE(NULLIF(designation, ''), ?), purpose = COALESCE(NULLIF(purpose, ''), ?),
          responsibilities = COALESCE(NULLIF(responsibilities, ''), ?), characteristics = COALESCE(NULLIF(characteristics, ''), ?),
          specialization = COALESCE(NULLIF(specialization, ''), ?), is_leadership = ?
          WHERE id = ?`, [toolIds.get(member.platform), divisionId, member.designation, member.designation, member.responsibilities, member.responsibilities, member.characteristics, member.characteristics, member.division === 'leadership' ? 1 : 0, Number(existing.id)]);
      }
    }
    this.persist();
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

  private persist(): void {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    fs.writeFileSync(this.dataFile, Buffer.from(this.db.export()));
  }

  close(): void {
    this.persist();
    this.db.close();
  }
}
