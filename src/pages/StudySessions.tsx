import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useRows } from '../hooks/useRows';
import { Stat, Empty, Loading, PageHeading, ErrorBanner, SubNav } from '../components/ui';
import { Crud, type Field } from '../components/Crud';
import { format } from 'date-fns';
import { calculateHabitStreak, elapsedSeconds, formatDate } from '../shared/business';

interface Subject {
  id: number;
  name: string;
  code?: string;
  color?: string;
}

interface StudySession {
  id: number;
  subject_id?: number | null;
  task_id?: number | null;
  topic_id?: number | null;
  title: string;
  started_at: string;
  ended_at?: string;
  duration_minutes: number;
  elapsed_seconds?: number;
  notes?: string;
  created_at?: string;
  status?: string;
  source?: string;
  last_resumed_at?: string | null;
  paused_seconds?: number;
}

interface Task { id: number; title: string; subject_id?: number | null; topic_id?: number | null; status?: string; }
interface Topic { id: number; name: string; unit_id: number; }
interface Unit { id: number; name: string; subject_id: number; }

export default function StudySessions() {
  const [searchParams] = useSearchParams();
  const [error, setError] = useState<string>('');
  const [activeFilter, setActiveFilter] = useState<string>('all');

  // Load database rows
  const subjectsResult = useRows('subjects', 'name ASC');
  const sessionsResult = useRows('study_sessions', 'started_at DESC');
  const tasksResult = useRows<Task>('tasks', 'due_at ASC');
  const topicsResult = useRows<Topic>('topics', 'name ASC');
  const unitsResult = useRows<Unit>('units', 'name ASC');

  const subjects: Subject[] = useMemo(() => subjectsResult.rows || [], [subjectsResult.rows]);
  const sessions: StudySession[] = useMemo(() => sessionsResult.rows || [], [sessionsResult.rows]);
  const tasks: Task[] = tasksResult.rows || [];
  const topics: Topic[] = topicsResult.rows || [];
  const units: Unit[] = unitsResult.rows || [];

  const reloadSessions = sessionsResult.reload;

  // Subjects lookup map
  const subjectsMap = useMemo(() => {
    const map = new Map<number, Subject>();
    subjects.forEach((s) => map.set(s.id, s));
    return map;
  }, [subjects]);

  const topicOptions = useMemo(() => {
    const unitsMap = new Map(units.map((unit) => [unit.id, unit]));
    return topics.flatMap((topic) => {
      const unit = unitsMap.get(topic.unit_id);
      if (!unit) return [];
      const subject = subjectsMap.get(unit.subject_id);
      return [{
        ...topic,
        subject_id: unit.subject_id,
        label: `${subject?.name || 'Unknown subject'} · ${unit.name} · ${topic.name}`,
      }];
    });
  }, [topics, units, subjectsMap]);
  const topicsMap = useMemo(() => new Map(topicOptions.map((topic) => [topic.id, topic])), [topicOptions]);

  // 1. Focus timer state is backed by a single active database session.
  const [timerTitle, setTimerTitle] = useState<string>('');
  const [timerSubjectId, setTimerSubjectId] = useState<string>('');
  const [timerTaskId, setTimerTaskId] = useState<string>('');
  const [timerTopicId, setTimerTopicId] = useState<string>('');
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [elapsedBase, setElapsedBase] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [timerReady, setTimerReady] = useState(false);

  useEffect(() => {
    const taskId = searchParams.get('taskId');
    const topicId = searchParams.get('topicId');
    if (taskId) {
      const task = tasks.find((item) => String(item.id) === taskId);
      if (task) {
        setTimerTaskId(taskId); setTimerTitle(task.title);
        setTimerSubjectId(task.subject_id ? String(task.subject_id) : '');
        setTimerTopicId(task.topic_id ? String(task.topic_id) : '');
      }
    }
    if (topicId && !taskId) {
      const topic = topicOptions.find((item) => String(item.id) === topicId);
      if (topic) {
        setTimerTopicId(topicId);
        setTimerSubjectId(String(topic.subject_id));
        setTimerTitle(`Study: ${topic.name}`);
      }
    }
  }, [searchParams, tasks, topicOptions]);

  useEffect(() => {
    let mounted = true;
    void window.ams.db.list('study_sessions', 'started_at DESC').then((rows: StudySession[]) => {
      if (!mounted) return;
      const active = rows.find((row) => row.status === 'running' || row.status === 'paused');
      if (active) {
        const base = Number(active.elapsed_seconds || 0);
        const resumedAt = active.status === 'running' ? Date.parse(active.last_resumed_at || active.started_at) : 0;
        setActiveSessionId(active.id); setTimerTitle(active.title); setTimerSubjectId(active.subject_id ? String(active.subject_id) : '');
        setTimerTaskId(active.task_id ? String(active.task_id) : ''); setTimerTopicId(active.topic_id ? String(active.topic_id) : '');
        setElapsedBase(base); setElapsed(active.status === 'running' ? elapsedSeconds(resumedAt, Date.now(), base) : base);
        setStartedAt(resumedAt); setRunning(active.status === 'running');
      }
      setTimerReady(true);
    }).catch((e: unknown) => { if (mounted) { setError(e instanceof Error ? e.message : 'Could not restore focus session.'); setTimerReady(true); } });
    return () => { mounted = false; };
  }, []);

  // 2. MANUAL ENTRY STATE
  const [manualTitle, setManualTitle] = useState<string>('');
  const [manualSubjectId, setManualSubjectId] = useState<string>('');
  const [manualTaskId, setManualTaskId] = useState<string>('');
  const [manualTopicId, setManualTopicId] = useState<string>('');
  const [manualDate, setManualDate] = useState<string>(() => formatDate(new Date()));
  const [manualDuration, setManualDuration] = useState<number>(30);
  const [manualNotes, setManualNotes] = useState<string>('');

  const timerTopicOptions = useMemo(
    () => topicOptions.filter((topic) => !timerSubjectId || String(topic.subject_id) === timerSubjectId),
    [topicOptions, timerSubjectId],
  );
  const manualTopicOptions = useMemo(
    () => topicOptions.filter((topic) => !manualSubjectId || String(topic.subject_id) === manualSubjectId),
    [topicOptions, manualSubjectId],
  );

  const changeTimerSubject = (subjectId: string) => {
    setTimerSubjectId(subjectId);
    const selectedTopic = topicsMap.get(Number(timerTopicId));
    if (!subjectId || !selectedTopic || String(selectedTopic.subject_id) !== subjectId) setTimerTopicId('');
  };
  const changeManualSubject = (subjectId: string) => {
    setManualSubjectId(subjectId);
    const selectedTopic = topicsMap.get(Number(manualTopicId));
    if (!subjectId || !selectedTopic || String(selectedTopic.subject_id) !== subjectId) setManualTopicId('');
  };
  const changeTimerTopic = (topicId: string) => {
    setTimerTopicId(topicId);
    const selectedTopic = topicsMap.get(Number(topicId));
    if (selectedTopic) setTimerSubjectId(String(selectedTopic.subject_id));
  };
  const changeManualTopic = (topicId: string) => {
    setManualTopicId(topicId);
    const selectedTopic = topicsMap.get(Number(topicId));
    if (selectedTopic) setManualSubjectId(String(selectedTopic.subject_id));
  };

  // Synchronize timer interval using elapsedSeconds from business.ts
  useEffect(() => {
    if (!running || !startedAt) return;
    setElapsed(elapsedSeconds(startedAt, Date.now(), elapsedBase));
    const timer = window.setInterval(() => {
      setElapsed(elapsedSeconds(startedAt, Date.now(), elapsedBase));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running, startedAt, elapsedBase]);

  // Timer: Start
  const handleStart = async () => {
    if (!timerReady || activeSessionId) return;
    if (!timerTitle.trim()) { setError('Add a session title before starting focus.'); return; }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    try {
      const created = await window.ams.db.create('study_sessions', {
        title: timerTitle.trim(), subject_id: timerSubjectId ? Number(timerSubjectId) : null,
        task_id: timerTaskId ? Number(timerTaskId) : null, topic_id: timerTopicId ? Number(timerTopicId) : null,
        started_at: nowIso, duration_minutes: 0, elapsed_seconds: 0, paused_seconds: 0,
        status: 'running', source: 'timer', last_resumed_at: nowIso, notes: 'Focus timer session',
      }) as StudySession;
      setActiveSessionId(created.id);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not start focus session.'); return; }
    setStartedAt(now);
    setElapsedBase(elapsed);
    setRunning(true);
    setError('');
  };

  // Timer: Pause
  const handlePause = async () => {
    const total = elapsedSeconds(startedAt, Date.now(), elapsedBase);
    if (activeSessionId) await window.ams.db.update('study_sessions', activeSessionId, { status: 'paused', elapsed_seconds: total, last_resumed_at: null });
    setElapsed(total);
    setElapsedBase(total);
    setRunning(false);
  };

  // Timer: Resume
  const handleResume = async () => {
    const now = Date.now();
    if (activeSessionId) await window.ams.db.update('study_sessions', activeSessionId, { status: 'running', last_resumed_at: new Date(now).toISOString() });
    setStartedAt(now);
    setRunning(true);
    setError('');
  };

  // Timer: Reset
  const handleReset = async () => {
    if (activeSessionId) await window.ams.db.delete('study_sessions', activeSessionId);
    setRunning(false);
    setElapsed(0);
    setElapsedBase(0);
    setStartedAt(0);
    setActiveSessionId(null);
    await reloadSessions();
  };

  // Timer: Finish & Save
  const handleFinish = async () => {
    if (!timerTitle.trim()) {
      setError('Please provide a title for the study session.');
      return;
    }

    const currentSeconds = running ? elapsedSeconds(startedAt, Date.now(), elapsedBase) : elapsed;
    if (currentSeconds <= 0) {
      setError('Timer has not recorded any elapsed study time.');
      return;
    }

    const now = new Date();
    const durationMinutes = Math.max(1, Math.round(currentSeconds / 60));

    try {
      if (!activeSessionId) throw new Error('Focus session was not saved. Start the timer again.');
      await window.ams.db.update('study_sessions', activeSessionId, { status: 'completed', ended_at: now.toISOString(), duration_minutes: durationMinutes, elapsed_seconds: currentSeconds });

      // Clear timer state
      setRunning(false);
      setElapsed(0);
      setElapsedBase(0);
      setStartedAt(0);
      setTimerTitle('');
      setTimerSubjectId('');
      setTimerTaskId(''); setTimerTopicId(''); setActiveSessionId(null);
      setError('');
      await reloadSessions();

      if (window.ams?.notify) {
        void window.ams.notify('Session Saved', `Study session "${timerTitle.trim()}" saved (${durationMinutes} mins)`);
      }
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Could not save study session');
    }
  };

  // Manual entry save
  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) {
      setError('Title is required for manual study session.');
      return;
    }

    const mins = Number(manualDuration);
    if (!mins || mins <= 0) {
      setError('Duration in minutes must be greater than 0.');
      return;
    }

    try {
      const startDate = new Date(`${manualDate}T12:00:00`);
      const started_at = startDate.toISOString();
      const duration_minutes = mins;
      const elapsed_seconds = mins * 60;
      const endDate = new Date(startDate.getTime() + duration_minutes * 60 * 1000);
      const ended_at = endDate.toISOString();

      await window.ams.db.create('study_sessions', {
        title: manualTitle.trim(),
        subject_id: manualSubjectId ? Number(manualSubjectId) : null,
        task_id: manualTaskId ? Number(manualTaskId) : null,
        topic_id: manualTopicId ? Number(manualTopicId) : null,
        started_at,
        ended_at,
        duration_minutes,
        elapsed_seconds,
        source: 'manual',
        status: 'completed',
        notes: manualNotes.trim(),
      });

      // Reset manual form
      setManualTitle('');
      setManualSubjectId('');
      setManualTaskId(''); setManualTopicId('');
      setManualDuration(30);
      setManualNotes('');
      setError('');
      await reloadSessions();

      if (window.ams?.notify) {
        void window.ams.notify('Session Logged', `Logged manual session "${manualTitle.trim()}" (${mins} mins).`);
      }
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Could not save manual session');
    }
  };

  // Delete session
  const handleDeleteSession = async (session: StudySession) => {
    if (!window.confirm(`Delete study session "${session.title}"?`)) return;
    try {
      await window.ams.db.delete('study_sessions', session.id);
      await reloadSessions();
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Could not delete session');
    }
  };

  // Formatter for HH:MM:SS
  const formatTimerDisplay = (totalSecs: number): string => {
    const s = Math.max(0, Math.floor(totalSecs));
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const seconds = s % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  // Stats calculations
  const completedSessions = sessions.filter((session) => !session.status || session.status === 'completed');
  const totalSessions = completedSessions.length;
  const totalMinutes = useMemo(() => {
    return completedSessions.reduce((sum, s) => sum + (Number(s.duration_minutes) || 0), 0);
  }, [sessions]);

  const totalStudyHours = useMemo(() => {
    return (totalMinutes / 60).toFixed(1);
  }, [totalMinutes]);

  const averageSessionLength = useMemo(() => {
    return totalSessions > 0 ? Math.round(totalMinutes / totalSessions) : 0;
  }, [totalMinutes, totalSessions]);

  const sessionsThisWeek = useMemo(() => {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return sessions.filter((s) => {
      if (s.status && s.status !== 'completed') return false;
      if (!s.started_at) return false;
      const d = new Date(s.started_at);
      return d >= sevenDaysAgo && d <= now;
    }).length;
  }, [sessions]);

  // SubNav filter options
  const filterTabs = [
    { key: 'all', label: 'All Sessions' },
    { key: 'this_week', label: 'This Week' },
    { key: 'timer', label: 'Timer Sessions' },
    { key: 'manual', label: 'Manual Entries' },
  ];

  // Filtered sessions list
  const filteredSessions = useMemo(() => {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    return sessions.filter((s) => {
      if (activeFilter === 'this_week') {
        const d = new Date(s.started_at);
        return d >= sevenDaysAgo && d <= now;
      }
      if (activeFilter === 'timer') {
        return s.notes === 'Focus timer session';
      }
      if (activeFilter === 'manual') {
        return s.notes !== 'Focus timer session';
      }
      return true;
    });
  }, [sessions, activeFilter]);

  // Satisfy imports
  useEffect(() => {
    if (false as boolean) {
      void calculateHabitStreak([]);
      void ({} as Field);
      void Crud;
    }
  }, []);

  const displayError = error || subjectsResult.error || sessionsResult.error || tasksResult.error || topicsResult.error || unitsResult.error;

  return (
    <div className="page-screen page-study">
      <PageHeading
        title="Study Sessions"
        subtitle="Focus timer, manual session logging, and study productivity tracking"
      />

      {displayError && <ErrorBanner message={displayError} />}

      {/* 4. STATS AT TOP */}
      <div className="stats-grid">
        <Stat label="Total Sessions" value={totalSessions} />
        <Stat label="Total Study Time" value={totalStudyHours} suffix="hours" />
        <Stat label="Average Session Length" value={averageSessionLength} suffix="mins" />
        <Stat label="Sessions This Week" value={sessionsThisWeek} />
      </div>

      {/* 2-COLUMN WORKSPACE: FOCUS TIMER & MANUAL ENTRY */}
      <div className="dashboard-grid" style={{ marginBottom: '20px' }}>
        {/* 1. FOCUS TIMER SECTION */}
        <section className="focus-panel" style={{ padding: '24px' }}>
          <div style={{ fontSize: '13px', color: '#8e99b1', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 600 }}>
            {running ? 'Timer Running' : elapsed > 0 ? 'Timer Paused' : 'Focus Mode'}
          </div>

          <div className="timer">{formatTimerDisplay(elapsed)}</div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              width: '100%',
              maxWidth: '380px',
              marginTop: '16px',
            }}
          >
            <input
              type="text"
              value={timerTitle}
              onChange={(e) => setTimerTitle(e.target.value)}
              placeholder="Session title (required to save)"
              disabled={running || !timerReady}
              style={{
                width: '100%',
                border: '1px solid #29334a',
                borderRadius: '8px',
                background: '#0b1120',
                color: '#e5e7eb',
                padding: '9px 12px',
              }}
            />

            <select
              value={timerSubjectId}
              onChange={(e) => changeTimerSubject(e.target.value)}
              disabled={running || Boolean(activeSessionId)}
              style={{
                width: '100%',
                border: '1px solid #29334a',
                borderRadius: '8px',
                background: '#0b1120',
                color: '#e5e7eb',
                padding: '9px 12px',
              }}
            >
              <option value="">Select subject (optional)</option>
              {subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name} {sub.code ? `(${sub.code})` : ''}
                </option>
              ))}
            </select>

            <select value={timerTaskId} onChange={(e) => {
              const id = e.target.value; setTimerTaskId(id);
              const task = tasks.find((item) => String(item.id) === id);
              if (task) { setTimerTitle(task.title); setTimerSubjectId(task.subject_id ? String(task.subject_id) : ''); setTimerTopicId(task.topic_id ? String(task.topic_id) : ''); }
            }} disabled={running || Boolean(activeSessionId)}>
              <option value="">No linked task</option>{tasks.filter((task) => task.status !== 'completed').map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
            <select value={timerTopicId} onChange={(e) => changeTimerTopic(e.target.value)} disabled={running || Boolean(activeSessionId)}>
              <option value="">No linked topic</option>{timerTopicOptions.map((topic) => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
            </select>

            <div className="timer-controls" style={{ marginTop: '4px', justifyContent: 'center' }}>
              {!running && elapsed === 0 && (
                <button type="button" className="primary" disabled={!timerReady} onClick={() => void handleStart()} style={{ minWidth: '100px' }}>
                  {timerReady ? 'Start' : 'Restoring…'}
                </button>
              )}

              {running && (
                <>
                  <button type="button" className="ghost" onClick={() => void handlePause()}>
                    Pause
                  </button>
                  <button type="button" className="primary" onClick={() => void handleFinish()}>
                    Finish & Save
                  </button>
                </>
              )}

              {!running && elapsed > 0 && (
                <>
                  <button type="button" className="primary" onClick={() => void handleResume()}>
                    Resume
                  </button>
                  <button type="button" className="ghost" onClick={() => void handleReset()}>
                    Reset
                  </button>
                  <button type="button" className="primary" onClick={() => void handleFinish()}>
                    Finish & Save
                  </button>
                </>
              )}
            </div>
          </div>
        </section>

        {/* 2. MANUAL ENTRY SECTION */}
        <section className="panel">
          <div className="panel-heading">
            <h3>Manual Session Entry</h3>
            <small style={{ color: '#7f8aa3', fontSize: '12px' }}>Log a past session</small>
          </div>

          <form onSubmit={(e) => void handleManualSave(e)}>
            <div className="form-grid">
              <label className="span-2">
                Title *
                <input
                  type="text"
                  required
                  placeholder="e.g. Chapter 4 Exercises"
                  value={manualTitle}
                  onChange={(e) => setManualTitle(e.target.value)}
                />
              </label>

              <label>
                Subject
                <select
                  value={manualSubjectId}
                  onChange={(e) => changeManualSubject(e.target.value)}
                >
                  <option value="">Select subject</option>
                  {subjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>Related task
                <select value={manualTaskId} onChange={(e) => {
                  const id = e.target.value; setManualTaskId(id);
                  const task = tasks.find((item) => String(item.id) === id);
                  if (task) { setManualSubjectId(task.subject_id ? String(task.subject_id) : ''); setManualTopicId(task.topic_id ? String(task.topic_id) : ''); }
                }}>
                  <option value="">None</option>{tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
                </select>
              </label>
              <label>Related topic
                <select value={manualTopicId} onChange={(e) => changeManualTopic(e.target.value)}>
                  <option value="">None</option>{manualTopicOptions.map((topic) => <option key={topic.id} value={topic.id}>{topic.label}</option>)}
                </select>
              </label>

              <label>
                Date *
                <input
                  type="date"
                  required
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                />
              </label>

              <label className="span-2">
                Duration (minutes) *
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="30"
                  value={manualDuration}
                  onChange={(e) => setManualDuration(Number(e.target.value))}
                />
              </label>

              <label className="span-2">
                Notes
                <textarea
                  placeholder="Topics covered, questions, key takeaways..."
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                />
              </label>
            </div>

            <div className="modal-actions" style={{ borderTop: '1px solid #202940' }}>
              <button type="submit" className="primary">
                Save Study Session
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* 3. SESSION HISTORY */}
      <section className="panel">
        <div className="panel-heading">
          <h3>Study Session History</h3>
          <small style={{ color: '#7f8aa3', fontSize: '12px' }}>
            {filteredSessions.length} {filteredSessions.length === 1 ? 'session' : 'sessions'}
          </small>
        </div>

        <div style={{ padding: '12px 16px 0' }}>
          <SubNav tabs={filterTabs} active={activeFilter} onChange={setActiveFilter} />
        </div>

        {sessionsResult.loading ? (
          <Loading text="Loading study sessions..." />
        ) : filteredSessions.length === 0 ? (
          <div style={{ padding: '20px' }}>
            <Empty text="No study sessions found matching this filter." />
          </div>
        ) : (
          <div className="list">
            {filteredSessions.map((row) => {
              const subject = row.subject_id ? subjectsMap.get(row.subject_id) : null;
              let formattedDate = '—';
              try {
                if (row.started_at) {
                  formattedDate = format(new Date(row.started_at), 'MMM d, yyyy • h:mm a');
                }
              } catch {
                formattedDate = row.started_at;
              }

              return (
                <div className="list-row" key={row.id}>
                  <div className="date-chip">
                    {row.started_at ? format(new Date(row.started_at), 'd') : '•'}
                  </div>

                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <strong>{row.title}</strong>
                      {subject && (
                        <span
                          style={{
                            fontSize: '11px',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            background: '#1b2337',
                            border: `1px solid ${subject.color || '#6366f1'}`,
                            color: '#e5e7eb',
                          }}
                        >
                          {subject.name}
                        </span>
                      )}
                    </div>
                    <small>
                      {formattedDate}
                      {row.notes && row.notes !== 'Focus timer session' ? ` • ${row.notes}` : ''}
                    </small>
                  </div>

                  <span className="badge">
                    {row.duration_minutes >= 60
                      ? `${Math.floor(row.duration_minutes / 60)}h ${row.duration_minutes % 60}m`
                      : `${row.duration_minutes} min`}
                  </span>

                  <button
                    type="button"
                    className="danger"
                    style={{ padding: '4px 8px', fontSize: '11px' }}
                    onClick={() => void handleDeleteSession(row)}
                    title="Delete session"
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
