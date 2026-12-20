import { useMemo, useState, type FormEvent } from 'react';
import { Crud, type Field } from '../components/Crud';
import { Empty, ErrorBanner, Loading, PageHeading, Stat, SubNav } from '../components/ui';
import { useRows } from '../hooks/useRows';
import {
  agentDirectoryMetrics,
  filterAgents,
  parseAgentList,
  type AgentStatus,
  type AgentActivityRecord,
  type AgentDivisionRecord,
  type AgentFilters,
  type AgentProjectLink,
  type AgentProjectRecord,
  type AgentRecord,
  type AgentTaskRecord,
  type AgentToolLink,
  type AgentToolRecord,
  type AgentWorkSessionRecord,
} from '../shared/agents';

type TaskRecord = { id: number; title: string; status: string; due_at?: string | null };
type Tab = 'command' | 'agents' | 'tools' | 'divisions' | 'projects';
type ProfileSection = 'overview' | 'identity' | 'tools' | 'projects' | 'assigned' | 'completed' | 'activity' | 'sessions';

const agentStatuses: AgentStatus[] = ['Available', 'Working', 'Waiting', 'Offline', 'Disabled'];

function displayDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || 'AI';
}

function listText(value: unknown): string {
  return parseAgentList(value).join(', ');
}

function splitList(value: string): string[] {
  return [...new Set(value.split(',').map(item => item.trim()).filter(Boolean))];
}

function AgentEditor({
  agent,
  divisions,
  tools,
  projects,
  selectedToolIds,
  selectedProjectIds,
  onClose,
  onSave,
}: {
  agent: AgentRecord | null;
  divisions: AgentDivisionRecord[];
  tools: AgentToolRecord[];
  projects: AgentProjectRecord[];
  selectedToolIds: number[];
  selectedProjectIds: number[];
  onClose: () => void;
  onSave: (input: Record<string, unknown>, toolIds: number[], projectIds: number[]) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [toolIds, setToolIds] = useState<number[]>(selectedToolIds);
  const [projectIds, setProjectIds] = useState<number[]>(selectedProjectIds);
  const [values, setValues] = useState({
    name: agent?.name || '',
    avatar: agent?.avatar || '',
    model_name: agent?.model_name || '',
    primary_division_id: String(agent?.primary_division_id || divisions[0]?.id || ''),
    role: agent?.role || '',
    responsibility: agent?.responsibility || '',
    description: agent?.description || '',
    specializations: listText(agent?.specializations),
    capabilities: listText(agent?.capabilities),
    modalities: listText(agent?.modalities),
    current_status: agent?.current_status || 'Available',
    instructions: agent?.instructions || '',
    notes: agent?.notes || '',
  });

  function toggleSelection(id: number, current: number[], setCurrent: (next: number[]) => void) {
    setCurrent(current.includes(id) ? current.filter(value => value !== id) : [...current, id]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        ...values,
        primary_division_id: Number(values.primary_division_id),
        specializations: JSON.stringify(splitList(values.specializations)),
        capabilities: JSON.stringify(splitList(values.capabilities)),
        modalities: JSON.stringify(splitList(values.modalities)),
      }, toolIds, projectIds);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save agent');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <form className="modal agent-editor" role="dialog" aria-modal="true" aria-labelledby="agent-editor-title" onSubmit={event => void submit(event)}>
        <div className="modal-title">
          <h3 id="agent-editor-title">{agent ? 'Edit agent' : 'Register agent'}</h3>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="agent-editor-body">
          <ErrorBanner message={error} />
          <div className="form-grid">
            <label><span>Name</span><input name="name" required value={values.name} onChange={event => setValues({ ...values, name: event.target.value })} /></label>
            <label><span>Avatar or icon</span><input name="avatar" placeholder="Emoji or short initials" value={values.avatar} onChange={event => setValues({ ...values, avatar: event.target.value })} /></label>
            <label><span>Model name (optional)</span><input name="model_name" value={values.model_name} onChange={event => setValues({ ...values, model_name: event.target.value })} /></label>
            <label><span>Primary division</span><select name="primary_division_id" required value={values.primary_division_id} onChange={event => setValues({ ...values, primary_division_id: event.target.value })}>
              <option value="">Select division...</option>{divisions.filter(item => item.active || item.id === agent?.primary_division_id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label><span>Role</span><input name="role" required value={values.role} onChange={event => setValues({ ...values, role: event.target.value })} /></label>
            <label><span>Current status</span><select name="current_status" value={values.current_status} onChange={event => setValues({ ...values, current_status: event.target.value as AgentStatus })}>
              {agentStatuses.map(status => <option key={status}>{status}</option>)}
            </select></label>
            <label className="span-2"><span>Primary responsibility</span><input name="responsibility" required value={values.responsibility} onChange={event => setValues({ ...values, responsibility: event.target.value })} /></label>
            <label className="span-2"><span>Description / personality</span><textarea name="description" value={values.description} onChange={event => setValues({ ...values, description: event.target.value })} /></label>
            <label><span>Specialisations (comma-separated)</span><input name="specializations" value={values.specializations} onChange={event => setValues({ ...values, specializations: event.target.value })} /></label>
            <label><span>Capabilities (comma-separated)</span><input name="capabilities" value={values.capabilities} onChange={event => setValues({ ...values, capabilities: event.target.value })} /></label>
            <label><span>Supported modalities (comma-separated)</span><input name="modalities" value={values.modalities} onChange={event => setValues({ ...values, modalities: event.target.value })} /></label>
            <label className="span-2"><span>Operating instructions</span><textarea name="instructions" value={values.instructions} onChange={event => setValues({ ...values, instructions: event.target.value })} /></label>
            <label className="span-2"><span>Notes</span><textarea name="notes" value={values.notes} onChange={event => setValues({ ...values, notes: event.target.value })} /></label>
          </div>
          <section className="agent-choice-group">
            <h4>AI tools</h4>
            {tools.length ? <div className="agent-choice-grid">{tools.map(tool => (
              <label key={tool.id}><input type="checkbox" checked={toolIds.includes(tool.id)} onChange={() => toggleSelection(tool.id, toolIds, setToolIds)} />
                <span>{tool.name} <small>{tool.provider}</small></span></label>
            ))}</div> : <p className="muted">Register tools first to associate them with agents.</p>}
          </section>
          <section className="agent-choice-group">
            <h4>Project memberships</h4>
            {projects.length ? <div className="agent-choice-grid">{projects.map(project => (
              <label key={project.id}><input type="checkbox" checked={projectIds.includes(project.id)} onChange={() => toggleSelection(project.id, projectIds, setProjectIds)} />
                <span>{project.name}<small>{divisions.find(item => item.id === project.division_id)?.name || 'Division unavailable'}</small></span></label>
            ))}</div> : <p className="muted">Create projects to assign cross-division memberships.</p>}
          </section>
        </div>
        <div className="modal-actions"><button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={saving}>{saving ? 'Saving...' : 'Save agent'}</button></div>
      </form>
    </div>
  );
}

function AgentProfile({
  agent,
  division,
  tools,
  projects,
  divisions,
  projectLinks,
  assignments,
  tasks,
  activities,
  sessions,
  onClose,
  onChanged,
}: {
  agent: AgentRecord;
  division?: AgentDivisionRecord;
  tools: AgentToolRecord[];
  projects: AgentProjectRecord[];
  divisions: AgentDivisionRecord[];
  projectLinks: AgentProjectLink[];
  assignments: AgentTaskRecord[];
  tasks: TaskRecord[];
  activities: AgentActivityRecord[];
  sessions: AgentWorkSessionRecord[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [section, setSection] = useState<ProfileSection>('overview');
  const [selectedTask, setSelectedTask] = useState('');
  const [sessionTaskId, setSessionTaskId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const linkedTools = tools;
  const linkedProjects = projectLinks.filter(link => link.agent_id === agent.id)
    .map(link => projects.find(project => project.id === link.project_id))
    .filter((project): project is AgentProjectRecord => Boolean(project));
  const agentAssignments = assignments.filter(item => item.agent_id === agent.id);
  const openAssignments = agentAssignments.filter(item => item.status === 'assigned' || item.status === 'working');
  const completedAssignments = agentAssignments.filter(item => item.status === 'completed');
  const agentActivities = activities.filter(item => item.agent_id === agent.id);
  const agentSessions = sessions.filter(item => item.agent_id === agent.id);
  const runningSession = agentSessions.find(item => item.status === 'running');
  const assignedTaskIds = new Set(openAssignments.map(item => item.task_id));
  const availableTasks = tasks.filter(task => task.status !== 'completed' && !assignedTaskIds.has(task.id));
  const canStartWork = !agent.archived_at && agent.current_status !== 'Disabled';
  const projectDivision = (project: AgentProjectRecord) => divisions.find(item => item.id === project.division_id)?.name;

  async function assignTask() {
    if (!selectedTask || busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.create('agent_tasks', {
        agent_id: agent.id,
        task_id: Number(selectedTask),
        status: 'assigned',
      });
      setSelectedTask('');
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not assign task');
    } finally {
      setBusy(false);
    }
  }

  async function updateAssignment(assignment: AgentTaskRecord, status: 'working' | 'completed' | 'cancelled') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.ams.db.update('agent_tasks', assignment.id, {
        status,
        ...(status === 'completed' ? { completed_at: new Date().toISOString() } : {}),
      });
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update task assignment');
    } finally {
      setBusy(false);
    }
  }

  async function toggleWorkSession() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (runningSession) {
        await window.ams.db.update('work_sessions', runningSession.id, {
          status: 'completed',
          ended_at: new Date().toISOString(),
        });
      } else {
        await window.ams.db.create('work_sessions', {
          agent_id: agent.id,
          task_id: sessionTaskId ? Number(sessionTaskId) : null,
          started_at: new Date().toISOString(),
          status: 'running',
        });
        setSessionTaskId('');
      }
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update work session');
    } finally {
      setBusy(false);
    }
  }

  const sections: Array<{ key: ProfileSection; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'identity', label: 'Identity' },
    { key: 'tools', label: 'Tools & capabilities' },
    { key: 'projects', label: 'Projects' },
    { key: 'assigned', label: 'Assigned tasks' },
    { key: 'completed', label: 'Completed tasks' },
    { key: 'activity', label: 'Activity' },
    { key: 'sessions', label: 'Work sessions' },
  ];

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <section className="modal agent-profile" role="dialog" aria-modal="true" aria-labelledby="agent-profile-title">
        <div className="agent-profile-header">
          <div className="agent-avatar large" style={{ borderColor: division?.color }}>{agent.avatar || initials(agent.name)}</div>
          <div className="agent-profile-heading">
            <span className={`agent-status status-${agent.current_status.toLowerCase()}`}>{agent.current_status}</span>
            <h2 id="agent-profile-title">{agent.name}</h2>
            <p>{agent.role} · {division?.name || 'Division unavailable'}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close profile" onClick={onClose}>×</button>
        </div>
        <SubNav tabs={sections} active={section} onChange={key => setSection(key as ProfileSection)} />
        <div className="agent-profile-body">
          <ErrorBanner message={error} />
          {section === 'overview' && <div className="agent-profile-grid">
            <article className="panel settings-panel"><h3>Primary responsibility</h3><p>{agent.responsibility}</p></article>
            <article className="panel settings-panel"><h3>Profile</h3><p>{agent.description || 'No profile description recorded.'}</p>
              <dl className="agent-metadata"><dt>Created</dt><dd>{displayDate(agent.created_at)}</dd><dt>Last active</dt><dd>{displayDate(agent.last_active_at)}</dd>
                <dt>Active assignments</dt><dd>{openAssignments.length}</dd><dt>Completed assignments</dt><dd>{completedAssignments.length}</dd></dl>
            </article>
          </div>}
          {section === 'identity' && <article className="panel settings-panel">
            <h3>Identity and responsibilities</h3><p><strong>Model:</strong> {agent.model_name || 'Not specified'}</p><p><strong>Role:</strong> {agent.role}</p><p><strong>Responsibility:</strong> {agent.responsibility}</p>
            <p><strong>Description:</strong> {agent.description || 'Not provided'}</p><p><strong>Operating instructions:</strong> {agent.instructions || 'Not provided'}</p>
            <p><strong>Notes:</strong> {agent.notes || 'No notes'}</p>
          </article>}
          {section === 'tools' && <article className="panel settings-panel"><h3>Tools and capabilities</h3>
            {linkedTools.length ? <div className="agent-profile-items">{linkedTools.map(tool => <div key={tool.id}>
              <strong>{tool.name}</strong><span>{tool.provider}{tool.model ? ` · ${tool.model}` : ''}</span>
              <small>{tool.category} · {tool.availability_status}</small>
              <small>Capabilities: {listText(tool.capabilities) || '—'} · Modalities: {listText(tool.modalities) || '—'}</small>
            </div>)}</div> : <Empty text="No AI tools are associated with this agent." compact />}
            <p><strong>Specialisations:</strong> {listText(agent.specializations) || '—'}</p>
            <p><strong>Capabilities:</strong> {listText(agent.capabilities) || '—'}</p>
            <p><strong>Modalities:</strong> {listText(agent.modalities) || '—'}</p>
          </article>}
          {section === 'projects' && <article className="panel settings-panel"><h3>Project memberships</h3>
            {linkedProjects.length ? <div className="agent-profile-items">{linkedProjects.map(project => <div key={project.id}>
              <strong>{project.name}</strong><span>{project.status}</span><small>{project.description || 'No description'}</small>
              <small>{projectDivision(project) || 'Division unavailable'}</small>
            </div>)}</div> : <Empty text="This agent has no project memberships." compact />}
          </article>}
          {section === 'assigned' && <article className="panel settings-panel"><div className="panel-heading"><h3>Assigned tasks</h3></div>
            <div className="agent-assignment-add"><select aria-label="Select task to assign" disabled={!canStartWork} value={selectedTask} onChange={event => setSelectedTask(event.target.value)}>
              <option value="">Select an open task...</option>{availableTasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select><button className="primary" type="button" disabled={!canStartWork || !selectedTask || busy} onClick={() => void assignTask()}>Assign task</button></div>
            {!canStartWork && <p className="muted">This agent is archived or disabled; new assignments are unavailable.</p>}
            {openAssignments.length ? <div className="agent-profile-items">{openAssignments.map(assignment => {
              const task = tasks.find(item => item.id === assignment.task_id);
              return <div key={assignment.id}><strong>{task?.title || 'Task unavailable'}</strong><span>{assignment.status}</span>
                <small>Assigned {displayDate(assignment.assigned_at)}</small>
                <div className="row-actions">{assignment.status === 'assigned' && <button className="ghost" disabled={busy} onClick={() => void updateAssignment(assignment, 'working')}>Mark working</button>}
                  <button className="primary" disabled={busy} onClick={() => void updateAssignment(assignment, 'completed')}>Complete</button></div>
              </div>;
            })}</div> : <Empty text="No active task assignments." compact />}
          </article>}
          {section === 'completed' && <article className="panel settings-panel"><h3>Completed tasks</h3>
            {completedAssignments.length ? <div className="agent-profile-items">{completedAssignments.map(assignment => (
              <div key={assignment.id}><strong>{tasks.find(item => item.id === assignment.task_id)?.title || 'Task unavailable'}</strong>
                <span>Completed {displayDate(assignment.completed_at)}</span><small>{assignment.notes || 'No completion notes.'}</small></div>
            ))}</div> : <Empty text="No completed task assignments yet." compact />}
          </article>}
          {section === 'activity' && <article className="panel settings-panel"><h3>Activity history</h3>
            {agentActivities.length ? <div className="agent-timeline">{agentActivities.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).map(item => (
              <div key={item.id}><time>{displayDate(item.created_at)}</time><strong>{item.activity_type.replaceAll('_', ' ')}</strong><p>{item.description}</p></div>
            ))}</div> : <Empty text="No agent activity has been recorded." compact />}
          </article>}
          {section === 'sessions' && <article className="panel settings-panel"><div className="panel-heading"><h3>Work sessions</h3>
            <div className="row-actions">{!runningSession && <select aria-label="Associate work session with a task" value={sessionTaskId} onChange={event => setSessionTaskId(event.target.value)} disabled={!canStartWork}>
              <option value="">No task association</option>{tasks.filter(task => task.status !== 'completed').map(task => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>}
            <button type="button" className={runningSession ? 'danger' : 'primary'} disabled={busy || (!canStartWork && !runningSession)} onClick={() => void toggleWorkSession()}>
              {busy ? 'Saving...' : runningSession ? 'End work session' : 'Start work session'}
            </button></div></div>
            {agentSessions.length ? <div className="agent-profile-items">{agentSessions.slice().sort((a, b) => b.started_at.localeCompare(a.started_at)).map(session => (
              <div key={session.id}><strong>{session.status === 'running' ? 'In progress' : session.status}</strong><span>{displayDate(session.started_at)}</span>
                <small>Task: {tasks.find(task => task.id === session.task_id)?.title || 'Not associated'}</small>
                <small>{session.ended_at ? `Ended ${displayDate(session.ended_at)}` : 'No end time recorded'}</small>
                {session.summary && <small>{session.summary}</small>}</div>
            ))}</div> : <Empty text="No work sessions recorded." compact />}
          </article>}
        </div>
      </section>
    </div>
  );
}

export default function AIAgentsCorner() {
  const agentsQuery = useRows<AgentRecord>('ai_agents', 'name COLLATE NOCASE ASC');
  const divisionsQuery = useRows<AgentDivisionRecord>('ai_divisions', 'name COLLATE NOCASE ASC');
  const toolsQuery = useRows<AgentToolRecord>('ai_tools', 'name COLLATE NOCASE ASC');
  const projectsQuery = useRows<AgentProjectRecord>('ai_projects', 'name COLLATE NOCASE ASC');
  const toolLinksQuery = useRows<AgentToolLink>('ai_agent_tools');
  const projectLinksQuery = useRows<AgentProjectLink>('ai_agent_projects');
  const assignmentsQuery = useRows<AgentTaskRecord>('agent_tasks', 'assigned_at DESC');
  const tasksQuery = useRows<TaskRecord>('tasks', 'due_at ASC');
  const activityQuery = useRows<AgentActivityRecord>('agent_activity', 'created_at DESC');
  const sessionsQuery = useRows<AgentWorkSessionRecord>('work_sessions', 'started_at DESC');
  const [tab, setTab] = useState<Tab>('command');
  const [view, setView] = useState<'cards' | 'list'>('cards');
  const [editing, setEditing] = useState<AgentRecord | null | undefined>(undefined);
  const [profile, setProfile] = useState<AgentRecord | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState<AgentFilters>({
    search: '',
    divisionId: '',
    platform: '',
    capability: '',
    availability: '',
    showArchived: false,
  });

  const allErrors = [
    agentsQuery.error, divisionsQuery.error, toolsQuery.error, projectsQuery.error,
    toolLinksQuery.error, projectLinksQuery.error, assignmentsQuery.error, tasksQuery.error,
    activityQuery.error, sessionsQuery.error,
  ].filter(Boolean);
  const isLoading = [
    agentsQuery.loading, divisionsQuery.loading, toolsQuery.loading, projectsQuery.loading,
    toolLinksQuery.loading, projectLinksQuery.loading, assignmentsQuery.loading, tasksQuery.loading,
    activityQuery.loading, sessionsQuery.loading,
  ].some(Boolean);
  const filteredAgents = useMemo(() => filterAgents(
    agentsQuery.rows, toolsQuery.rows, toolLinksQuery.rows, filters, projectsQuery.rows, projectLinksQuery.rows,
  ), [
    agentsQuery.rows, toolsQuery.rows, toolLinksQuery.rows, filters, projectsQuery.rows, projectLinksQuery.rows,
  ]);
  const metrics = useMemo(() => agentDirectoryMetrics(agentsQuery.rows, toolsQuery.rows, assignmentsQuery.rows), [
    agentsQuery.rows, toolsQuery.rows, assignmentsQuery.rows,
  ]);
  const capabilities = useMemo(() => [...new Set(agentsQuery.rows.flatMap(agent => [
    ...parseAgentList(agent.capabilities), ...parseAgentList(agent.specializations),
  ]).concat(toolsQuery.rows.flatMap(tool => parseAgentList(tool.capabilities))))].sort(), [
    agentsQuery.rows, toolsQuery.rows,
  ]);
  const platforms = useMemo(() => [...new Set(toolsQuery.rows.flatMap(tool => [tool.provider, tool.name]).filter(Boolean))].sort(), [toolsQuery.rows]);

  async function reload() {
    await Promise.all([
      agentsQuery.reload(), divisionsQuery.reload(), toolsQuery.reload(), projectsQuery.reload(),
      toolLinksQuery.reload(), projectLinksQuery.reload(), assignmentsQuery.reload(), tasksQuery.reload(),
      activityQuery.reload(), sessionsQuery.reload(),
    ]);
  }

  async function saveAgent(input: Record<string, unknown>, toolIds: number[], projectIds: number[]) {
    setError('');
    await window.ams.db.saveAgent(editing && editing !== null ? editing.id : undefined, input, toolIds, projectIds);
    setEditing(undefined);
    await reload();
  }

  async function archiveAgent(agent: AgentRecord) {
    if (!window.confirm(`Archive ${agent.name}? Its task and activity history will be retained.`)) return;
    setError('');
    try {
      await window.ams.db.archiveAgent(agent.id);
      if (profile?.id === agent.id) setProfile(null);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not archive agent');
    }
  }

  async function restoreAgent(agent: AgentRecord) {
    setError('');
    try {
      await window.ams.db.restoreAgent(agent.id);
      await reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not restore agent');
    }
  }

  const divisions = divisionsQuery.rows.filter(item => item.active);
  const projectFields: Field[] = [
    { name: 'name', label: 'Project name', required: true },
    { name: 'division_id', label: 'Division', type: 'select', required: true, options: divisionsQuery.rows.map(item => ({ value: item.id, label: item.name })) },
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'status', label: 'Status', type: 'select', defaultValue: 'active', options: ['active', 'paused', 'completed', 'archived'].map(value => ({ value, label: value })) },
  ];
  const toolFields: Field[] = [
    { name: 'name', label: 'Tool name', required: true },
    { name: 'provider', label: 'Provider', required: true },
    { name: 'model', label: 'Model (optional)' },
    { name: 'category', label: 'Category', required: true, defaultValue: 'General' },
    { name: 'access_type', label: 'Access type', required: true, defaultValue: 'Web' },
    { name: 'modalities', label: 'Supported modalities (comma-separated)' },
    { name: 'capabilities', label: 'Capabilities (comma-separated)' },
    { name: 'website', label: 'Website' },
    { name: 'availability_status', label: 'Availability', type: 'select', defaultValue: 'Available', options: ['Available', 'Limited', 'Unavailable', 'Disabled'].map(value => ({ value, label: value })) },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ];
  const divisionFields: Field[] = [
    { name: 'name', label: 'Division name', required: true },
    { name: 'color', label: 'Colour', type: 'text', defaultValue: '#8b5cf6' },
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'active', label: 'Active', type: 'checkbox', defaultValue: true },
  ];

  const tabs = [
    { key: 'command', label: 'Command Centre' },
    { key: 'agents', label: 'Agents', count: metrics.registeredAgents },
    { key: 'tools', label: 'AI Tools', count: toolsQuery.rows.length },
    { key: 'divisions', label: 'Divisions', count: divisionsQuery.rows.length },
    { key: 'projects', label: 'Projects', count: projectsQuery.rows.length },
  ];

  return (
    <div className="page-screen page-ai ai-command-centre">
      <PageHeading title="AI Agent Command Centre" subtitle="Manage agent identities, tools, assignments and activity stored in this AMS database.">
        {tab === 'agents' && <button className="primary" onClick={() => setEditing(null)}>+ Register agent</button>}
      </PageHeading>
      <SubNav tabs={tabs} active={tab} onChange={key => setTab(key as Tab)} />
      <ErrorBanner message={error || allErrors[0]} />
      {isLoading ? <Loading text="Loading agent workspace..." /> : <>
        {tab === 'command' && <CommandCentre
          metrics={metrics}
          agents={agentsQuery.rows}
          divisions={divisionsQuery.rows}
          activity={activityQuery.rows}
          assignments={assignmentsQuery.rows}
          tasks={tasksQuery.rows}
          onOpenAgent={setProfile}
          onNavigate={setTab}
        />}
        {tab === 'agents' && <section>
          <div className="agent-filterbar">
            <input aria-label="Search agents" placeholder="Search agents..." value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} />
            <select aria-label="Filter by division" value={filters.divisionId} onChange={event => setFilters({ ...filters, divisionId: event.target.value })}>
              <option value="">All divisions</option>{divisionsQuery.rows.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select aria-label="Filter by platform" value={filters.platform} onChange={event => setFilters({ ...filters, platform: event.target.value })}>
              <option value="">All platforms</option>{platforms.map(platform => <option key={platform}>{platform}</option>)}
            </select>
            <select aria-label="Filter by capability" value={filters.capability} onChange={event => setFilters({ ...filters, capability: event.target.value })}>
              <option value="">All capabilities</option>{capabilities.map(capability => <option key={capability}>{capability}</option>)}
            </select>
            <select aria-label="Filter by availability" value={filters.availability} onChange={event => setFilters({ ...filters, availability: event.target.value })}>
              <option value="">All availability</option>{agentStatuses.map(status => <option key={status}>{status}</option>)}
            </select>
            <label className="agent-archived-filter"><input type="checkbox" checked={filters.showArchived} onChange={event => setFilters({ ...filters, showArchived: event.target.checked })} /> Archived</label>
            <div className="agent-view-toggle"><button className={view === 'cards' ? 'active' : ''} onClick={() => setView('cards')}>Cards</button><button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>List</button></div>
          </div>
          {!filteredAgents.length && <Empty text={filters.showArchived ? 'No archived agents match these filters.' : 'No agents registered yet. Add an agent profile when you are ready; nothing is pre-populated.'} />}
          {filteredAgents.length > 0 && view === 'cards' && (
            <div className="agent-card-grid">{filteredAgents.map(agent => <AgentCard
              key={agent.id} agent={agent}
              division={divisionsQuery.rows.find(item => item.id === agent.primary_division_id)}
              toolCount={toolLinksQuery.rows.filter(link => link.agent_id === agent.id).length}
              projectCount={projectLinksQuery.rows.filter(link => link.agent_id === agent.id).length}
              onView={() => setProfile(agent)}
              onEdit={() => setEditing(agent)}
              onArchive={() => void archiveAgent(agent)}
              onRestore={() => void restoreAgent(agent)}
            />)}</div>
          )}
          {filteredAgents.length > 0 && view === 'list' && <div className="table-wrap"><table className="agent-list-table"><thead><tr><th>Agent</th><th>Division</th><th>Role</th><th>Platforms</th><th>Status</th><th>Last active</th><th>Actions</th></tr></thead>
            <tbody>{filteredAgents.map(agent => <tr key={agent.id}><td><button className="agent-name-button" onClick={() => setProfile(agent)}>{agent.avatar || initials(agent.name)} {agent.name}</button></td>
              <td>{divisionsQuery.rows.find(item => item.id === agent.primary_division_id)?.name || '—'}</td><td>{agent.role}</td>
              <td>{toolLinksQuery.rows.filter(link => link.agent_id === agent.id).map(link => toolsQuery.rows.find(tool => tool.id === link.tool_id)?.provider).filter(Boolean).join(', ') || '—'}</td>
              <td><span className={`agent-status status-${agent.current_status.toLowerCase()}`}>{agent.current_status}</span></td><td>{displayDate(agent.last_active_at)}</td>
              <td className="row-actions"><button className="ghost" onClick={() => setProfile(agent)}>Profile</button><button className="ghost" onClick={() => setEditing(agent)}>Edit</button>
                {agent.archived_at ? <button className="primary" onClick={() => void restoreAgent(agent)}>Restore</button> : <button className="danger" onClick={() => void archiveAgent(agent)}>Archive</button>}</td>
            </tr>)}</tbody></table></div>}
        </section>}
        {tab === 'tools' && <Crud title="AI Tools" entity="ai_tools" fields={toolFields} orderBy="name COLLATE NOCASE ASC" renderExtra={tool => {
          const names = toolLinksQuery.rows.filter(link => link.tool_id === tool.id)
            .map(link => agentsQuery.rows.find(agent => agent.id === link.agent_id)?.name)
            .filter(Boolean);
          return <span>{names.length ? names.join(', ') : 'No associated agents'}</span>;
        }} />}
        {tab === 'divisions' && <section className="division-manager"><Crud title="Divisions" entity="ai_divisions" fields={divisionFields} orderBy="name COLLATE NOCASE ASC" renderExtra={division => {
          const memberIds = new Set(agentsQuery.rows.filter(agent => agent.primary_division_id === division.id && !agent.archived_at).map(agent => agent.id));
          for (const project of projectsQuery.rows.filter(item => item.division_id === division.id)) {
            for (const link of projectLinksQuery.rows.filter(item => item.project_id === project.id)) {
              const agent = agentsQuery.rows.find(item => item.id === link.agent_id);
              if (agent && !agent.archived_at) memberIds.add(agent.id);
            }
          }
          const projectCount = projectsQuery.rows.filter(project => project.division_id === division.id).length;
          const activeTasks = assignmentsQuery.rows.filter(item =>
            memberIds.has(item.agent_id) && (item.status === 'assigned' || item.status === 'working')
          ).length;
          const activityCount = activityQuery.rows.filter(item => memberIds.has(item.agent_id)).length;
          return <span>{memberIds.size} members · {activeTasks} active tasks · {projectCount} projects · {activityCount} activity records</span>;
        }} /><DivisionActivityList
          divisions={divisionsQuery.rows}
          agents={agentsQuery.rows}
          projects={projectsQuery.rows}
          projectLinks={projectLinksQuery.rows}
          activities={activityQuery.rows}
        /></section>}
        {tab === 'projects' && <Crud title="Projects" entity="ai_projects" fields={projectFields} orderBy="name COLLATE NOCASE ASC" renderExtra={project => {
          const memberCount = projectLinksQuery.rows.filter(link => link.project_id === project.id).length;
          return <span>{memberCount} agent memberships</span>;
        }} />}
      </>}
      {editing !== undefined && <AgentEditor
        key={editing?.id || 'new-agent'}
        agent={editing}
        divisions={divisionsQuery.rows}
        tools={toolsQuery.rows}
        projects={projectsQuery.rows}
        selectedToolIds={editing ? toolLinksQuery.rows.filter(link => link.agent_id === editing.id).map(link => link.tool_id) : []}
        selectedProjectIds={editing ? projectLinksQuery.rows.filter(link => link.agent_id === editing.id).map(link => link.project_id) : []}
        onClose={() => setEditing(undefined)}
        onSave={saveAgent}
      />}
      {profile && <AgentProfile
        agent={profile}
        division={divisionsQuery.rows.find(item => item.id === profile.primary_division_id)}
        tools={toolsQuery.rows.filter(tool => toolLinksQuery.rows.some(link => link.agent_id === profile.id && link.tool_id === tool.id))}
        projects={projectsQuery.rows}
        divisions={divisionsQuery.rows}
        projectLinks={projectLinksQuery.rows}
        assignments={assignmentsQuery.rows}
        tasks={tasksQuery.rows}
        activities={activityQuery.rows}
        sessions={sessionsQuery.rows}
        onClose={() => setProfile(null)}
        onChanged={reload}
      />}
    </div>
  );
}

function AgentCard({
  agent,
  division,
  toolCount,
  projectCount,
  onView,
  onEdit,
  onArchive,
  onRestore,
}: {
  agent: AgentRecord;
  division?: AgentDivisionRecord;
  toolCount: number;
  projectCount: number;
  onView: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  return <article className="agent-card" style={{ borderTopColor: division?.color || '#64748b' }}>
    <div className="agent-card-heading"><div className="agent-avatar" style={{ borderColor: division?.color }}>{agent.avatar || initials(agent.name)}</div>
      <div className="agent-card-title"><button className="agent-name-button" onClick={onView}>{agent.name}</button>
        <span>{agent.role}</span></div><span className={`agent-status status-${agent.current_status.toLowerCase()}`}>{agent.current_status}</span></div>
    <div className="agent-card-division" style={{ color: division?.color || '#9aa5bd' }}>{division?.name || 'Division unavailable'}</div>
    <p>{agent.responsibility}</p>
    <div className="agent-card-tags">{parseAgentList(agent.capabilities).slice(0, 4).map(capability => <span key={capability}>{capability}</span>)}</div>
    <div className="agent-card-meta"><span>{toolCount} tool{toolCount === 1 ? '' : 's'}</span><span>{projectCount} project{projectCount === 1 ? '' : 's'}</span><span>Active {displayDate(agent.last_active_at)}</span></div>
    <div className="agent-card-actions"><button className="ghost" onClick={onView}>Profile</button><button className="ghost" onClick={onEdit}>Edit</button>
      {agent.archived_at ? <button className="primary" onClick={onRestore}>Restore</button> : <button className="danger" onClick={onArchive}>Archive</button>}</div>
  </article>;
}

function CommandCentre({
  metrics,
  agents,
  divisions,
  activity,
  assignments,
  tasks,
  onOpenAgent,
  onNavigate,
}: {
  metrics: ReturnType<typeof agentDirectoryMetrics>;
  agents: AgentRecord[];
  divisions: AgentDivisionRecord[];
  activity: AgentActivityRecord[];
  assignments: AgentTaskRecord[];
  tasks: TaskRecord[];
  onOpenAgent: (agent: AgentRecord) => void;
  onNavigate: (tab: Tab) => void;
}) {
  const distribution = divisions.map(division => ({
    division,
    count: agents.filter(agent => !agent.archived_at && agent.primary_division_id === division.id).length,
  }));
  const recentActivity = activity.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8);
  const recentCompleted = assignments.filter(item => item.status === 'completed')
    .slice().sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || '')).slice(0, 6);

  return <section className="agent-dashboard">
    <div className="stats-grid">
      <Stat label="Registered agents" value={metrics.registeredAgents} />
      <Stat label="Available" value={metrics.availableAgents} accent="success" />
      <Stat label="Working" value={metrics.workingAgents} accent="info" />
      <Stat label="Active assignments" value={metrics.activeAssignments} accent="warning" />
      <Stat label="Completed assignments" value={metrics.completedAssignments} />
      <Stat label="Registered tools" value={metrics.registeredTools} />
    </div>
    <div className="agent-dashboard-grid">
      <article className="panel agent-dashboard-panel"><div className="panel-heading"><h3>Division distribution</h3><button className="ghost" onClick={() => onNavigate('divisions')}>Manage</button></div>
        {distribution.length ? <div className="division-distribution">{distribution.map(({ division, count }) => <div key={division.id}>
          <span className="division-swatch" style={{ background: division.color }} /><strong>{division.name}</strong><span>{count} agent{count === 1 ? '' : 's'}</span>
        </div>)}</div> : <Empty text="No divisions are configured." compact />}
      </article>
      <article className="panel agent-dashboard-panel"><div className="panel-heading"><h3>Recent agent activity</h3><button className="ghost" onClick={() => onNavigate('agents')}>Browse agents</button></div>
        {recentActivity.length ? <div className="agent-activity-list">{recentActivity.map(item => {
          const agent = agents.find(row => row.id === item.agent_id);
          return <button key={item.id} onClick={() => agent && onOpenAgent(agent)}>
            <span className="activity-avatar">{agent ? initials(agent.name) : '?'}</span><span><strong>{agent?.name || 'Agent unavailable'}</strong><small>{item.description}</small></span><time>{displayDate(item.created_at)}</time>
          </button>;
        })}</div> : <Empty text="Agent activity will appear here after agents are managed." compact />}
      </article>
      <article className="panel agent-dashboard-panel span-2"><div className="panel-heading"><h3>Recently completed work</h3><span>{recentCompleted.length} records</span></div>
        {recentCompleted.length ? <div className="agent-completed-list">{recentCompleted.map(item => <div key={item.id}>
          <span className="completed-check">✓</span><strong>{tasks.find(task => task.id === item.task_id)?.title || 'Task unavailable'}</strong>
          <span>{agents.find(agent => agent.id === item.agent_id)?.name || 'Agent unavailable'}</span><time>{displayDate(item.completed_at)}</time>
        </div>)}</div> : <Empty text="No completed agent assignments have been recorded." compact />}
      </article>
    </div>
  </section>;
}

function DivisionActivityList({
  divisions,
  agents,
  projects,
  projectLinks,
  activities,
}: {
  divisions: AgentDivisionRecord[];
  agents: AgentRecord[];
  projects: AgentProjectRecord[];
  projectLinks: AgentProjectLink[];
  activities: AgentActivityRecord[];
}) {
  return <article className="panel settings-panel division-activity-panel">
    <h3>Recent activity by division</h3>
    {divisions.length ? <div className="division-activity-list">{divisions.map(division => {
      const memberIds = new Set(agents.filter(agent => agent.primary_division_id === division.id).map(agent => agent.id));
      const divisionProjectIds = new Set(projects.filter(project => project.division_id === division.id).map(project => project.id));
      for (const link of projectLinks) if (divisionProjectIds.has(link.project_id)) memberIds.add(link.agent_id);
      const items = activities.filter(item => memberIds.has(item.agent_id))
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4);
      return <details key={division.id}>
        <summary><span className="division-swatch" style={{ background: division.color }} /><strong>{division.name}</strong><span>{items.length} recent event{items.length === 1 ? '' : 's'}</span></summary>
        {items.length ? items.map(item => <div className="division-activity-entry" key={item.id}>
          <strong>{agents.find(agent => agent.id === item.agent_id)?.name || 'Agent unavailable'}</strong>
          <span>{item.description}</span><time>{displayDate(item.created_at)}</time>
        </div>) : <p className="muted">No activity recorded for this division.</p>}
      </details>;
    })}</div> : <Empty text="No divisions are configured." compact />}
  </article>;
}
