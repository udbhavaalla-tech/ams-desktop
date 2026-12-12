export type AgentStatus = 'Available' | 'Working' | 'Waiting' | 'Offline' | 'Disabled';

export interface AgentRecord {
  id: number;
  name: string;
  avatar: string | null;
  model_name: string | null;
  primary_division_id: number;
  role: string;
  responsibility: string;
  description: string | null;
  specializations: string | null;
  capabilities: string | null;
  modalities: string | null;
  current_status: AgentStatus;
  instructions: string | null;
  notes: string | null;
  archived_at: string | null;
  created_at: string;
  last_active_at: string | null;
}

export interface AgentToolRecord {
  id: number;
  name: string;
  provider: string;
  model: string | null;
  category: string;
  access_type: string;
  modalities: string | null;
  capabilities: string | null;
  website: string | null;
  notes: string | null;
  availability_status: string;
}

export interface AgentToolLink {
  id: number;
  agent_id: number;
  tool_id: number;
}

export interface AgentProjectRecord {
  id: number;
  name: string;
  division_id: number;
  description: string | null;
  status: string;
}

export interface AgentProjectLink {
  id: number;
  agent_id: number;
  project_id: number;
}

export interface AgentTaskRecord {
  id: number;
  agent_id: number;
  task_id: number;
  status: 'assigned' | 'working' | 'completed' | 'cancelled';
  assigned_at: string;
  completed_at: string | null;
  notes: string | null;
}

export interface AgentDivisionRecord {
  id: number;
  name: string;
  color: string;
  description: string | null;
  active: number;
}

export interface AgentActivityRecord {
  id: number;
  agent_id: number;
  activity_type: string;
  description: string;
  task_id: number | null;
  project_id: number | null;
  created_at: string;
}

export interface AgentWorkSessionRecord {
  id: number;
  agent_id: number;
  task_id: number | null;
  started_at: string;
  ended_at: string | null;
  status: string;
  summary: string | null;
}

export interface AgentFilters {
  search: string;
  divisionId: string;
  platform: string;
  capability: string;
  availability: string;
  showArchived: boolean;
}

export function parseAgentList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String).map(item => item.trim()).filter(Boolean);
  } catch {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  return value.split(',').map(item => item.trim()).filter(Boolean);
}

export function filterAgents(
  agents: AgentRecord[],
  tools: AgentToolRecord[],
  toolLinks: AgentToolLink[],
  filters: AgentFilters,
  projects: AgentProjectRecord[] = [],
  projectLinks: AgentProjectLink[] = [],
): AgentRecord[] {
  const search = filters.search.trim().toLocaleLowerCase();
  const selectedCapability = filters.capability.trim().toLocaleLowerCase();
  const toolById = new Map(tools.map(tool => [tool.id, tool]));
  const linksByAgent = new Map<number, AgentToolRecord[]>();
  const projectDivisionsByAgent = new Map<number, Set<number>>();
  for (const link of toolLinks) {
    const tool = toolById.get(link.tool_id);
    if (!tool) continue;
    const linked = linksByAgent.get(link.agent_id) || [];
    linked.push(tool);
    linksByAgent.set(link.agent_id, linked);
  }
  const projectById = new Map(projects.map(project => [project.id, project]));
  for (const link of projectLinks) {
    const project = projectById.get(link.project_id);
    if (!project) continue;
    const memberships = projectDivisionsByAgent.get(link.agent_id) || new Set<number>();
    memberships.add(project.division_id);
    projectDivisionsByAgent.set(link.agent_id, memberships);
  }

  return agents.filter(agent => {
    if (Boolean(agent.archived_at) !== filters.showArchived) return false;
    if (filters.divisionId && String(agent.primary_division_id) !== filters.divisionId &&
      !projectDivisionsByAgent.get(agent.id)?.has(Number(filters.divisionId))) return false;
    if (filters.availability && agent.current_status !== filters.availability) return false;

    const agentTools = linksByAgent.get(agent.id) || [];
    if (filters.platform && !agentTools.some(tool =>
      tool.provider === filters.platform || tool.name === filters.platform
    )) return false;

    if (selectedCapability) {
      const capabilities = [
        ...parseAgentList(agent.capabilities),
        ...parseAgentList(agent.specializations),
        ...agentTools.flatMap(tool => parseAgentList(tool.capabilities)),
      ].map(value => value.toLocaleLowerCase());
      if (!capabilities.includes(selectedCapability)) return false;
    }

    if (!search) return true;
    const searchable = [
      agent.name,
      agent.role,
      agent.responsibility,
      agent.description,
      ...parseAgentList(agent.specializations),
      ...parseAgentList(agent.capabilities),
      ...agentTools.flatMap(tool => [tool.name, tool.provider, tool.model]),
    ].filter(Boolean).join(' ').toLocaleLowerCase();
    return searchable.includes(search);
  });
}

export function agentDirectoryMetrics(
  agents: AgentRecord[],
  tools: AgentToolRecord[],
  assignments: AgentTaskRecord[],
) {
  const activeAgents = agents.filter(agent => !agent.archived_at);
  return {
    registeredAgents: activeAgents.length,
    availableAgents: activeAgents.filter(agent => agent.current_status === 'Available').length,
    workingAgents: activeAgents.filter(agent => agent.current_status === 'Working').length,
    activeAssignments: assignments.filter(item => item.status === 'assigned' || item.status === 'working').length,
    completedAssignments: assignments.filter(item => item.status === 'completed').length,
    registeredTools: tools.length,
  };
}
