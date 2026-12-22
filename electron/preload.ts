import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('ams', {
  getStatus: () => ipcRenderer.invoke('app:status'),
  planner: {
    preview: (start: string, end: string) => ipcRenderer.invoke('planner:preview', start, end),
    save: (start: string, end: string, plans: import('../src/shared/studyPlanner').PlannedStudy[]) => ipcRenderer.invoke('planner:save', start, end, plans),
    mark: (id: number, status: string) => ipcRenderer.invoke('planner:mark', id, status),
  },
  db: {
    list: (entity: string, orderBy?: string) => ipcRenderer.invoke('db:list', entity, orderBy),
    get: (entity: string, id: number) => ipcRenderer.invoke('db:get', entity, id),
    create: (entity: string, input: Record<string, unknown>) => ipcRenderer.invoke('db:create', entity, input),
    update: (entity: string, id: number, input: Record<string, unknown>) => ipcRenderer.invoke('db:update', entity, id, input),
    delete: (entity: string, id: number) => ipcRenderer.invoke('db:delete', entity, id),
    saveAgent: (id: number | undefined, input: Record<string, unknown>, toolIds: number[], projectIds: number[]) =>
      ipcRenderer.invoke('db:save-agent', id, input, toolIds, projectIds),
    archiveAgent: (id: number) => ipcRenderer.invoke('db:archive-agent', id),
    restoreAgent: (id: number) => ipcRenderer.invoke('db:restore-agent', id),
    saveDelegatedTask: (id: number | undefined, input: Record<string, unknown>, assignments: Array<{ agent_id: number; responsibility: string }>, toolIds: number[]) =>
      ipcRenderer.invoke('task:save', id, input, assignments, toolIds),
    transitionTask: (id: number, status: string) => ipcRenderer.invoke('task:transition', id, status),
    submitTask: (taskId: number, assignmentId: number, output: string, notes?: string) =>
      ipcRenderer.invoke('task:submit', taskId, assignmentId, output, notes),
    reviewTask: (taskId: number, decision: string, feedback: string, reviewer?: string) =>
      ipcRenderer.invoke('task:review', taskId, decision, feedback, reviewer),
  },
  backup: () => ipcRenderer.invoke('backup:create'),
  restore: () => ipcRenderer.invoke('backup:restore'),
  notify: (title: string, body: string) => ipcRenderer.invoke('notify', title, body),
});
