import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import path from 'node:path';
import {
  analyticsFromRecords,
  calculateHabitStreak,
  calculateReminderOccurrences,
  calculateSyllabusCompletion,
  detectOverlap,
  elapsedSeconds,
  advanceReminderSchedule,
  taskPriorityScore,
  orderTasksByPriority,
  executionMetrics,
  findTimetableConflict,
  isTaskOverdue,
  taskPriorityRank,
} from '../src/shared/business';
import { migrations, initialAcademicProfilePreset } from '../src/shared/schema';

describe('business rules', () => {
  it('detects timetable overlaps only on the same day', () => {
    expect(detectOverlap(
      { day: '1', start: '09:00', end: '10:30' },
      [{ day: '1', start: '10:00', end: '11:00' }],
    )).toBe(true);
    expect(detectOverlap(
      { day: '1', start: '09:00', end: '10:30' },
      [{ day: '2', start: '09:30', end: '10:00' }],
    )).toBe(false);
  });

  it('rejects duplicate and overlapping timetable sessions', () => {
    const existing = [
      { id: 1, title: 'Math', day_of_week: 1, start_time: '09:00', end_time: '10:00', active: 1 },
    ];
    expect(findTimetableConflict(
      { title: 'Math', day: '1', start: '09:30', end: '10:30', active: 1 },
      existing,
    )).toContain('overlaps');
    expect(findTimetableConflict(
      { title: 'math', day: '1', start: '09:00', end: '10:00', active: 1 },
      existing,
    )).toBe('Duplicate timetable session');
  });

  it('calculates overdue tasks and stable priority ranks', () => {
    const now = new Date('2026-11-22T12:00:00Z');
    expect(isTaskOverdue('pending', '2026-11-21T12:00:00Z', now)).toBe(true);
    expect(isTaskOverdue('completed', '2026-11-21T12:00:00Z', now)).toBe(false);
    expect(taskPriorityRank('high')).toBeGreaterThan(taskPriorityRank('medium'));
    expect(taskPriorityRank('medium')).toBeGreaterThan(taskPriorityRank('low'));
  });

  it('calculates syllabus completion from topic records', () => {
    expect(calculateSyllabusCompletion([])).toBe(0);
    expect(calculateSyllabusCompletion([{ completed: 1 }, { completed: 0 }, { completed: 1 }])).toBe(67);
  });

  it('calculates consecutive habit streaks through today', () => {
    const today = new Date(2026, 10, 22);
    expect(calculateHabitStreak([
      { entry_date: '2026-11-22', completed: 1 },
      { entry_date: '2026-11-21', completed: 1 },
      { entry_date: '2026-11-20', completed: 1 },
    ], today)).toBe(3);
  });

  it('generates bounded recurring reminder occurrences', () => {
    const occurrences = calculateReminderOccurrences(
      '2026-11-22T09:00:00.000Z',
      'daily',
      null,
      new Date('2026-11-25T09:00:00.000Z'),
    );
    expect(occurrences).toHaveLength(4);
  });

  it('advances recurring reminder schedules by day, week or month', () => {
    expect(advanceReminderSchedule('2026-11-22T09:00:00.000Z', 'daily'))
      .toBe('2026-11-23T09:00:00.000Z');
    expect(advanceReminderSchedule('2026-11-22T09:00:00.000Z', 'weekly'))
      .toBe('2026-11-29T09:00:00.000Z');
    expect(advanceReminderSchedule('2026-11-22T09:00:00.000Z', 'monthly'))
      .toBe('2026-12-22T09:00:00.000Z');
    expect(advanceReminderSchedule('2026-11-22T09:00:00.000Z', 'once')).toBeNull();
  });

  it('orders open tasks by overdue, due date and priority without mutating input', () => {
    const now = new Date('2026-11-29T12:00:00Z');
    const tasks = [
      { id: 1, status: 'pending', priority: 'low', due_at: '2026-12-10T12:00:00Z' },
      { id: 2, status: 'pending', priority: 'high', due_at: '2026-11-28T12:00:00Z' },
      { id: 3, status: 'completed', priority: 'high', due_at: '2026-11-29T12:00:00Z' },
    ];
    const ordered = orderTasksByPriority(tasks, now);
    expect(ordered.map(task => task.id)).toEqual([2, 1, 3]);
    expect(tasks.map(task => task.id)).toEqual([1, 2, 3]);
    expect(taskPriorityScore(tasks[2], now)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('calculates completed and study metrics only from stored completed records', () => {
    const now = new Date('2026-11-29T12:00:00Z');
    const metrics = executionMetrics(
      [
        { status: 'completed', completed_at: '2026-11-29T09:00:00Z', estimated_minutes: 30 },
        { status: 'pending', completed_at: null, estimated_minutes: 60 },
      ],
      [
        { status: 'completed', started_at: '2026-11-29T08:00:00Z', elapsed_seconds: 1800, subject_id: 1 },
        { status: 'running', started_at: '2026-11-29T10:00:00Z', elapsed_seconds: 600, subject_id: 1 },
      ],
      now,
    );
    expect(metrics.completedToday).toBe(1);
    expect(metrics.studyMinutesToday).toBe(30);
    expect(metrics.subjectMinutesThisWeek).toContainEqual({ subject_id: '1', minutes: 30 });
  });

  it('persists wall-clock elapsed seconds excluding the caller-provided pause offset', () => {
    expect(elapsedSeconds(1_000, 61_000, 120)).toBe(180);
  });

  it('builds analytics exclusively from supplied records', () => {
    const result = analyticsFromRecords({
      studySessions: [
        { duration_minutes: 45, subject_id: 1, started_at: '2026-11-22T08:00:00Z' },
        { duration_minutes: 26, elapsed_seconds: 1530, subject_id: 2, started_at: '2026-11-22T09:00:00Z' },
      ],
      tasks: [{ status: 'completed', priority: 'high' }, { status: 'pending', priority: 'low' }],
      habits: [{ id: 1 }],
      habitEntries: [{ completed: 1 }, { completed: 0 }],
    });
    expect(result).toEqual({
      totalStudyMinutes: 70.5,
      completedTasks: 1,
      openTasks: 1,
      habitCompletionRate: 50,
      subjectMinutes: [{ name: '1', minutes: 45 }, { name: '2', minutes: 25.5 }],
    });
  });
});

describe('SQLite migrations and repositories', () => {
  it('applies migrations, indexes, CRUD, cascade deletes and validation constraints', async () => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const db = new SQL.Database();
    db.run('PRAGMA foreign_keys = ON');
    db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const [id, name, sql] of migrations) {
      db.run('BEGIN');
      db.run(sql);
      db.run('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [id, name]);
      db.run('COMMIT');
    }
    db.run("INSERT INTO programmes (name, code) VALUES (?, ?)", ['Computer Science', 'CS']);
    db.run("INSERT INTO semesters (programme_id, name) VALUES (?, ?)", [1, 'Semester 1']);
    db.run("INSERT INTO subjects (semester_id, name) VALUES (?, ?)", [1, 'Algorithms']);
    expect(() => db.run("INSERT INTO availability (day_of_week, start_time, end_time) VALUES (?, ?, ?)", [7, '09:00', '10:00'])).toThrow();

    db.run("INSERT INTO units (subject_id, name) VALUES (?, ?)", [1, 'Graph theory']);
    const unitId = db.exec('SELECT last_insert_rowid()')[0].values[0][0] as number;
    db.run("INSERT INTO topics (unit_id, name, completed) VALUES (?, ?, ?)", [unitId, 'Dijkstra', 1]);
    expect(db.exec('SELECT COUNT(*) FROM topics')[0].values[0][0]).toBe(1);

    db.run('DELETE FROM programmes WHERE id = 1');
    expect(db.exec('SELECT COUNT(*) FROM subjects')[0].values[0][0]).toBe(0);
    expect(db.exec("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_tasks_due'")[0].values[0][0]).toBe(1);
    db.close();
  });

  it('preserves create, edit and delete changes across database export and reload', async () => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const db = new SQL.Database();
    db.run('CREATE TABLE IF NOT EXISTS programmes (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)');
    db.run('INSERT INTO programmes (name) VALUES (?)', ['Temporary Programme']);
    db.run('UPDATE programmes SET name = ? WHERE id = 1', ['Edited Programme']);
    const exported = db.export();
    db.close();

    const restored = new SQL.Database(exported);
    expect(restored.exec('SELECT name FROM programmes WHERE id = 1')[0].values[0][0]).toBe('Edited Programme');
    restored.run('DELETE FROM programmes WHERE id = 1');
    const deleted = restored.export();
    restored.close();

    const reloaded = new SQL.Database(deleted);
    expect(reloaded.exec('SELECT COUNT(*) FROM programmes')[0].values[0][0]).toBe(0);
    reloaded.close();
  });

  it('creates AI, task-link, study-session and work-session migration tables', async () => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const db = new SQL.Database();
    db.run('PRAGMA foreign_keys = ON');
    db.run(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const [id, name, sql] of migrations) {
      db.run('BEGIN');
      db.run(sql);
      db.run('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [id, name]);
      db.run('COMMIT');
    }
    for (const table of ['ai_divisions', 'ai_tools', 'ai_agents', 'agent_tasks', 'agent_activity', 'work_sessions', 'task_agents']) {
      expect(db.exec(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '${table}'`)[0].values[0][0]).toBe(1);
    }
    expect(db.exec("SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name IN ('unit_id','topic_id','inbox','completed_at','output_reference')")[0].values[0][0]).toBe(5);
    expect(db.exec("SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name IN ('subject_id','due_at','estimated_minutes')")[0].values[0][0]).toBe(3);
    expect(db.exec("SELECT COUNT(*) FROM pragma_table_info('task_workflows') WHERE name IN ('execution_status','review_status','completed_at','actual_output')")[0].values[0][0]).toBe(4);
    db.close();
  });

  it('seeds the predefined academic profile without fabricated completion records', async () => {
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const db = new SQL.Database();
    db.run('PRAGMA foreign_keys = ON');
    for (const [, , sql] of migrations) db.run(sql);
    db.run(initialAcademicProfilePreset);
    expect(db.exec('SELECT COUNT(*) FROM programmes')[0].values[0][0]).toBe(2);
    expect(db.exec('SELECT COUNT(*) FROM subjects')[0].values[0][0]).toBe(9);
    expect(db.exec('SELECT COUNT(*) FROM topics')[0].values[0][0]).toBe(57);
    expect(db.exec('SELECT COUNT(*) FROM topics WHERE completed = 1')[0].values[0][0]).toBe(0);
    db.close();
  });
});
