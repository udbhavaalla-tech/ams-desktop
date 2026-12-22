import { useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { useRows } from '../hooks/useRows';
import { ErrorBanner, PageHeading, SuccessBanner } from '../components/ui';
import type { PlannedStudy, PlannerTask } from '../shared/studyPlanner';

const localInput = (date: Date) => format(date, "yyyy-MM-dd'T'HH:mm");

export default function StudyPlanner() {
  const { rows: saved, reload, error: loadError } = useRows<PlannedStudy>('planned_study_sessions', 'start_at ASC');
  const { rows: tasks } = useRows<PlannerTask>('tasks');
  const { rows: sessions } = useRows<{ task_id?: number | null; status?: string; elapsed_seconds?: number; duration_minutes?: number }>('study_sessions');
  const { rows: availability } = useRows('availability');
  const [day, setDay] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [preview, setPreview] = useState<PlannedStudy[] | null>(null);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => new Map(tasks.map(task => [task.id, task.title])), [tasks]);

  async function generate() {
    setBusy(true); setError(''); setMessage(''); setPreview(null);
    try {
      const now = Math.ceil(Date.now() / 300000) * 300000;
      const start = new Date(Math.max(now, parseISO(day).getTime()));
      if (!Number.isFinite(start.getTime())) throw new Error('Choose a valid start date.');
      const next = { start: start.toISOString(), end: addDays(start, 7).toISOString() };
      const plans = await window.ams.planner.preview(next.start, next.end);
      setRange(next); setPreview(plans);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not generate a plan.'); }
    finally { setBusy(false); }
  }

  function edit(index: number, field: 'start_at' | 'end_at', value: string) {
    const date = parseISO(value);
    if (!Number.isFinite(date.getTime())) return;
    setPreview(current => current?.map((item, i) => i === index ? { ...item, [field]: date.toISOString(), locked: 1, reason: 'Manual adjustment' } : item) ?? null);
  }

  async function save() {
    if (!range || !preview?.length) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await window.ams.planner.save(range.start, range.end, preview);
      setPreview(null); setMessage('Plan saved. Manually adjusted sessions are protected during regeneration.'); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the plan.'); }
    finally { setBusy(false); }
  }

  async function mark(id: number, status: string) {
    setBusy(true); setError(''); setMessage('');
    try { await window.ams.planner.mark(id, status); await reload(); setMessage('Session updated.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not update session.'); }
    finally { setBusy(false); }
  }

  return <div className="page-screen">
    <PageHeading title="Adaptive Study Planner" subtitle="Allocate academic tasks around fixed commitments and available study periods." />
    <ErrorBanner message={error || loadError} /><SuccessBanner message={message} />
    <section className="panel">
      <h2>Generate a seven day plan</h2>
      <p>Uses task deadlines, priority, subject credits, unfinished topics and recorded study time. Set available periods in Timetable first. Fixed calendar events and classes are protected.</p>
      {!availability.some(row => Boolean(row.available)) && <p>No available periods are configured. Add availability in Timetable to generate sessions.</p>}
      <label>Start date <input type="date" value={day} onChange={e => { setDay(e.target.value); setPreview(null); }} /></label>
      <button className="primary" disabled={busy || !day} onClick={() => void generate()}>Preview plan</button>
    </section>
    {preview && <section className="panel">
      <h2>Review proposed sessions</h2>
      <p>Saving replaces unlocked planned sessions inside this window. Adjusted sessions are protected. Conflicts are checked on save.</p>
      {!preview.length && <p>No sessions fit the available periods and deadlines.</p>}
      {preview.map((item, index) => <div className="card" key={`${item.task_id}-${index}`}>
        <strong>{names.get(item.task_id) || `Task ${item.task_id}`}</strong><p>{item.reason}</p>
        <label>Start <input type="datetime-local" value={localInput(new Date(item.start_at))} onChange={e => edit(index, 'start_at', e.target.value)} /></label>
        <label>End <input type="datetime-local" value={localInput(new Date(item.end_at))} onChange={e => edit(index, 'end_at', e.target.value)} /></label>
        <button className="ghost" onClick={() => setPreview(preview.filter((_, i) => i !== index))}>Remove proposal</button>
      </div>)}
      <button className="primary" disabled={busy || !preview.length} onClick={() => void save()}>Save reviewed plan</button>
    </section>}
    <section className="panel"><h2>Saved sessions</h2>
      {!saved.length && <p>No saved study plans yet.</p>}
      {saved.map(item => <div className="card" key={item.id}>
        <strong>{names.get(item.task_id) || `Task ${item.task_id}`}</strong>
        <p>{format(new Date(item.start_at), 'PP p')} – {format(new Date(item.end_at), 'PP p')} · {item.status}{item.locked ? ' · protected' : ''}</p>
        {item.status === 'planned' && <div className="row-actions">
          {(['completed', 'missed', 'cancelled'] as const).map(status => <button className="ghost" key={status} disabled={busy} onClick={() => void mark(item.id!, status)}>Mark {status}</button>)}
        </div>}
      </div>)}
    </section>
    <section className="panel"><h2>Planned and recorded time</h2>
      <p>Recorded time comes from completed study sessions linked to the task.</p>
      {tasks.filter(task => saved.some(plan => plan.task_id === task.id && plan.status !== 'cancelled')).map(task => {
        const planned = saved.filter(plan => plan.task_id === task.id && plan.status !== 'cancelled' && plan.status !== 'missed')
          .reduce((sum, plan) => sum + (Date.parse(plan.end_at) - Date.parse(plan.start_at)) / 60000, 0);
        const actual = sessions.filter(session => session.task_id === task.id && (!session.status || session.status === 'completed'))
          .reduce((sum, session) => sum + (Number(session.elapsed_seconds) > 0 ? Number(session.elapsed_seconds) / 60 : Number(session.duration_minutes) || 0), 0);
        return <p key={task.id}><strong>{task.title}</strong> · {Math.round(planned)} min planned · {Math.round(actual)} min recorded</p>;
      })}
    </section>
  </div>;
}
