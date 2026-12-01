interface AmsDb {
  list(entity: string, orderBy?: string): Promise<any[]>;
  get(entity: string, id: number): Promise<any>;
  create(entity: string, input: Record<string, unknown>): Promise<any>;
  update(entity: string, id: number, input: Record<string, unknown>): Promise<any>;
  delete(entity: string, id: number): Promise<void>;
  saveAgent(id: number | undefined, input: Record<string, unknown>, toolIds: number[], projectIds: number[]): Promise<any>;
  archiveAgent(id: number): Promise<any>;
  restoreAgent(id: number): Promise<any>;
  query(sql: string, params?: unknown[]): Promise<any[]>;
}

interface AmsApi {
  getStatus(): Promise<{ ready: boolean; error: string }>;
  db: AmsDb;
  backup(): Promise<string | null>;
  restore(): Promise<string | null>;
  notify(title: string, body: string): Promise<boolean>;
}

interface Window {
  ams: AmsApi;
}
