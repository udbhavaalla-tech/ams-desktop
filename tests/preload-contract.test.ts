import { describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => ({ expose: vi.fn(), invoke: vi.fn() }));
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: bridge.expose },
  ipcRenderer: { invoke: bridge.invoke },
}));

describe('preload database contract', () => {
  it('exposes entity operations without a raw SQL entry point', async () => {
    await import('../electron/preload');
    const [name, api] = bridge.expose.mock.calls[0];
    expect(name).toBe('ams');
    expect(api.db).not.toHaveProperty('query');
    api.db.list('subjects', 'name ASC');
    expect(bridge.invoke).toHaveBeenCalledWith('db:list', 'subjects', 'name ASC');
  });
});
