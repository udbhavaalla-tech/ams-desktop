export type TimeRange = { start: string; end: string };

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
  id: number;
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

export function executionMetrics(
  tasks: Array<{ status: string; completed_at?: string | null; estimated_minutes: number }>,
  sessions: Array<{
    status: string;
    started_at: string;
    elapsed_seconds?: number | null;
    duration_minutes?: number | null;
    subject_id: number | null;
  }>,
  now = new Date(),
) {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const mondayOffset = (todayStart.getDay() + 6) % 7;
  const weekStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), todayStart.getDate() - mondayOffset);
  const isWithin = (date: Date, start: Date, end: Date) => date >= start && date < end;
  const completedToday = tasks.filter(task => {
    if (task.status !== 'completed' || !task.completed_at) return false;
    const completedAt = new Date(task.completed_at);
    return Number.isFinite(completedAt.getTime()) && isWithin(completedAt, todayStart, tomorrowStart);
  }).length;

  const subjectSeconds = new Map<string, number>();
  let studySecondsToday = 0;
  for (const session of sessions) {
    if (session.status !== 'completed') continue;
    const startedAt = new Date(session.started_at);
    if (!Number.isFinite(startedAt.getTime()) || startedAt >= tomorrowStart) continue;
    const seconds = Number(session.elapsed_seconds) > 0
      ? Number(session.elapsed_seconds)
      : Math.max(0, Number(session.duration_minutes) || 0) * 60;
    if (isWithin(startedAt, todayStart, tomorrowStart)) studySecondsToday += seconds;
    if (startedAt >= weekStart) {
      const subjectId = session.subject_id === null ? 'Unassigned' : String(session.subject_id);
      subjectSeconds.set(subjectId, (subjectSeconds.get(subjectId) || 0) + seconds);
    }
  }

  return {
    completedToday,
    studyMinutesToday: studySecondsToday / 60,
    subjectMinutesThisWeek: [...subjectSeconds.entries()]
      .map(([subject_id, seconds]) => ({ subject_id, minutes: seconds / 60 })),
  };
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
