import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import initSqlJs, { Database, SqlJsStatic, type SqlValue } from 'sql.js';
import { migrations, initialAcademicProfilePreset } from '../src/shared/schema';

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
    this.validate('ai_agents', normalized);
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

  list(entity: string, orderBy = 'id DESC'): unknown[] {
    this.assertEntity(entity);
    const safeOrder = /^[a-zA-Z_ ,]+$/.test(orderBy) ? orderBy : 'id DESC';
    return this.rows(entity, `SELECT * FROM ${entity} ORDER BY ${safeOrder}`);
  }

  get(entity: string, id: number): unknown | undefined {
    this.assertEntity(entity);
    return this.rows(entity, 'SELECT * FROM ' + entity + ' WHERE id = ?', [id])[0];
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
    this.validate(entity, input);
    const columns = ENTITY_COLUMNS[entity].filter(column => column in input);
    if (!columns.length) throw new Error('No valid fields supplied');
    this.db.run(
      `UPDATE ${entity} SET ${columns.map(column => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [...columns.map(column => this.sqlValue(input[column])), id],
    );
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
    const requiredFields: Record<string, string[]> = {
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
        throw new Error('Missing required field: ' + field);
      }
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
