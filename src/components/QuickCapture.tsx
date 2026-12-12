import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { PageHeading } from './ui';
import { ErrorBanner } from './ui';

type Subject = { id: string | number; name: string; code?: string };
type Unit = { id: string | number; subject_id: string | number; name?: string; title?: string };
type Topic = { id: string | number; unit_id: string | number; name?: string; title?: string };

export default function QuickCapture({
  subjects,
  units,
  topics,
  onSaved,
}: {
  subjects: Subject[];
  units: Unit[];
  topics: Topic[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [priority, setPriority] = useState('medium');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const subjectUnits = useMemo(() => units.filter(unit => String(unit.subject_id) === subjectId), [units, subjectId]);
  const unitIds = useMemo(() => new Set(subjectUnits.map(unit => String(unit.id))), [subjectUnits]);
  const subjectTopics = useMemo(() => topics.filter(topic => unitIds.has(String(topic.unit_id))), [topics, unitIds]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      await window.ams.db.create('tasks', {
        title: title.trim(),
        description: notes.trim() || null,
        subject_id: subjectId ? Number(subjectId) : null,
        topic_id: topicId ? Number(topicId) : null,
        due_at: dueAt || null,
        priority,
        status: 'pending',
        estimated_minutes: 0,
        inbox: 1,
      });
      setTitle(''); setSubjectId(''); setTopicId(''); setDueAt(''); setPriority('medium'); setNotes('');
      setOpen(false);
      onSaved();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save this inbox item.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <button className="primary" type="button" onClick={() => { setError(''); setOpen(true); }}>+ Quick capture</button>
    {open && <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && setOpen(false)}>
      <form className="modal" onSubmit={event => void submit(event)}>
        <div className="modal-title"><div><h3>Quick capture</h3><span className="modal-subtitle">Save it now; organise the details later.</span></div><button className="icon-button" type="button" aria-label="Close" onClick={() => setOpen(false)}>×</button></div>
        {error && <div style={{ padding: '0 18px' }}><ErrorBanner message={error} /></div>}
        <div className="form-grid">
          <label className="span-2">Task title *<input autoFocus required value={title} onChange={event => setTitle(event.target.value)} placeholder="What needs doing?" /></label>
          <label>Subject<select value={subjectId} onChange={event => { setSubjectId(event.target.value); setTopicId(''); }}><option value="">Unassigned</option>{subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.code ? `${subject.code} · ` : ''}{subject.name}</option>)}</select></label>
          <label>Topic<select value={topicId} onChange={event => setTopicId(event.target.value)} disabled={!subjectId}><option value="">Unassigned</option>{subjectTopics.map(topic => <option key={topic.id} value={topic.id}>{topic.name || topic.title || `Topic ${topic.id}`}</option>)}</select></label>
          <label>Due date<input type="datetime-local" value={dueAt} onChange={event => setDueAt(event.target.value)} /></label>
          <label>Priority<select value={priority} onChange={event => setPriority(event.target.value)}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></label>
          <label className="span-2">Notes<textarea value={notes} onChange={event => setNotes(event.target.value)} placeholder="Optional context" /></label>
        </div>
        <div className="modal-actions"><button className="ghost" type="button" onClick={() => setOpen(false)}>Cancel</button><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save to Inbox'}</button></div>
      </form>
    </div>}
  </>;
}
