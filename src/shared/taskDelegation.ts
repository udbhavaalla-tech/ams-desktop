export type ExecutionStatus =
  | 'inbox'
  | 'planned'
  | 'assigned'
  | 'in_progress'
  | 'waiting'
  | 'completed'
  | 'blocked'
  | 'cancelled';

export type ReviewStatus =
  | 'not_submitted'
  | 'submitted'
  | 'revision_requested'
  | 'approved'
  | 'rejected';

export interface DelegatedTask {
  id: number;
  title: string;
  description: string | null;
  subject_id: number | null;
  priority: string;
  estimated_minutes: number | null;
  due_at: string | null;
  project_id: number | null;
  division_id: number | null;
  modality: string;
  execution_status: ExecutionStatus;
  review_status: ReviewStatus;
  input_reference: string | null;
  expected_output: string | null;
  notes: string | null;
  actual_output: string | null;
  started_at: string | null;
  completed_at: string | null;
  submitted_at: string | null;
}

export interface DelegatedTaskFilters {
  search: string;
  executionStatus: string;
  reviewStatus: string;
  agentId: string;
  divisionId: string;
  projectId: string;
  priority: string;
}

export type DelegatedTaskSort = 'due_soonest' | 'due_latest' | 'priority' | 'newest' | 'title';

export function sortDelegatedTasks(tasks: DelegatedTask[], sortBy: DelegatedTaskSort): DelegatedTask[] {
  const priorityRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  return tasks.slice().sort((left, right) => {
    if (sortBy === 'due_soonest' || sortBy === 'due_latest') {
      if (!left.due_at || !right.due_at) return left.due_at ? -1 : right.due_at ? 1 : left.id - right.id;
      const direction = sortBy === 'due_soonest' ? 1 : -1;
      return direction * (Date.parse(left.due_at) - Date.parse(right.due_at)) || left.id - right.id;
    }
    if (sortBy === 'priority') {
      return (priorityRank[right.priority] || 0) - (priorityRank[left.priority] || 0) || left.id - right.id;
    }
    if (sortBy === 'title') return left.title.localeCompare(right.title) || left.id - right.id;
    return right.id - left.id;
  });
}

export const EXECUTION_STATUSES: Array<{ value: ExecutionStatus; label: string }> = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'planned', label: 'Planned' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'completed', label: 'Completed' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'cancelled', label: 'Cancelled' },
];

export const REVIEW_STATUSES: Array<{ value: ReviewStatus; label: string }> = [
  { value: 'not_submitted', label: 'Not submitted' },
  { value: 'submitted', label: 'Submitted for review' },
  { value: 'revision_requested', label: 'Revision requested' },
  { value: 'approved', label: 'Director approved' },
  { value: 'rejected', label: 'Rejected' },
];

export function filterDelegatedTasks(
  tasks: DelegatedTask[],
  assignments: Array<{ task_id: number; agent_id: number; status: string }>,
  filters: DelegatedTaskFilters,
): DelegatedTask[] {
  const search = filters.search.trim().toLocaleLowerCase();
  return tasks.filter(task => {
    if (filters.executionStatus && task.execution_status !== filters.executionStatus) return false;
    if (filters.reviewStatus && task.review_status !== filters.reviewStatus) return false;
    if (filters.divisionId && String(task.division_id ?? '') !== filters.divisionId) return false;
    if (filters.projectId && String(task.project_id ?? '') !== filters.projectId) return false;
    if (filters.priority && task.priority !== filters.priority) return false;
    if (filters.agentId && !assignments.some(item =>
      item.task_id === task.id && item.agent_id === Number(filters.agentId) && item.status !== 'cancelled'
    )) return false;
    if (!search) return true;
    return [task.title, task.description, task.input_reference, task.expected_output, task.actual_output]
      .filter(Boolean)
      .some(value => String(value).toLocaleLowerCase().includes(search));
  });
}
