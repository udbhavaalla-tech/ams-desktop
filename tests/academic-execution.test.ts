import { queryTestDatabase } from "./database-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import type { AmsDatabase } from '../electron/database';
import { expandTimetableOccurrences, studyTopicMatchesSubject } from '../src/shared/business';
import { migrations } from '../src/shared/schema';

const electronState = vi.hoisted(() => ({ userDataPath: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => electronState.userDataPath,
    isPackaged: false,
  },
}));

describe('academic execution links and calendar occurrences', () => {
  let database: AmsDatabase;
  let Database: typeof AmsDatabase;
  let userDataPath = '';
  let initialized = false;

  beforeEach(async () => {
    userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-academic-execution-'));
    electronState.userDataPath = userDataPath;
    ({ AmsDatabase: Database } = await import('../electron/database'));
    database = new Database();
    await database.initialize();
    initialized = true;
  });

  afterEach(() => {
    if (initialized) database.close();
    initialized = false;
    if (userDataPath) fs.rmSync(userDataPath, { recursive: true, force: true });
  });

  async function createSubjectTopic(name: string): Promise<{ subjectId: number; topicId: number }> {
    const programme = await database.create('programmes', { name: `${name} Programme` }) as { id: number };
    const semester = await database.create('semesters', { programme_id: programme.id, name: `${name} Semester` }) as { id: number };
    const subject = await database.create('subjects', { semester_id: semester.id, name }) as { id: number };
    const unit = await database.create('units', { subject_id: subject.id, name: `${name} Unit` }) as { id: number };
    const topic = await database.create('topics', { unit_id: unit.id, name: `${name} Topic` }) as { id: number };
    return { subjectId: subject.id, topicId: topic.id };
  }

  it('migrates legacy study rows without losing data and indexes their topics', async () => {
    database.close();
    initialized = false;
    const SQL = await initSqlJs({
      locateFile: file => path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file),
    });
    const legacy = new SQL.Database();
    legacy.run('PRAGMA foreign_keys = ON');
    legacy.run(`CREATE TABLE schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const [id, name, sql] of migrations.filter(([id]) => id !== 5 && id !== 8)) {
      legacy.run('BEGIN');
      legacy.run(sql);
      legacy.run('INSERT INTO schema_migrations (id, name) VALUES (?, ?)', [id, name]);
      legacy.run('COMMIT');
    }
    legacy.run("INSERT INTO programmes (name) VALUES ('Existing programme')");
    legacy.run("INSERT INTO semesters (programme_id, name) VALUES (1, 'Existing semester')");
    legacy.run("INSERT INTO subjects (semester_id, name) VALUES (1, 'Existing subject')");
    legacy.run("INSERT INTO study_sessions (subject_id, title, started_at, duration_minutes) VALUES (1, 'Existing session', '2026-12-01T10:00:00.000Z', 25)");
    fs.writeFileSync(path.join(userDataPath, 'ams.sqlite'), Buffer.from(legacy.export()));
    legacy.close();

    database = new Database();
    await database.initialize();
    initialized = true;

    expect(await database.list('study_sessions')).toContainEqual(expect.objectContaining({
      title: 'Existing session',
      subject_id: 1,
      duration_minutes: 25,
      topic_id: null,
    }));
    expect(await queryTestDatabase(database, "SELECT name FROM pragma_table_info('study_sessions') WHERE name = 'topic_id'")).toHaveLength(1);
    expect(await queryTestDatabase(database, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_study_topic'")).toHaveLength(1);
  });

  it('persists valid topic/task links and rejects a topic from another subject', async () => {
    const first = await createSubjectTopic('Algorithms');
    const second = await createSubjectTopic('Networks');
    const task = await database.create('tasks', { title: 'Practice graphs', subject_id: first.subjectId }) as { id: number };
    const session = await database.create('study_sessions', {
      title: 'Graph practice',
      subject_id: first.subjectId,
      topic_id: first.topicId,
      task_id: task.id,
      started_at: '2026-12-01T10:00:00.000Z',
      duration_minutes: 20,
      elapsed_seconds: 1200,
    }) as { id: number };

    expect(() => database.create('study_sessions', {
      title: 'Mismatched topic',
      subject_id: first.subjectId,
      topic_id: second.topicId,
      started_at: '2026-12-01T11:00:00.000Z',
      duration_minutes: 10,
    })).toThrow('does not belong');
    expect(() => database.create('study_sessions', {
      title: 'Missing topic',
      subject_id: first.subjectId,
      topic_id: 99999,
      started_at: '2026-12-01T12:00:00.000Z',
      duration_minutes: 10,
    })).toThrow('does not exist');
    expect(() => database.update('study_sessions', session.id, {
      subject_id: second.subjectId,
    })).toThrow('does not belong');

    database.close();
    initialized = false;
    database = new Database();
    await database.initialize();
    expect(await database.get('study_sessions', session.id)).toMatchObject({
      subject_id: first.subjectId,
      topic_id: first.topicId,
      task_id: task.id,
      elapsed_seconds: 1200,
    });
    initialized = true;
  });

  it('renders recurring timetable items virtually without duplicating calendar events', async () => {
    const { subjectId } = await createSubjectTopic('Calculus');
    await database.create('timetable_sessions', {
      title: 'Calculus lecture',
      subject_id: subjectId,
      day_of_week: 0,
      start_time: '09:00',
      end_time: '10:00',
      recurrence: 'weekly',
      active: 1,
    });
    const subjects = await database.list('subjects') as Array<{ id: number; name: string; code?: string; color?: string }>;
    const timetable = await database.list('timetable_sessions') as Parameters<typeof expandTimetableOccurrences>[0];
    const occurrences = expandTimetableOccurrences(
      timetable,
      subjects,
      new Date(2026, 11, 20),
      new Date(2026, 11, 20, 23, 59, 59),
    );

    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].title).toBe('Calculus');
    expect(occurrences[0].timeLabel).toBe('09:00 - 10:00');
    expect(await database.list('calendar_events')).toHaveLength(0);
    expect(studyTopicMatchesSubject(subjectId, subjectId)).toBe(true);
    expect(studyTopicMatchesSubject(subjectId, subjectId + 1)).toBe(false);
  });
});
