import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addDays, startOfDay } from 'date-fns';
import { generateStudyPlan, validateStudyPlan, type PlannerData } from '../src/shared/studyPlanner';

const state = vi.hoisted(() => ({ path: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.path, isPackaged: false } }));

function fixture(day: Date): PlannerData {
  return {
    tasks: [{ id: 1, title: 'Problem set', subject_id: 1, status: 'pending', priority: 'high', estimated_minutes: 90 }],
    subjects: [{ id: 1, name: 'Math', credits: 4 }], topics: [], sessions: [], plans: [],
    availability: [{ day_of_week: day.getDay(), start_time: '09:00', end_time: '12:00', available: 1 }],
    timetable: [{ id: 1, title: 'Class', day_of_week: day.getDay(), start_time: '10:00', end_time: '11:00', recurrence: 'weekly', active: 1 }],
    events: [{ id: 1, start_at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11, 30).toISOString(), end_at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12).toISOString(), recurrence: 'none' }],
  };
}

describe('adaptive study planner', () => {
  it('allocates deterministically around fixed events and rejects conflicts', () => {
    const day = new Date(2027, 0, 4);
    const data = fixture(day), start = day.getTime(), end = addDays(day, 1).getTime();
    const plans = generateStudyPlan(data, start, end);
    expect(plans.map(p => (Date.parse(p.end_at) - Date.parse(p.start_at)) / 60000)).toEqual([45, 15, 30]);
    expect(generateStudyPlan(data, start, end)).toEqual(plans);
    expect(() => validateStudyPlan(data, plans, start, end)).not.toThrow();
    expect(() => validateStudyPlan(data, [plans[0], plans[0]], start, end)).toThrow();
    expect(() => validateStudyPlan(data, [{ ...plans[0], start_at: new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10).toISOString() }], start, end)).toThrow();
  });

  it('preserves locked sessions and accounts for completed study time', () => {
    const day = new Date(2027, 0, 4), data = fixture(day), start = day.getTime(), end = addDays(day, 1).getTime();
    const first = generateStudyPlan(data, start, end)[0];
    data.plans = [{ ...first, id: 8, locked: 1 }];
    data.sessions = [{ task_id: 1, status: 'completed', duration_minutes: 15 }];
    const next = generateStudyPlan(data, start, end);
    expect(next.reduce((n, p) => n + (Date.parse(p.end_at) - Date.parse(p.start_at)) / 60000, 0)).toBe(30);
    expect(() => validateStudyPlan(data, next, start, end)).not.toThrow();
  });

  it('reserves legacy one-off timetable rows conservatively', () => {
    const day = new Date(2027, 0, 4), data = fixture(day);
    data.timetable[0].recurrence = 'none';
    const plans = generateStudyPlan(data, day.getTime(), addDays(day, 1).getTime());
    expect(plans.every(p => Date.parse(p.end_at) <= new Date(day.getFullYear(), day.getMonth(), day.getDate(), 10).getTime() ||
      Date.parse(p.start_at) >= new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11).getTime())).toBe(true);
  });

  afterEach(() => { if (state.path) fs.rmSync(state.path, { recursive: true, force: true }); state.path = ''; });
  it('persists reviewed plans atomically across restart and protects manual changes', async () => {
    state.path = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-planner-test-'));
    const { AmsDatabase } = await import('../electron/database');
    let db = new AmsDatabase(); await db.initialize();
    expect(() => db.get('subjects WHERE 1=1', 1)).toThrow('Unknown entity');
    const day = addDays(startOfDay(new Date()), 1), start = day.toISOString(), end = addDays(day, 7).toISOString();
    const subject = (db.list('subjects') as Array<{ id: number }>)[0];
    db.create('tasks', { title: 'Review', subject_id: subject.id, priority: 'high', estimated_minutes: 60 });
    db.create('availability', { day_of_week: day.getDay(), start_time: '09:00', end_time: '12:00', available: 1 });
    const plans = db.previewStudyPlan(start, end);
    expect(plans.length).toBeGreaterThan(0);
    db.saveStudyPlan(start, end, [{ ...plans[0], locked: 1 }]);
    expect(() => db.saveStudyPlan(start, end, [plans[0]])).toThrow();
    db.close(); db = new AmsDatabase(); await db.initialize();
    const saved = db.list('planned_study_sessions') as Array<{ id: number; locked: number; status: string }>;
    expect(saved).toHaveLength(1); expect(saved[0].locked).toBe(1);
    db.markStudyPlan(saved[0].id, 'missed');
    expect((db.list('planned_study_sessions') as typeof saved)[0].status).toBe('missed');
    db.close();
  });
});
