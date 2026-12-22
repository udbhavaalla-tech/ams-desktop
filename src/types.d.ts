interface AmsDb {
  list(entity: string, orderBy?: string): Promise<any[]>;
  get(entity: string, id: number): Promise<any>;
  create(entity: string, input: Record<string, unknown>): Promise<any>;
  update(entity: string, id: number, input: Record<string, unknown>): Promise<any>;
  delete(entity: string, id: number): Promise<void>;
  saveAgent(id: number | undefined, input: Record<string, unknown>, toolIds: number[], projectIds: number[]): Promise<any>;
  archiveAgent(id: number): Promise<any>;
  restoreAgent(id: number): Promise<any>;
  saveDelegatedTask(
    id: number | undefined,
    input: Record<string, unknown>,
    assignments: Array<{ agent_id: number; responsibility: string }>,
    toolIds: number[],
  ): Promise<any>;
  transitionTask(id: number, status: string): Promise<void>;
  submitTask(taskId: number, assignmentId: number, output: string, notes?: string): Promise<any>;
  reviewTask(taskId: number, decision: string, feedback: string, reviewer?: string): Promise<any>;
}

interface AmsApi {
  planner: {
    preview(start: string, end: string): Promise<import('./shared/studyPlanner').PlannedStudy[]>;
    save(start: string, end: string, plans: import('./shared/studyPlanner').PlannedStudy[]): Promise<void>;
    mark(id: number, status: string): Promise<void>;
  };
  getStatus(): Promise<{ ready: boolean; error: string }>;
  db: AmsDb;
  backup(): Promise<string | null>;
  restore(): Promise<string | null>;
  notify(title: string, body: string): Promise<boolean>;
}

interface Window {
  ams: AmsApi;
}
