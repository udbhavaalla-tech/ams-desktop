import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AmsDatabase } from '../electron/database';
import {
  agentDirectoryMetrics,
  filterAgents,
  type AgentRecord,
  type AgentToolRecord,
} from '../src/shared/agents';

const electronState = vi.hoisted(() => ({ userDataPath: '' }));

vi.mock('electron', () => ({
  app: {
    getPath: () => electronState.userDataPath,
    isPackaged: false,
  },
}));

describe('agent command centre', () => {
  let database: AmsDatabase;
  let userDataPath = '';
  let initialized = false;

  beforeEach(async () => {
    userDataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-agent-registry-'));
    electronState.userDataPath = userDataPath;
    const { AmsDatabase: Database } = await import('../electron/database');
    database = new Database();
    await database.initialize();
    initialized = true;
  });

  afterEach(() => {
    if (initialized) database.close();
    initialized = false;
    if (userDataPath) fs.rmSync(userDataPath, { recursive: true, force: true });
  });

  it('creates only the requested default divisions and leaves agent/tool/project registries empty', async () => {
    const divisions = await database.list('ai_divisions', 'name ASC') as Array<{ name: string }>;
    expect(divisions.map(item => item.name)).toEqual([
      'GREEN — One For Grind, Organisation and Growth',
      'PURPLE — Personal Development and Academics',
      'YELLOW — Creative Projects and Content',
    ]);
    expect(await database.list('ai_agents')).toHaveLength(0);
    expect(await database.list('ai_tools')).toHaveLength(0);
    expect(await database.list('ai_projects')).toHaveLength(0);
  });

  it('persists many-to-many tool and cross-division project links with transactional agent CRUD', async () => {
    const divisions = await database.list('ai_divisions') as Array<Record<string, unknown>>;
    const purple = divisions.find(item => String(item.name).startsWith('PURPLE'))!;
    const yellow = divisions.find(item => String(item.name).startsWith('YELLOW'))!;
    const tool = await database.create('ai_tools', {
      name: 'Research Tool', provider: 'Example Provider', category: 'Research', access_type: 'Web',
      modalities: '["text"]', capabilities: '["summarization"]',
    }) as Record<string, unknown>;
    const secondTool = await database.create('ai_tools', {
      name: 'Writing Tool', provider: 'Another Provider', category: 'Writing', access_type: 'Desktop',
    }) as Record<string, unknown>;
    const project = await database.create('ai_projects', {
      name: 'User Project', division_id: yellow.id, status: 'active',
    }) as Record<string, unknown>;
    const input = {
      name: 'User-defined agent',
      primary_division_id: purple.id,
      role: 'Researcher',
      responsibility: 'Investigate supplied sources',
      capabilities: '["research"]',
      current_status: 'Available',
    };

    expect(() => database.saveAgent(undefined, input, [Number(tool.id)], [999])).toThrow();
    expect((await database.list('ai_agents')).filter((row: any) => row.name === input.name)).toHaveLength(0);

    const agent = await database.saveAgent(undefined, input, [Number(tool.id), Number(secondTool.id)], [Number(project.id)]) as Record<string, unknown>;
    const otherAgent = await database.saveAgent(undefined, {
      ...input,
      name: 'Second user-defined agent',
      primary_division_id: yellow.id,
    }, [Number(tool.id)], []) as Record<string, unknown>;

    expect(await database.list('ai_agent_tools')).toHaveLength(3);
    expect(await database.list('ai_agent_projects')).toHaveLength(1);
    expect((await database.list('ai_agent_tools')).filter((link: any) => link.tool_id === tool.id)).toHaveLength(2);
    expect((await database.get('ai_agents', Number(agent.id)) as Record<string, unknown>).primary_division_id).toBe(purple.id);

    await database.saveAgent(Number(agent.id), { ...input, role: 'Senior researcher' }, [Number(tool.id)], [Number(project.id)]);
    expect((await database.get('ai_agents', Number(agent.id)) as Record<string, unknown>).role).toBe('Senior researcher');
    expect((await database.list('ai_agent_tools')).filter((link: any) => link.agent_id === agent.id)).toHaveLength(1);
    expect((await database.get('ai_agents', Number(otherAgent.id)) as Record<string, unknown>).name).toBe('Second user-defined agent');
  });

  it('creates, edits and deletes unreferenced divisions, tools and projects', async () => {
    const division = await database.create('ai_divisions', {
      name: 'Temporary division', color: '#123456', description: 'Initial description',
    }) as Record<string, unknown>;
    await database.update('ai_divisions', Number(division.id), { description: 'Edited description' });
    expect((await database.get('ai_divisions', Number(division.id)) as Record<string, unknown>).description).toBe('Edited description');
    database.delete('ai_divisions', Number(division.id));
    expect(await database.get('ai_divisions', Number(division.id))).toBeUndefined();

    const tool = await database.create('ai_tools', {
      name: 'Temporary tool', provider: 'Provider', category: 'General', access_type: 'Web',
      modalities: 'text, image', capabilities: 'search, summarize',
    }) as Record<string, unknown>;
    await database.update('ai_tools', Number(tool.id), { notes: 'Edited note', modalities: '' });
    expect((await database.get('ai_tools', Number(tool.id)) as Record<string, unknown>).modalities).toBe('');
    expect((await database.get('ai_tools', Number(tool.id)) as Record<string, unknown>).notes).toBe('Edited note');
    database.delete('ai_tools', Number(tool.id));

    const defaultDivision = (await database.list('ai_divisions'))[0] as Record<string, unknown>;
    const project = await database.create('ai_projects', {
      name: 'Temporary project', division_id: defaultDivision.id,
    }) as Record<string, unknown>;
    await database.update('ai_projects', Number(project.id), { status: 'paused', description: 'Edited project' });
    expect(await database.get('ai_projects', Number(project.id))).toMatchObject({ status: 'paused', description: 'Edited project' });
    database.delete('ai_projects', Number(project.id));
  });

  it('tracks assignment and work activity, retains it when archived, and restores prior status', async () => {
    const division = (await database.list('ai_divisions'))[0] as Record<string, unknown>;
    const agent = await database.saveAgent(undefined, {
      name: 'Tracked agent',
      primary_division_id: division.id,
      role: 'Coordinator',
      responsibility: 'Manage assigned work',
      current_status: 'Working',
    }, [], []) as Record<string, unknown>;
    const task = await database.create('tasks', { title: 'Recorded task' }) as Record<string, unknown>;

    const assignment = await database.create('agent_tasks', {
      agent_id: agent.id, task_id: task.id, status: 'assigned',
    }) as Record<string, unknown>;
    expect(await database.list('task_agents')).toHaveLength(1);
    expect((await database.list('agent_activity')).some((event: any) => event.activity_type === 'task_assigned')).toBe(true);

    await database.update('agent_tasks', Number(assignment.id), {
      status: 'completed', completed_at: '2026-11-30T12:00:00.000Z',
    });
    await database.create('work_sessions', {
      agent_id: agent.id, started_at: '2026-11-30T12:00:00.000Z', status: 'running',
    });
    expect((await database.list('agent_activity')).some((event: any) => event.activity_type === 'task_completed')).toBe(true);
    expect(() => database.create('work_sessions', {
      agent_id: agent.id, started_at: '2026-11-30T12:01:00.000Z', status: 'running',
    })).toThrow();

    await database.archiveAgent(Number(agent.id));
    expect((await database.get('ai_agents', Number(agent.id)) as Record<string, unknown>).current_status).toBe('Disabled');
    expect(await database.list('agent_tasks')).toHaveLength(1);
    expect(await database.list('task_agents')).toHaveLength(1);
    expect((await database.list('agent_activity')).some((event: any) => event.activity_type === 'agent_archived')).toBe(true);
    expect(() => database.delete('ai_agents', Number(agent.id))).toThrow();

    await database.restoreAgent(Number(agent.id));
    const restored = await database.get('ai_agents', Number(agent.id)) as Record<string, unknown>;
    expect(restored.current_status).toBe('Working');
    expect(restored.archived_at).toBeNull();
  });

  it('persists registry CRUD and relationships through application database reload', async () => {
    const division = (await database.list('ai_divisions'))[0] as Record<string, unknown>;
    const tool = await database.create('ai_tools', {
      name: 'Persistent tool', provider: 'Provider', category: 'General', access_type: 'Web',
    }) as Record<string, unknown>;
    const unlinkedTool = await database.create('ai_tools', {
      name: 'Unlinked tool', provider: 'Provider', category: 'General', access_type: 'Web',
    }) as Record<string, unknown>;
    const project = await database.create('ai_projects', {
      name: 'Persistent project', division_id: division.id,
    }) as Record<string, unknown>;
    const agent = await database.saveAgent(undefined, {
      name: 'Persistent agent', primary_division_id: division.id,
      role: 'Planner', responsibility: 'Keep user-supplied plans organised',
    }, [Number(tool.id)], [Number(project.id)]) as Record<string, unknown>;
    const id = Number(agent.id);
    database.close();
    initialized = false;

    const { AmsDatabase: Database } = await import('../electron/database');
    database = new Database();
    await database.initialize();
    initialized = true;
    expect(await database.get('ai_agents', id)).toMatchObject({ name: 'Persistent agent' });
    expect((await database.list('ai_agent_tools')).some((link: any) => link.agent_id === id)).toBe(true);
    expect((await database.list('ai_agent_projects')).some((link: any) => link.agent_id === id)).toBe(true);
    database.delete('ai_tools', Number(unlinkedTool.id));
  });

  it('filters agents by search, division, platform, capability and availability', () => {
    const agents = [
      {
        id: 1, name: 'Research One', avatar: null, model_name: null, primary_division_id: 1,
        role: 'Researcher', responsibility: 'Find sources', description: null, specializations: '["science"]',
        capabilities: '["summarization"]', modalities: '["text"]', current_status: 'Available',
        instructions: null, notes: null, archived_at: null, created_at: '', last_active_at: null,
      },
      {
        id: 2, name: 'Offline Writer', avatar: null, model_name: null, primary_division_id: 2,
        role: 'Writer', responsibility: 'Draft content', description: null, specializations: '[]',
        capabilities: '["writing"]', modalities: '["text"]', current_status: 'Offline',
        instructions: null, notes: null, archived_at: null, created_at: '', last_active_at: null,
      },
    ] as AgentRecord[];
    const tools = [{
      id: 1, name: 'Tool A', provider: 'Provider A', model: null, category: 'General',
      access_type: 'Web', modalities: '["text"]', capabilities: '["summarization"]',
      website: null, notes: null, availability_status: 'Available',
    }] as AgentToolRecord[];
    const links = [{ id: 1, agent_id: 1, tool_id: 1 }];
    const projects = [{ id: 1, name: 'Cross-division project', division_id: 2, description: null, status: 'active' }];
    const projectLinks = [{ id: 1, agent_id: 1, project_id: 1 }];
    const baseFilters = { search: '', divisionId: '', platform: '', capability: '', availability: '', showArchived: false };

    expect(filterAgents(agents, tools, links, { ...baseFilters, divisionId: '2' }).map(agent => agent.id)).toEqual([2]);
    expect(filterAgents(agents, tools, links, { ...baseFilters, divisionId: '2' }, projects, projectLinks).map(agent => agent.id)).toEqual([1, 2]);
    expect(filterAgents(agents, tools, links, { ...baseFilters, platform: 'Provider A' }).map(agent => agent.id)).toEqual([1]);
    expect(filterAgents(agents, tools, links, { ...baseFilters, capability: 'summarization' }).map(agent => agent.id)).toEqual([1]);
    expect(filterAgents(agents, tools, links, { ...baseFilters, availability: 'Offline' }).map(agent => agent.id)).toEqual([2]);
    expect(filterAgents(agents, tools, links, { ...baseFilters, search: 'offline' }).map(agent => agent.id)).toEqual([2]);
    expect(agentDirectoryMetrics(agents, tools, [
      { id: 1, agent_id: 1, task_id: 1, status: 'assigned', assigned_at: '', completed_at: null, notes: null },
      { id: 2, agent_id: 2, task_id: 2, status: 'completed', assigned_at: '', completed_at: '', notes: null },
    ])).toMatchObject({
      registeredAgents: 2,
      availableAgents: 1,
      workingAgents: 0,
      activeAssignments: 1,
      completedAssignments: 1,
      registeredTools: 1,
    });
  });
});
