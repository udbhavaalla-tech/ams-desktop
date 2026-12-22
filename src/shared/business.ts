import { addDays, addMonths, differenceInCalendarDays, differenceInCalendarMonths, parseISO } from 'date-fns';

export type TimeRange = { start: string; end: string };

export interface CalendarRecurrenceRow {
  id: number | string;
  start_at: string;
  end_at?: string | null;
  recurrence?: string | null;
}

/** Expand a series only inside the visible range, keeping occurrences out of the database. */
export function expandCalendarEventOccurrences(event: CalendarRecurrenceRow, rangeStart: Date, rangeEnd: Date) {
  const start = parseISO(event.start_at.replace(' ', 'T'));
  const end = event.end_at ? parseISO(event.end_at.replace(' ', 'T')) : null;
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(rangeStart.getTime()) ||
    !Number.isFinite(rangeEnd.getTime()) || rangeEnd < rangeStart) return [];
  const duration = end && Number.isFinite(end.getTime()) ? end.getTime() - start.getTime() : null;
  const recurrence = event.recurrence;
  const recurring = recurrence === 'daily' || recurrence === 'weekly' || recurrence === 'monthly';
  const step = recurrence === 'weekly' ? 7 : 1;
  let index = !recurring ? 0 : recurrence === 'monthly'
    ? Math.max(0, differenceInCalendarMonths(rangeStart, start) - 1)
    : Math.max(0, Math.floor(differenceInCalendarDays(rangeStart, start) / step) - 1);
  const result: Array<{ id: string; date: Date; endDate?: Date }> = [];
  for (;;) {
    const date = recurrence === 'monthly' ? addMonths(start, index) : addDays(start, index * step);
    if (!Number.isFinite(date.getTime()) || date > rangeEnd) break;
    if (date >= rangeStart) result.push({
      id: `cal-${event.id}-${formatDate(date)}`,
      date,
      endDate: duration === null ? undefined : new Date(date.getTime() + duration),
    });
    if (!recurring) break;
    index += 1;
  }
  return result;
}

export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

export function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return timeToMinutes(a.start) < timeToMinutes(b.end) &&
    timeToMinutes(b.start) < timeToMinutes(a.end);
}

export function detectOverlap(
  candidate: TimeRange & { day: string },
  existing: Array<TimeRange & { day: string }>,
): boolean {
  return existing.some(item => item.day === candidate.day && rangesOverlap(candidate, item));
}

export function findTimetableConflict(
  candidate: { id?: number; title: string; day: string; start: string; end: string; active: number | boolean },
  existing: Array<{ id: number; title: string; day_of_week: number | string; start_time: string; end_time: string; active: number | boolean }>,
): string | null {
  if (Number(candidate.active) !== 1 && candidate.active !== true) return null;
  for (const item of existing) {
    if (candidate.id !== undefined && Number(item.id) === Number(candidate.id)) continue;
    if (Number(item.active) !== 1 && item.active !== true) continue;
    if (String(item.day_of_week) !== candidate.day) continue;
    if (item.title.trim().toLowerCase() === candidate.title.trim().toLowerCase() &&
      item.start_time === candidate.start &&
      item.end_time === candidate.end) {
      return 'Duplicate timetable session';
    }
    if (rangesOverlap(
      { start: candidate.start, end: candidate.end },
      { start: item.start_time, end: item.end_time },
    )) {
      return `Timetable session overlaps "${item.title}"`;
    }
  }
  return null;
}

export function isTaskOverdue(status: string | undefined, dueAt: string | null | undefined, now = new Date()): boolean {
  if (!dueAt || status === 'completed') return false;
  const due = new Date(dueAt);
  return !isNaN(due.getTime()) && due.getTime() < now.getTime();
}

export function taskPriorityRank(priority: string | undefined): number {
  if (priority === 'high') return 3;
  if (priority === 'medium') return 2;
  if (priority === 'low') return 1;
  return 0;
}

export interface PrioritizedTask {
  status?: string;
  priority?: string;
  due_at?: string | null;
}

export function taskPriorityScore(task: PrioritizedTask, now = new Date()): number {
  if (task.status === 'completed') return Number.NEGATIVE_INFINITY;
  const dueAt = task.due_at ? new Date(task.due_at).getTime() : Number.NaN;
  const priority = taskPriorityRank(task.priority);
  if (!Number.isFinite(dueAt)) return priority;
  const deltaSeconds = (dueAt - now.getTime()) / 1000;
  return deltaSeconds < 0
    ? 2_000_000_000 + Math.min(-deltaSeconds, 999_999_999) + priority
    : 1_000_000_000 - Math.min(deltaSeconds, 999_999_999) + priority;
}

export function orderTasksByPriority<T extends PrioritizedTask>(tasks: T[], now = new Date()): T[] {
  return tasks
    .map((task, index) => ({ task, index, score: taskPriorityScore(task, now) }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ task }) => task);
}

export function calculateSyllabusCompletion(topics: Array<{ completed: number }>): number {
  if (!topics.length) return 0;
  return Math.round((topics.filter(topic => topic.completed === 1).length / topics.length) * 100);
}

export function calculateHabitStreak(entries: Array<{ entry_date: string; completed: number }>, today = new Date()) {
  const completed = new Set(entries.filter(item => item.completed === 1).map(item => item.entry_date));
  let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let streak = 0;
  while (completed.has(formatDate(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function elapsedSeconds(startedAt: number, now = Date.now(), pausedSeconds = 0): number {
  return Math.max(0, pausedSeconds + Math.floor((now - startedAt) / 1000));
}

export function executionMetrics(
  tasks: Array<{ id?: number | string; title?: string; status: string; completed_at?: string | null; estimated_minutes?: number | null; actual_minutes?: number | null }>,
  sessions: Array<{ status?: string; started_at: string; subject_id?: number | string | null; duration_minutes?: number | null; elapsed_seconds?: number | null; task_id?: number | string | null }>,
  now = new Date(),
) {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(todayStart); tomorrow.setDate(tomorrow.getDate() + 1);
  const weekStart = new Date(todayStart); weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekEnd.getDate() + 7);
  const completedSessions = sessions.filter(session => !session.status || session.status === 'completed');
  const inRange = (value: string | null | undefined, start: Date, end: Date) => {
    if (!value) return false;
    const date = new Date(value);
    return !isNaN(date.getTime()) && date >= start && date < end;
  };
  const sessionSeconds = (session: typeof sessions[number]) => Math.max(0, Number(session.elapsed_seconds) || (Number(session.duration_minutes) || 0) * 60);
  const sessionsToday = completedSessions.filter(s => inRange(s.started_at, todayStart, tomorrow));
  const sessionsThisWeek = completedSessions.filter(s => inRange(s.started_at, weekStart, weekEnd));
  const secondsToday = sessionsToday.reduce((sum, session) => sum + sessionSeconds(session), 0);
  const secondsThisWeek = sessionsThisWeek.reduce((sum, session) => sum + sessionSeconds(session), 0);
  const studyDays = new Set(sessionsThisWeek.map(session => new Date(session.started_at).toDateString())).size;
  return {
    completedToday: tasks.filter(task => task.status === 'completed' && inRange(task.completed_at, todayStart, tomorrow)).length,
    completedThisWeek: tasks.filter(task => task.status === 'completed' && inRange(task.completed_at, weekStart, weekEnd)).length,
    studyMinutesToday: Math.round(secondsToday / 60),
    studyMinutesThisWeek: Math.round(secondsThisWeek / 60),
    studyDaysThisWeek: studyDays,
    subjectMinutesThisWeek: [...sessionsThisWeek.reduce((map, session) => {
      const key = session.subject_id == null ? 'Unassigned' : String(session.subject_id);
      map.set(key, (map.get(key) || 0) + sessionSeconds(session));
      return map;
    }, new Map<string, number>())].map(([subject_id, seconds]) => ({ subject_id, minutes: Math.round(seconds / 60) })),
    estimatedVsActual: tasks.filter((task) => Number(task.actual_minutes) > 0).map((task, index) => ({
      taskId: task.id ?? index,
      title: task.title || `Task ${index + 1}`,
      estimatedMinutes: Math.max(0, Number(task.estimated_minutes) || 0),
      actualMinutes: Math.max(0, Number(task.actual_minutes) || 0),
    })),
  };
}

export function timetableExecutionMetrics(
  timetable: Array<{ id?: number | string; day_of_week: number | string; start_time: string; end_time: string; recurrence?: string | null; active?: number | boolean; task_id?: number | string | null; subject_id?: number | string | null }>,
  sessions: Array<{ id?: number | string; status?: string; started_at: string; elapsed_seconds?: number | null; duration_minutes?: number | null; task_id?: number | string | null; subject_id?: number | string | null }>,
  now = new Date(),
) {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const completedSessions = sessions.filter((session) => !session.status || session.status === 'completed');
  const usedSessionIds = new Set<string>();
  let plannedCount = 0;
  let completedCount = 0;
  let plannedMinutes = 0;
  let actualMinutes = 0;

  for (let offset = 0; offset < 7; offset += 1) {
    const date = new Date(monday); date.setDate(monday.getDate() + offset);
    const dayOfWeek = date.getDay();
    const entries = timetable.filter((entry) => (entry.active === undefined || Boolean(entry.active)) &&
      (entry.recurrence === 'daily' || Number(entry.day_of_week) === dayOfWeek));
    for (const entry of entries) {
      plannedCount += 1;
      const duration = Math.max(0, timeToMinutes(entry.end_time) - timeToMinutes(entry.start_time));
      plannedMinutes += duration;
      const match = completedSessions.find((session) => {
        if (session.id != null && usedSessionIds.has(String(session.id))) return false;
        const start = new Date(session.started_at);
        if (isNaN(start.getTime()) || start.getFullYear() !== date.getFullYear() || start.getMonth() !== date.getMonth() || start.getDate() !== date.getDate()) return false;
        if (entry.task_id != null) return String(session.task_id) === String(entry.task_id);
        if (entry.subject_id != null) return String(session.subject_id) === String(entry.subject_id);
        return false;
      });
      if (match) {
        completedCount += 1;
        if (match.id != null) usedSessionIds.add(String(match.id));
        actualMinutes += Number(match.elapsed_seconds) > 0 ? Number(match.elapsed_seconds) / 60 : Math.max(0, Number(match.duration_minutes) || 0);
      }
    }
  }
  return { plannedCount, completedThisWeek: completedCount, completionRate: plannedCount ? Math.round(completedCount / plannedCount * 100) : 0, plannedMinutes: Math.round(plannedMinutes), actualMinutes: Math.round(actualMinutes) };
}

export function calculateReminderOccurrences(
  startAt: string,
  recurrence: string,
  until: string | null,
  windowEnd: Date,
): string[] {
  const start = new Date(startAt);
  const end = until ? new Date(Math.min(new Date(until).getTime(), windowEnd.getTime())) : windowEnd;
  if (end < start) return [];
  const occurrences: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end && occurrences.length < 1000) {
    occurrences.push(cursor.toISOString());
    if (recurrence === 'daily') cursor.setDate(cursor.getDate() + 1);
    else if (recurrence === 'weekly') cursor.setDate(cursor.getDate() + 7);
    else if (recurrence === 'monthly') cursor.setMonth(cursor.getMonth() + 1);
    else break;
  }
  return occurrences;
}

export function advanceReminderSchedule(
  scheduledAt: string,
  recurrence: string,
): string | null {
  if (recurrence === 'once') return null;
  const next = new Date(scheduledAt);
  if (isNaN(next.getTime())) return null;
  if (recurrence === 'daily') next.setDate(next.getDate() + 1);
  else if (recurrence === 'weekly') next.setDate(next.getDate() + 7);
  else if (recurrence === 'monthly') next.setMonth(next.getMonth() + 1);
  else return null;
  return next.toISOString();
}

export function studySessionMinutes(session: {
  elapsed_seconds?: number | null;
  duration_minutes?: number | null;
}): number {
  const elapsedSeconds = Number(session.elapsed_seconds) || 0;
  return elapsedSeconds > 0 ? elapsedSeconds / 60 : Number(session.duration_minutes) || 0;
}

export function studyTopicMatchesSubject(topicSubjectId: number, subjectId: number): boolean {
  return Number.isInteger(topicSubjectId) && Number.isInteger(subjectId) && topicSubjectId === subjectId;
}

export interface TimetableCalendarRow {
  id: number | string;
  title: string;
  subject_id?: number | string | null;
  day_of_week: number | string;
  start_time: string;
  end_time: string;
  location?: string | null;
  recurrence?: string | null;
  active?: number | boolean | null;
}

export interface TimetableCalendarSubject {
  id: number | string;
  name: string;
  code?: string | null;
  color?: string | null;
}

export interface TimetableOccurrence {
  id: string;
  sourceId: number | string;
  title: string;
  subjectId?: number | string | null;
  subjectName?: string;
  color?: string;
  date: Date;
  endDate: Date;
  timeLabel: string;
  location?: string | null;
}

function parseClockTime(value: string): [number, number] | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export function expandTimetableOccurrences(
  sessions: TimetableCalendarRow[],
  subjects: TimetableCalendarSubject[],
  rangeStart: Date,
  rangeEnd: Date,
): TimetableOccurrence[] {
  if (!Number.isFinite(rangeStart.getTime()) || !Number.isFinite(rangeEnd.getTime()) || rangeEnd < rangeStart) {
    return [];
  }

  const subjectMap = new Map(subjects.map(subject => [String(subject.id), subject]));
  const firstDay = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate());
  const lastDay = new Date(rangeEnd.getFullYear(), rangeEnd.getMonth(), rangeEnd.getDate());
  const occurrences: TimetableOccurrence[] = [];

  for (const session of sessions) {
    if (session.active !== undefined && session.active !== null &&
      session.active !== true && Number(session.active) !== 1) continue;

    const recurrence = session.recurrence || 'weekly';
    if (recurrence !== 'weekly' && recurrence !== 'daily') continue;
    const dayOfWeek = Number(session.day_of_week);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) continue;
    const startTime = parseClockTime(session.start_time);
    const endTime = parseClockTime(session.end_time);
    if (!startTime || !endTime || startTime[0] * 60 + startTime[1] >= endTime[0] * 60 + endTime[1]) continue;

    const subject = session.subject_id === null || session.subject_id === undefined
      ? undefined
      : subjectMap.get(String(session.subject_id));
    for (const day = new Date(firstDay); day <= lastDay; day.setDate(day.getDate() + 1)) {
      if (recurrence === 'weekly' && day.getDay() !== dayOfWeek) continue;
      const start = new Date(day);
      start.setHours(startTime[0], startTime[1], 0, 0);
      const end = new Date(day);
      end.setHours(endTime[0], endTime[1], 0, 0);
      const label = subject
        ? `${subject.name}${subject.code ? ` (${subject.code})` : ''}`
        : session.title;
      occurrences.push({
        id: `timetable-${session.id}-${formatDate(day)}`,
        sourceId: session.id,
        title: label || 'Class Session',
        subjectId: session.subject_id,
        subjectName: subject?.name,
        color: subject?.color || undefined,
        date: start,
        endDate: end,
        timeLabel: `${session.start_time} - ${session.end_time}`,
        location: session.location || null,
      });
    }
  }

  return occurrences.sort((left, right) => left.date.getTime() - right.date.getTime() || left.id.localeCompare(right.id));
}

export function analyticsFromRecords(records: {
  studySessions: Array<{
    duration_minutes: number;
    elapsed_seconds?: number | null;
    subject_id: number | null;
    started_at: string;
  }>;
  tasks: Array<{ status: string; priority: string }>;
  habits: Array<{ id: number }>;
  habitEntries: Array<{ completed: number }>;
}) {
  const subjectMinutes = new Map<string, number>();
  for (const session of records.studySessions) {
    const key = session.subject_id ? String(session.subject_id) : 'Unassigned';
    subjectMinutes.set(key, (subjectMinutes.get(key) || 0) + studySessionMinutes(session));
  }
  return {
    totalStudyMinutes: records.studySessions.reduce((sum, item) => sum + studySessionMinutes(item), 0),
    completedTasks: records.tasks.filter(task => task.status === 'completed').length,
    openTasks: records.tasks.filter(task => task.status !== 'completed').length,
    habitCompletionRate: records.habitEntries.length
      ? Math.round(records.habitEntries.filter(item => item.completed === 1).length / records.habitEntries.length * 100)
      : 0,
    subjectMinutes: [...subjectMinutes.entries()].map(([name, minutes]) => ({ name, minutes })),
  };
}
