import { addDays, startOfDay } from 'date-fns';
import { expandCalendarEventOccurrences, expandTimetableOccurrences, type CalendarRecurrenceRow, type TimetableCalendarRow } from './business';

export interface PlannerTask { id: number; title: string; subject_id?: number | null; topic_id?: number | null; status: string; priority: string; due_at?: string | null; estimated_minutes?: number | null }
export interface PlannerAvailability { day_of_week: number; start_time: string; end_time: string; available: number | boolean }
export interface PlannedStudy { id?: number; task_id: number; start_at: string; end_at: string; locked: number | boolean; status: string; reason: string }
export interface PlannerData {
  tasks: PlannerTask[]; availability: PlannerAvailability[]; timetable: TimetableCalendarRow[];
  events: Array<CalendarRecurrenceRow & { all_day?: number | boolean }>; plans: PlannedStudy[];
  sessions: Array<{ task_id?: number | null; status?: string; elapsed_seconds?: number | null; duration_minutes?: number | null }>;
  subjects: Array<{ id: number; name: string; credits?: number }>;
  topics: Array<{ id: number; completed: number }>;
}
type Interval = { start: number; end: number };
const minute = 60_000;

function clockOn(day: Date, clock: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!match) return NaN;
  const date = new Date(day); date.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return date.getTime();
}

export function replaceablePlan(plan: PlannedStudy, start: number, end: number): boolean {
  return plan.status === 'planned' && !plan.locked && Date.parse(plan.start_at) >= start && Date.parse(plan.end_at) <= end;
}

export function plannerIntervals(data: PlannerData, start: number, end: number): Interval[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 8 * 86400000) return [];
  const windows: Interval[] = [];
  const blocked: Interval[] = [];
  for (let day = startOfDay(new Date(start)); day.getTime() < end; day = addDays(day, 1)) {
    for (const slot of data.availability.filter(row => Number(row.day_of_week) === day.getDay())) {
      const interval = { start: clockOn(day, slot.start_time), end: clockOn(day, slot.end_time) };
      if (interval.end > interval.start) (slot.available ? windows : blocked).push(interval);
    }
  }
  for (const event of data.events) {
    const duration = Math.max(0, Date.parse(event.end_at || '') - Date.parse(event.start_at)) || 0;
    for (const occurrence of expandCalendarEventOccurrences(event, new Date(start - Math.max(duration, 86400000) - 86400000), new Date(end))) {
      const from = event.all_day ? startOfDay(occurrence.date).getTime() : occurrence.date.getTime();
      const until = occurrence.endDate?.getTime() ?? addDays(startOfDay(occurrence.date), 1).getTime();
      blocked.push({ start: from, end: until });
    }
  }
  // Timetable rows have no occurrence date; reserve their weekday even for legacy one-off rows.
  const commitments = data.timetable.map(row => row.recurrence === 'none' ? { ...row, recurrence: 'weekly' } : row);
  for (const occurrence of expandTimetableOccurrences(commitments, data.subjects, new Date(start), new Date(end))) {
    blocked.push({ start: occurrence.date.getTime(), end: occurrence.endDate.getTime() });
  }
  for (const plan of data.plans) if (plan.status === 'planned' && !replaceablePlan(plan, start, end)) {
    blocked.push({ start: Date.parse(plan.start_at), end: Date.parse(plan.end_at) });
  }
  const merged: Interval[] = [];
  for (const window of windows.sort((a, b) => a.start - b.start)) {
    const current = { start: Math.max(start, window.start), end: Math.min(end, window.end) };
    if (current.end <= current.start) continue;
    const last = merged[merged.length - 1];
    if (last && current.start <= last.end) last.end = Math.max(last.end, current.end);
    else merged.push(current);
  }
  let free = merged;
  for (const block of blocked.filter(b => Number.isFinite(b.start) && b.end > b.start)) {
    free = free.flatMap(w => block.end <= w.start || block.start >= w.end ? [w] : [
      ...(block.start > w.start ? [{ start: w.start, end: block.start }] : []),
      ...(block.end < w.end ? [{ start: block.end, end: w.end }] : []),
    ]);
  }
  return free;
}

/** Deterministic, explainable allocation in chunks of at most 45 minutes. */
export function generateStudyPlan(data: PlannerData, start: number, end: number,
  weights = { deadline: 100, priority: 20, credits: 2, unfinishedTopic: 5 }): PlannedStudy[] {
  const free = plannerIntervals(data, start, end).map(w => ({ ...w }));
  const ranks: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const rank = (priority: string) => ranks[priority] || 0;
  const importance = (task: PlannerTask) => Number(data.subjects.find(s => s.id === task.subject_id)?.credits) || 0;
  const unfinishedTopic = (task: PlannerTask) => data.topics.find(t => t.id === task.topic_id)?.completed === 0 ? 1 : 0;
  const deadline = (task: PlannerTask) => { const value = Date.parse(task.due_at || ''); return Number.isFinite(value) ? value : Infinity; };
  const score = (task: PlannerTask) => {
    const days = (deadline(task) - start) / 86400000;
    const urgency = Number.isFinite(days) ? 1 / (1 + Math.max(0, days)) : 0;
    return weights.deadline * urgency + weights.priority * rank(task.priority) + weights.credits * importance(task) + weights.unfinishedTopic * unfinishedTopic(task);
  };
  const tasks = data.tasks.filter(t => !['completed', 'blocked', 'cancelled'].includes(t.status) && t.subject_id != null)
    .sort((a, b) => score(b) - score(a) || deadline(a) - deadline(b) || a.id - b.id);
  const result: PlannedStudy[] = [];
  for (const task of tasks) {
    const actual = data.sessions.filter(s => s.task_id === task.id && (!s.status || s.status === 'completed'))
      .reduce((sum, s) => sum + (Number(s.elapsed_seconds) > 0 ? Number(s.elapsed_seconds) / 60 : Number(s.duration_minutes) || 0), 0);
    const reserved = data.plans.filter(p => p.task_id === task.id && p.status === 'planned' && !replaceablePlan(p, start, end) && Date.parse(p.end_at) > start)
      .reduce((sum, p) => sum + Math.max(0, (Date.parse(p.end_at) - Date.parse(p.start_at)) / minute), 0);
    let remaining = Math.max(0, Math.floor(Number(task.estimated_minutes) || 0) - Math.ceil(actual + reserved));
    for (const slot of free) {
      while (remaining > 0) {
        const from = Math.ceil(slot.start / (5 * minute)) * 5 * minute;
        const due = deadline(task);
        const available = Math.floor((Math.min(slot.end, due > start ? due : Infinity) - from) / minute);
        const duration = Math.min(45, remaining, available);
        if (duration <= 0) break;
        const to = from + duration * minute;
        result.push({ task_id: task.id, start_at: new Date(from).toISOString(), end_at: new Date(to).toISOString(), locked: 0, status: 'planned',
          reason: `Priority ${task.priority}; ${task.due_at ? `due ${task.due_at}` : 'no deadline'}; subject weight ${importance(task)}${unfinishedTopic(task) ? '; topic not completed' : ''}` });
        slot.start = to; remaining -= duration;
      }
    }
  }
  return result;
}

export function validateStudyPlan(data: PlannerData, proposed: PlannedStudy[], start: number, end: number): void {
  if (!Array.isArray(proposed) || proposed.length > 1000 || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 8 * 86400000) throw new Error('Invalid planning range');
  const free = plannerIntervals(data, start, end);
  const used: Interval[] = [];
  for (const item of proposed) {
    const from = Date.parse(item.start_at), to = Date.parse(item.end_at);
    const task = data.tasks.find(t => t.id === item.task_id && t.subject_id != null && !['completed', 'blocked', 'cancelled'].includes(t.status));
    if (!task || !Number.isFinite(from) || !Number.isFinite(to) || to <= from ||
      !free.some(w => from >= w.start && to <= w.end) || used.some(w => from < w.end && to > w.start)) {
      throw new Error('A session conflicts with availability, a fixed commitment, another session, or an unavailable task');
    }
    used.push({ start: from, end: to });
  }
}
