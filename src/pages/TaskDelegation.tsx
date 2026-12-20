import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Empty, ErrorBanner, Loading, PageHeading, SubNav, SuccessBanner } from '../components/ui';
import {
  EXECUTION_STATUSES,
  filterDelegatedTasks,
  sortDelegatedTasks,
  type DelegatedTask,
  type DelegatedTaskSort,
  type ExecutionStatus,
} from '../shared/taskDelegation';

type Row = Record<string, any>;
type AssignmentDraft = { agent_id: number; responsibility: string };
type View = 'board' | 'list' | 'review' | 'history';

const initialForm = {
  title: '',
  description: '',
  subject_id: '',
  due_at: '',
  priority: 'medium',
  estimated_minutes: '',
  project_id: '',
  division_id: '',
  modality: 'text',
  execution_status: 'inbox',
  input_reference: '',
  expected_output: '',
  notes: '',
  started_at: '',
};

const nextStatuses: Record<string, ExecutionStatus[]> = {
  inbox: ['planned', 'assigned', 'cancelled'],
  planned: ['inbox', 'assigned', 'in_progress', 'blocked', 'cancelled'],
  assigned: ['planned', 'in_progress', 'waiting', 'blocked', 'cancelled'],
  in_progress: ['assigned', 'waiting', 'blocked', 'cancelled'],
  waiting: ['in_progress', 'blocked', 'cancelled'],
  completed: ['in_progress', 'cancelled'],
  blocked: ['planned', 'assigned', 'in_progress', 'cancelled'],
  cancelled: ['inbox', 'planned'],
};

const executionLabel = (status: string) =>
  EXECUTION_STATUSES.find(item => item.value === status)?.label || status;

const reviewLabel = (status: string) => ({
  not_submitted: 'Not submitted',
  submitted: 'Submitted for review',
  revision_requested: 'Revision requested',
  approved: 'Director approved',
  rejected: 'Rejected',
}[status] || status);

function formatDate(value: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export default function TaskDelegation() {
  const [tasks, setTasks] = useState<DelegatedTask[]>([]);
  const [agents, setAgents] = useState<Row[]>([]);
  const [projects, setProjects] = useState<Row[]>([]);
  const [divisions, setDivisions] = useState<Row[]>([]);
  const [tools, setTools] = useState<Row[]>([]);
  const [assignments, setAssignments] = useState<Row[]>([]);
  const [projectLinks, setProjectLinks] = useState<Row[]>([]);
  const [taskTools, setTaskTools] = useState<Row[]>([]);
  const [submissions, setSubmissions] = useState<Row[]>([]);
  const [reviews, setReviews] = useState<Row[]>([]);
  const [activities, setActivities] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>('board');
  const [search, setSearch] = useState('');
  const [executionFilter, setExecutionFilter] = useState('');
  const [reviewFilter, setReviewFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [divisionFilter, setDivisionFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sortBy, setSortBy] = useState<DelegatedTaskSort>('due_soonest');
  const [editing, setEditing] = useState<DelegatedTask | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selected, setSelected] = useState<DelegatedTask | null>(null);
  const [form, setForm] = useState({ ...initialForm });
  const [assignmentDrafts, setAssignmentDrafts] = useState<AssignmentDraft[]>([]);
  const [selectedTools, setSelectedTools] = useState<number[]>([]);
  const [reviewTarget, setReviewTarget] = useState<DelegatedTask | null>(null);
  const [reviewDecision, setReviewDecision] = useState('approved');
  const [reviewFeedback, setReviewFeedback] = useState('');
  const [submissionTarget, setSubmissionTarget] = useState<{ task: DelegatedTask; assignment: Row } | null>(null);
  const [submissionOutput, setSubmissionOutput] = useState('');
  const [submissionNotes, setSubmissionNotes] = useState('');

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [
        taskRows, workflowRows, agentRows, projectRows, divisionRows, toolRows,
        assignmentRows, projectMemberships, taskToolRows, submissionRows, reviewRows, activityRows,
      ] = await Promise.all([
        window.ams.db.list('tasks', 'due_at ASC'),
        window.ams.db.list('task_workflows', 'updated_at DESC'),
        window.ams.db.list('ai_agents', 'name ASC'),
        window.ams.db.list('ai_projects', 'name ASC'),
        window.ams.db.list('ai_divisions', 'name ASC'),
        window.ams.db.list('ai_tools', 'name ASC'),
        window.ams.db.list('agent_tasks', 'assigned_at DESC'),
        window.ams.db.list('ai_agent_projects'),
        window.ams.db.list('task_tools'),
        window.ams.db.list('task_submissions', 'revision_number DESC'),
        window.ams.db.list('task_reviews', 'reviewed_at DESC'),
        window.ams.db.list('task_activity', 'created_at DESC'),
      ]);
      const byId = new Map<number, Row>(taskRows.map((row: Row) => [Number(row.id), row]));
      const delegated = (workflowRows as Row[]).flatMap(workflow => {
        const task = byId.get(Number(workflow.task_id));
        return task ? [{ ...task, ...workflow, id: Number(task.id) } as DelegatedTask] : [];
      });
      setTasks(delegated);
      setAgents(agentRows.filter((agent: Row) => !agent.archived_at));
      setProjects(projectRows);
      setDivisions(divisionRows);
      setTools(toolRows);
      setAssignments(assignmentRows);
      setProjectLinks(projectMemberships);
      setTaskTools(taskToolRows);
      setSubmissions(submissionRows);
      setReviews(reviewRows);
      setActivities(activityRows);
      setSelected(current => current ? delegated.find(task => task.id === current.id) || null : null);
      setReviewTarget(current => current ? delegated.find(task => task.id === current.id) || null : null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load delegated tasks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const filteredTasks = useMemo(() => filterDelegatedTasks(
    tasks,
    assignments.map(item => ({ task_id: Number(item.task_id), agent_id: Number(item.agent_id), status: String(item.status) })),
    {
      search,
      executionStatus: executionFilter,
      reviewStatus: reviewFilter,
      agentId: agentFilter,
      divisionId: divisionFilter,
      projectId: projectFilter,
      priority: priorityFilter,
    },
  ), [tasks, assignments, search, executionFilter, reviewFilter, agentFilter, divisionFilter, projectFilter, priorityFilter]);
  const sortedTasks = useMemo(() => sortDelegatedTasks(filteredTasks, sortBy), [filteredTasks, sortBy]);

  const taskAssignments = (taskId: number) => assignments.filter(item => Number(item.task_id) === taskId);
  const activeAssignments = (taskId: number) => taskAssignments(taskId)
    .filter(item => item.status === 'assigned' || item.status === 'working');
  const taskName = (taskId: number) => tasks.find(task => task.id === taskId)?.title || `Task ${taskId}`;
  const agentName = (agentId: number) => agents.find(agent => Number(agent.id) === agentId)?.name || `Agent ${agentId}`;
  const divisionName = (divisionId: number | null) => divisions.find(item => Number(item.id) === divisionId)?.name || 'No division';
  const projectName = (projectId: number | null) => projects.find(item => Number(item.id) === projectId)?.name || 'No project';

  function openEditor(task?: DelegatedTask) {
    setError('');
    setNotice('');
    setEditorOpen(true);
    setEditing(task || null);
    if (!task) {
      setForm({ ...initialForm });
      setAssignmentDrafts([]);
      setSelectedTools([]);
      return;
    }
    const taskAssignmentsForEdit = activeAssignments(task.id);
    setForm({
      title: task.title,
      description: task.description || '',
      subject_id: task.subject_id === null ? '' : String(task.subject_id || ''),
      due_at: task.due_at ? new Date(task.due_at).toISOString().slice(0, 16) : '',
      priority: task.priority || 'medium',
      estimated_minutes: task.estimated_minutes === null ? '' : String(task.estimated_minutes || ''),
      project_id: task.project_id === null ? '' : String(task.project_id || ''),
      division_id: task.division_id === null ? '' : String(task.division_id || ''),
      modality: task.modality || 'text',
      execution_status: task.execution_status,
      input_reference: task.input_reference || '',
      expected_output: task.expected_output || '',
      notes: task.notes || '',
      started_at: task.started_at ? new Date(task.started_at).toISOString().slice(0, 16) : '',
    });
    setAssignmentDrafts(taskAssignmentsForEdit.map(item => ({
      agent_id: Number(item.agent_id),
      responsibility: String(item.responsibility || ''),
    })));
    setSelectedTools(taskTools.filter(item => Number(item.task_id) === task.id).map(item => Number(item.tool_id)));
  }

  function setAssignment(agentId: number, checked: boolean) {
    setAssignmentDrafts(current => checked
      ? current.some(item => item.agent_id === agentId) ? current : [...current, { agent_id: agentId, responsibility: '' }]
      : current.filter(item => item.agent_id !== agentId));
  }

  function assignProjectTeam() {
    const projectId = Number(form.project_id);
    if (!projectId) {
      setError('Choose a project before assigning its team.');
      return;
    }
    const team = projectLinks.filter(link => Number(link.project_id) === projectId)
      .map(link => agents.find(agent => Number(agent.id) === Number(link.agent_id)))
      .filter((agent): agent is Row => Boolean(agent && !agent.archived_at && agent.current_status !== 'Disabled'));
    if (!team.length) {
      setError('This project has no available agent members.');
      return;
    }
    setError('');
    setAssignmentDrafts(current => {
      const result = [...current];
      for (const agent of team) {
        if (!result.some(item => item.agent_id === Number(agent.id))) {
          result.push({ agent_id: Number(agent.id), responsibility: '' });
        }
      }
      return result;
    });
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.saveDelegatedTask(
        editing?.id,
        {
          title: form.title,
          description: form.description,
          subject_id: form.subject_id ? Number(form.subject_id) : null,
          due_at: form.due_at ? new Date(form.due_at).toISOString() : null,
          priority: form.priority,
          estimated_minutes: form.estimated_minutes ? Number(form.estimated_minutes) : 0,
          project_id: form.project_id ? Number(form.project_id) : null,
          division_id: form.division_id ? Number(form.division_id) : null,
          modality: form.modality,
          execution_status: form.execution_status,
          input_reference: form.input_reference,
          expected_output: form.expected_output,
          notes: form.notes,
          ...(form.started_at ? { started_at: new Date(form.started_at).toISOString() } : {}),
        },
        assignmentDrafts,
        selectedTools,
      );
      setEditing(null);
      setEditorOpen(false);
      setNotice('Task saved.');
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save task');
    } finally {
      setBusy(false);
    }
  }

  async function transition(task: DelegatedTask, status: ExecutionStatus) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.transitionTask(task.id, status);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change execution status');
    } finally {
      setBusy(false);
    }
  }

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submissionTarget || busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.submitTask(
        submissionTarget.task.id,
        Number(submissionTarget.assignment.id),
        submissionOutput,
        submissionNotes,
      );
      setNotice('Submission sent to the Director review queue. It is not approved.');
      setSubmissionTarget(null);
      setSubmissionOutput('');
      setSubmissionNotes('');
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not submit task output');
    } finally {
      setBusy(false);
    }
  }

  async function reviewTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewTarget || busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.reviewTask(
        reviewTarget.id,
        reviewDecision,
        reviewFeedback,
        'Director',
      );
      setNotice(reviewDecision === 'approved' ? 'Task approved by the Director.' : 'Review decision recorded.');
      setReviewTarget(null);
      setReviewFeedback('');
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not record review decision');
    } finally {
      setBusy(false);
    }
  }

  const tabs = [
    { id: 'board', label: 'Kanban', count: filteredTasks.length },
    { id: 'list', label: 'Task list', count: filteredTasks.length },
    { id: 'review', label: 'Review queue', count: tasks.filter(task => task.review_status === 'submitted').length },
    { id: 'history', label: 'Completed history', count: tasks.filter(task => task.execution_status === 'completed').length },
  ];

  const lanes: ExecutionStatus[] = ['inbox', 'planned', 'assigned', 'in_progress', 'waiting', 'blocked', 'completed', 'cancelled'];

  return (
    <div className="page-screen page-delegation delegation-page">
      <PageHeading title="Task Delegation & Review" description="Assign work, retain its history, and keep Director approval distinct from agent completion.">
        <button className="primary" onClick={() => openEditor()}>+ New delegated task</button>
      </PageHeading>
      {error && <ErrorBanner message={error} />}
      {notice && <SuccessBanner message={notice} />}
      <div className="delegation-summary">
        <div><span>Delegated tasks</span><strong>{tasks.length}</strong></div>
        <div><span>Active assignments</span><strong>{assignments.filter(item =>
          ['assigned', 'working'].includes(item.status) && tasks.some(task => task.id === Number(item.task_id))
        ).length}</strong></div>
        <div><span>Awaiting Director</span><strong>{tasks.filter(task => task.review_status === 'submitted').length}</strong></div>
        <div><span>Approved</span><strong>{tasks.filter(task => task.review_status === 'approved').length}</strong></div>
      </div>
      <div className="delegation-filters">
        <input aria-label="Search delegated tasks" placeholder="Search title, description, references, output…" value={search} onChange={event => setSearch(event.target.value)} />
        <select aria-label="Filter by execution status" value={executionFilter} onChange={event => setExecutionFilter(event.target.value)}>
          <option value="">All execution statuses</option>{EXECUTION_STATUSES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <select aria-label="Filter by review status" value={reviewFilter} onChange={event => setReviewFilter(event.target.value)}>
          <option value="">All review statuses</option>
          <option value="not_submitted">Not submitted</option><option value="submitted">Submitted</option>
          <option value="revision_requested">Revision requested</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select>
        <select aria-label="Filter by agent" value={agentFilter} onChange={event => setAgentFilter(event.target.value)}>
          <option value="">All agents</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select>
        <select aria-label="Filter by division" value={divisionFilter} onChange={event => setDivisionFilter(event.target.value)}>
          <option value="">All divisions</option>{divisions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select aria-label="Filter by project" value={projectFilter} onChange={event => setProjectFilter(event.target.value)}>
          <option value="">All projects</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select aria-label="Filter by priority" value={priorityFilter} onChange={event => setPriorityFilter(event.target.value)}>
          <option value="">All priorities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        <select aria-label="Sort delegated tasks" value={sortBy} onChange={event => setSortBy(event.target.value as DelegatedTaskSort)}>
          <option value="due_soonest">Due date (soonest)</option><option value="due_latest">Due date (latest)</option>
          <option value="priority">Priority</option><option value="newest">Recently created</option><option value="title">Title</option>
        </select>
      </div>
      <SubNav tabs={tabs} active={view} onChange={key => setView(key as View)} />

      {loading ? <Loading text="Loading delegated task records…" /> : view === 'review' ? (
        sortedTasks.filter(task => task.review_status === 'submitted').length ? (
          <div className="delegation-card-grid">
            {sortedTasks.filter(task => task.review_status === 'submitted').map(task => (
              <TaskCard key={task.id} task={task} agents={agents} assignments={taskAssignments(task.id)} projectName={projectName(task.project_id)} divisionName={divisionName(task.division_id)} onOpen={() => setSelected(task)} onEdit={() => openEditor(task)} />
            ))}
          </div>
        ) : <Empty text="No tasks are awaiting Director review." />
      ) : view === 'history' ? (
        <TaskTable tasks={sortedTasks.filter(task => task.execution_status === 'completed')} taskAssignments={taskAssignments} agentName={agentName} projectName={projectName} divisionName={divisionName} onOpen={setSelected} onEdit={openEditor} />
      ) : view === 'list' ? (
        <TaskTable tasks={sortedTasks} taskAssignments={taskAssignments} agentName={agentName} projectName={projectName} divisionName={divisionName} onOpen={setSelected} onEdit={openEditor} />
      ) : sortedTasks.length ? (
        <div className="delegation-board">
          {lanes.map(status => (
            <section className="delegation-lane" key={status}>
              <header><strong>{executionLabel(status)}</strong><span>{sortedTasks.filter(task => task.execution_status === status).length}</span></header>
              <div>
                {sortedTasks.filter(task => task.execution_status === status).map(task => (
                  <TaskCard key={task.id} task={task} agents={agents} assignments={taskAssignments(task.id)} projectName={projectName(task.project_id)} divisionName={divisionName(task.division_id)} onOpen={() => setSelected(task)} onEdit={() => openEditor(task)} compact />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : <Empty text="No delegated tasks yet. Create a task to begin the assignment and review workflow." />}

      {editorOpen ? (
        <TaskEditor
          form={form}
          setForm={setForm}
          editing={editing}
          agents={agents}
          projects={projects}
          divisions={divisions}
          tools={tools}
          assignments={assignmentDrafts}
          selectedTools={selectedTools}
          setAssignment={setAssignment}
          setResponsibility={(agentId, responsibility) => setAssignmentDrafts(current => current.map(item => item.agent_id === agentId ? { ...item, responsibility } : item))}
          toggleTool={(toolId, checked) => setSelectedTools(current => checked ? [...new Set([...current, toolId])] : current.filter(id => id !== toolId))}
          assignProjectTeam={assignProjectTeam}
          busy={busy}
          error={error}
          onClose={() => { setEditing(null); setEditorOpen(false); setError(''); }}
          onSubmit={saveTask}
        />
      ) : null}

      {selected && (
        <TaskDetails
          task={selected}
          projectName={projectName(selected.project_id)}
          divisionName={divisionName(selected.division_id)}
          assignments={taskAssignments(selected.id)}
          agents={agents}
          tools={tools}
          taskTools={taskTools.filter(item => Number(item.task_id) === selected.id)}
          submissions={submissions.filter(item => Number(item.task_id) === selected.id).slice().sort((a, b) => Number(a.revision_number) - Number(b.revision_number))}
          reviews={reviews.filter(item => Number(item.task_id) === selected.id)}
          activities={activities.filter(item => Number(item.task_id) === selected.id)}
          nextStatuses={nextStatuses[selected.execution_status] || []}
          busy={busy}
          onClose={() => setSelected(null)}
          onEdit={() => { setSelected(null); openEditor(selected ?? undefined); }}
          onTransition={status => void transition(selected, status)}
          onSubmit={assignment => { setSubmissionTarget({ task: selected, assignment }); setSubmissionOutput(''); setSubmissionNotes(''); }}
          onReview={() => { setReviewTarget(selected); setReviewDecision('approved'); setReviewFeedback(''); }}
        />
      )}

      {submissionTarget && (
        <div className="modal-backdrop" role="presentation">
          <form className="modal" onSubmit={submitTask}>
            <div className="modal-title"><h3>Submit work for Director review</h3><button type="button" className="icon-button" onClick={() => setSubmissionTarget(null)}>×</button></div>
            <div className="form-grid">
              <label className="span-2"><span>Actual output</span><textarea required value={submissionOutput} onChange={event => setSubmissionOutput(event.target.value)} placeholder="Enter the work produced; this is stored exactly as provided." /></label>
              <label className="span-2"><span>Submission notes</span><textarea value={submissionNotes} onChange={event => setSubmissionNotes(event.target.value)} /></label>
            </div>
            <div className="modal-actions"><button type="button" className="ghost" onClick={() => setSubmissionTarget(null)}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button></div>
          </form>
        </div>
      )}

      {reviewTarget && (
        <div className="modal-backdrop" role="presentation">
          <form className="modal" onSubmit={reviewTask}>
            <div className="modal-title"><h3>Director review · {reviewTarget.title}</h3><button type="button" className="icon-button" onClick={() => setReviewTarget(null)}>×</button></div>
            <div className="form-grid">
              <label className="span-2"><span>Decision</span><select value={reviewDecision} onChange={event => setReviewDecision(event.target.value)}>
                <option value="approved">Approve</option><option value="revision_requested">Request revision</option>
                <option value="rejected">Reject</option><option value="feedback">Add feedback (keep in review queue)</option>
              </select></label>
              <label className="span-2"><span>Feedback{reviewDecision !== 'approved' ? ' (required)' : ''}</span><textarea required={reviewDecision !== 'approved'} value={reviewFeedback} onChange={event => setReviewFeedback(event.target.value)} /></label>
            </div>
            <div className="modal-actions"><button type="button" className="ghost" onClick={() => setReviewTarget(null)}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Recording…' : 'Record decision'}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}

function TaskCard({
  task, agents, assignments, projectName, divisionName, onOpen, onEdit, compact = false,
}: {
  task: DelegatedTask;
  agents: Row[];
  assignments: Row[];
  projectName: string;
  divisionName: string;
  onOpen: () => void;
  onEdit: () => void;
  compact?: boolean;
}) {
  const currentAssignments = assignments.filter(item => ['assigned', 'working'].includes(item.status));
  const finalized = ['submitted', 'approved', 'rejected'].includes(task.review_status);
  return (
    <article className={`delegation-task-card${compact ? ' compact' : ''}`}>
      <div className="delegation-task-chips"><span className={`priority-chip ${task.priority}`}>{task.priority}</span><span className={`review-chip ${task.review_status}`}>{reviewLabel(task.review_status)}</span></div>
      <button className="delegation-task-title" onClick={onOpen}>{task.title}</button>
      {task.description && <p>{task.description}</p>}
      <div className="delegation-task-meta"><span>{projectName}</span><span>{divisionName}</span><span>Due {formatDate(task.due_at)}</span></div>
      <div className="delegation-assignee-list">
        {currentAssignments.length ? currentAssignments.map(item => (
          <span key={item.id}>{agents.find(agent => Number(agent.id) === Number(item.agent_id))?.name || `Agent ${item.agent_id}`}</span>
        )) : <small>No active contributors</small>}
      </div>
      <div className="delegation-card-actions"><button className="ghost" onClick={onOpen}>Timeline</button><button className="ghost" onClick={onEdit} disabled={finalized}>Edit / reassign</button></div>
    </article>
  );
}

function TaskTable({
  tasks, taskAssignments, agentName, projectName, divisionName, onOpen, onEdit,
}: {
  tasks: DelegatedTask[];
  taskAssignments: (taskId: number) => Row[];
  agentName: (agentId: number) => string;
  projectName: (projectId: number | null) => string;
  divisionName: (divisionId: number | null) => string;
  onOpen: (task: DelegatedTask) => void;
  onEdit: (task: DelegatedTask) => void;
}) {
  if (!tasks.length) return <Empty text="No tasks match this view." />;
  return (
    <div className="table-wrap delegation-table-wrap"><table>
      <thead><tr><th>Task</th><th>Execution</th><th>Review</th><th>Contributors</th><th>Project / division</th><th>Priority</th><th>Due</th><th>Actions</th></tr></thead>
      <tbody>{tasks.map(task => {
        const members = taskAssignments(task.id).filter(item => item.status !== 'cancelled').map(item => agentName(Number(item.agent_id)));
        return <tr key={task.id}>
          <td><strong>{task.title}</strong></td><td>{executionLabel(task.execution_status)}</td><td>{reviewLabel(task.review_status)}</td>
          <td>{members.length ? members.join(', ') : '—'}</td><td>{projectName(task.project_id)} · {divisionName(task.division_id)}</td>
          <td>{task.priority}</td><td>{formatDate(task.due_at)}</td>
          <td className="row-actions"><button className="ghost" onClick={() => onOpen(task)}>Timeline</button><button className="ghost" onClick={() => onEdit(task)} disabled={['submitted', 'approved', 'rejected'].includes(task.review_status)}>Edit</button></td>
        </tr>;
      })}</tbody>
    </table></div>
  );
}

function TaskEditor({
  form, setForm, editing, agents, projects, divisions, tools, assignments, selectedTools,
  setAssignment, setResponsibility, toggleTool, assignProjectTeam, busy, error, onClose, onSubmit,
}: {
  form: typeof initialForm;
  setForm: (value: typeof initialForm) => void;
  editing: DelegatedTask | null;
  agents: Row[];
  projects: Row[];
  divisions: Row[];
  tools: Row[];
  assignments: AssignmentDraft[];
  selectedTools: number[];
  setAssignment: (agentId: number, checked: boolean) => void;
  setResponsibility: (agentId: number, responsibility: string) => void;
  toggleTool: (toolId: number, checked: boolean) => void;
  assignProjectTeam: () => void;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const assignedIds = new Set(assignments.map(item => item.agent_id));
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <form className="modal delegation-editor" onSubmit={onSubmit}>
        <div className="modal-title"><h3>{editing ? 'Edit delegated task' : 'Create delegated task'}</h3><button type="button" className="icon-button" onClick={onClose}>×</button></div>
        {error && <ErrorBanner message={error} />}
        <div className="form-grid delegation-editor-grid">
          <label className="span-2"><span>Title</span><input required value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} /></label>
          <label className="span-2"><span>Description</span><textarea value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>
          <label><span>Project</span><select value={form.project_id} onChange={event => setForm({ ...form, project_id: event.target.value })}><option value="">No project</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label><span>Division</span><select value={form.division_id} onChange={event => setForm({ ...form, division_id: event.target.value })}><option value="">Use project division / none</option>{divisions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label><span>Priority</span><select value={form.priority} onChange={event => setForm({ ...form, priority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
          <label><span>Modality</span><select value={form.modality} onChange={event => setForm({ ...form, modality: event.target.value })}><option value="text">Text</option><option value="image">Image</option><option value="audio">Audio</option><option value="video">Video</option><option value="multimodal">Multimodal</option></select></label>
          <label><span>Due date</span><input type="datetime-local" value={form.due_at} onChange={event => setForm({ ...form, due_at: event.target.value })} /></label>
          <label><span>Estimated minutes</span><input type="number" min="0" value={form.estimated_minutes} onChange={event => setForm({ ...form, estimated_minutes: event.target.value })} /></label>
          <label><span>Execution status</span><select value={form.execution_status} onChange={event => setForm({ ...form, execution_status: event.target.value })} disabled={editing?.review_status === 'submitted'}>
            {EXECUTION_STATUSES.filter(item => item.value !== 'completed').map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select></label>
          <label><span>Started at</span><input type="datetime-local" value={form.started_at} onChange={event => setForm({ ...form, started_at: event.target.value })} /></label>
          <label className="span-2"><span>Input / reference material</span><textarea value={form.input_reference} onChange={event => setForm({ ...form, input_reference: event.target.value })} placeholder="Links or user-provided context; no external agent is invoked." /></label>
          <label className="span-2"><span>Expected output</span><textarea value={form.expected_output} onChange={event => setForm({ ...form, expected_output: event.target.value })} /></label>
          <label className="span-2"><span>Task notes</span><textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} /></label>
          <div className="delegation-field span-2"><div className="delegation-field-heading"><strong>Assigned agents and individual responsibilities</strong><button type="button" className="ghost" onClick={assignProjectTeam}>Assign project team</button></div>
            {agents.length ? agents.map(agent => {
              const draft = assignments.find(item => item.agent_id === Number(agent.id));
              return <div className="delegation-agent-row" key={agent.id}>
                <label><input type="checkbox" checked={assignedIds.has(Number(agent.id))} onChange={event => setAssignment(Number(agent.id), event.target.checked)} /><span>{agent.name}</span></label>
                {draft && <input aria-label={`${agent.name} responsibility`} required value={draft.responsibility} placeholder="Define their responsibility" onChange={event => setResponsibility(Number(agent.id), event.target.value)} />}
              </div>;
            }) : <p className="delegation-muted">No agents are registered. Create real user-specified profiles in AI Command Centre first.</p>}
          </div>
          <div className="delegation-field span-2"><strong>Related AI tools</strong>
            {tools.length ? <div className="delegation-tool-grid">{tools.map(tool => <label key={tool.id}><input type="checkbox" checked={selectedTools.includes(Number(tool.id))} onChange={event => toggleTool(Number(tool.id), event.target.checked)} />{tool.name} · {tool.provider}</label>)}</div> : <p className="delegation-muted">No AI tools registered.</p>}
          </div>
        </div>
        {editing?.review_status === 'submitted' && <p className="delegation-review-callout">This task is locked while the Director review is pending. Record a decision before editing or reassigning.</p>}
        {editing && ['approved', 'rejected'].includes(editing.review_status) && <p className="delegation-review-callout">This task has a final Director decision and is read-only.</p>}
        <div className="modal-actions"><button type="button" className="ghost" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || editing?.review_status === 'submitted' || Boolean(editing && ['approved', 'rejected'].includes(editing.review_status))}>{busy ? 'Saving…' : 'Save task'}</button></div>
      </form>
    </div>
  );
}

function TaskDetails({
  task, assignments, agents, tools, taskTools, submissions, reviews, activities, nextStatuses, busy,
  projectName, divisionName, onClose, onEdit, onTransition, onSubmit, onReview,
}: {
  task: DelegatedTask;
  projectName: string;
  divisionName: string;
  assignments: Row[];
  agents: Row[];
  tools: Row[];
  taskTools: Row[];
  submissions: Row[];
  reviews: Row[];
  activities: Row[];
  nextStatuses: ExecutionStatus[];
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onTransition: (status: ExecutionStatus) => void;
  onSubmit: (assignment: Row) => void;
  onReview: () => void;
}) {
  const active = assignments.filter(item => ['assigned', 'working'].includes(item.status));
  const history = activities.slice().sort((a, b) =>
    String(a.created_at).localeCompare(String(b.created_at)) || Number(a.id) - Number(b.id)
  );
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <section className="modal delegation-details">
        <div className="modal-title"><h3>{task.title}</h3><button className="icon-button" onClick={onClose}>×</button></div>
        <div className="delegation-detail-content">
          <div className="delegation-detail-status"><span>Execution: <strong>{executionLabel(task.execution_status)}</strong></span><span>Director review: <strong>{reviewLabel(task.review_status)}</strong></span></div>
          {task.review_status === 'submitted' && <div className="delegation-review-callout">Submitted work is awaiting the Director; agent completion is not approval.</div>}
          <section><h4>Task brief</h4><p>{task.description || 'No description supplied.'}</p><dl>
            <dt>Project</dt><dd>{projectName}</dd><dt>Division</dt><dd>{divisionName}</dd>
            <dt>Priority / due</dt><dd>{task.priority} · {formatDate(task.due_at)}</dd><dt>Modality</dt><dd>{task.modality}</dd>
            <dt>Started / completed</dt><dd>{formatDate(task.started_at)} · {formatDate(task.completed_at)}</dd>
            <dt>Expected output</dt><dd>{task.expected_output || '—'}</dd><dt>Input / references</dt><dd>{task.input_reference || '—'}</dd>
            <dt>Notes</dt><dd>{task.notes || '—'}</dd>
            <dt>Related tools</dt><dd>{taskTools.map(link => tools.find(tool => Number(tool.id) === Number(link.tool_id))?.name || `Tool ${link.tool_id}`).join(', ') || '—'}</dd>
          </dl></section>
          <section><h4>Assignments and responsibilities</h4>{assignments.length ? assignments.map(item => <div className="delegation-history-row" key={item.id}>
            <strong>{agents.find(agent => Number(agent.id) === Number(item.agent_id))?.name || `Agent ${item.agent_id}`}</strong>
            <span>{item.responsibility || 'Responsibility not recorded'}</span><small>{item.status} · assigned {formatDate(item.assigned_at)}</small>
            {active.some(current => current.id === item.id) && <button className="ghost" onClick={() => onSubmit(item)} disabled={task.review_status === 'submitted'}>Submit work</button>}
          </div>) : <p>No agent assignments.</p>}</section>
          <section><h4>Actual output and revision history</h4>{submissions.length ? submissions.map(item => <article className="delegation-submission" key={item.id}>
            <header><strong>Revision {item.revision_number}</strong><time>{formatDate(item.submitted_at)}</time><span>Submitted by {agents.find(agent => Number(agent.id) === Number(assignments.find(row => Number(row.id) === Number(item.assignment_id))?.agent_id))?.name || 'Agent'}</span></header>
            <p>{item.actual_output}</p>{item.notes && <small>{item.notes}</small>}
          </article>) : <p>No work has been submitted.</p>}
          {task.actual_output && <div className="delegation-latest-output"><strong>Latest output</strong><p>{task.actual_output}</p></div>}
          </section>
          <section><h4>Director review history</h4>{reviews.length ? reviews.slice().sort((a, b) =>
            String(a.reviewed_at).localeCompare(String(b.reviewed_at)) || Number(a.id) - Number(b.id)
          ).map(item => <div className="delegation-history-row" key={item.id}>
            <strong>{reviewLabel(item.decision)}</strong><span>{item.feedback || 'No feedback'}</span><small>{item.reviewed_by} · {formatDate(item.reviewed_at)}</small>
          </div>) : <p>No review decisions yet.</p>}</section>
          <section><h4>Task timeline</h4>{history.length ? history.map(item => <div className="delegation-timeline-item" key={item.id}>
            <time>{formatDate(item.created_at)}</time><strong>{String(item.event_type).replaceAll('_', ' ')}</strong><span>{item.description}</span>
          </div>) : <p>No task activity recorded.</p>}</section>
        </div>
        <div className="modal-actions delegation-detail-actions">
          {task.review_status === 'submitted' && <button className="primary" onClick={onReview}>Review submission</button>}
          {!['submitted', 'approved', 'rejected'].includes(task.review_status) && <button className="ghost" onClick={onEdit}>Reassign / edit task</button>}
          {!['submitted', 'approved', 'rejected'].includes(task.review_status) && nextStatuses.map(status => <button key={status} className="ghost" disabled={busy} onClick={() => onTransition(status)}>Move to {executionLabel(status)}</button>)}
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
      </section>
    </div>
  );
}
