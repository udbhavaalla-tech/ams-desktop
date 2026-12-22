import { app, BrowserWindow, ipcMain, dialog, Notification } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AmsDatabase } from './database';
import { advanceReminderSchedule } from '../src/shared/business';

let win: BrowserWindow | null = null;
let database: AmsDatabase;
let startupError = '';
let reminderTimer: NodeJS.Timeout | null = null;

function containsPath(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function configureIsolatedUserData(): void {
  const requestedPath = process.env.AMS_ISOLATED_USER_DATA_DIR;
  if (!requestedPath) return;
  if (app.isPackaged) throw new Error('AMS isolated user data is only allowed in development builds.');

  const isolatedPath = path.resolve(requestedPath);
  const tempRoot = path.resolve(os.tmpdir());
  if (!containsPath(tempRoot, isolatedPath) || isolatedPath === tempRoot) {
    throw new Error('AMS isolated user data must be a new directory inside the operating system temporary folder.');
  }
  const protectedRoots = [
    path.resolve(app.getPath('userData')),
    path.resolve(app.getPath('appData'), 'ams-desktop'),
  ];
  if (protectedRoots.some(root => containsPath(root, isolatedPath) || containsPath(isolatedPath, root))) {
    throw new Error('AMS isolated user data cannot overlap the normal AMS profile.');
  }
  if (fs.existsSync(isolatedPath)) throw new Error('AMS isolated user data directory must not already exist.');

  fs.mkdirSync(isolatedPath);
  if (fs.readdirSync(isolatedPath).length !== 0) throw new Error('AMS isolated user data directory is not empty.');
  app.setPath('userData', isolatedPath);
  if (path.resolve(app.getPath('userData')) !== isolatedPath) {
    throw new Error('Electron did not retain the requested isolated user data path.');
  }
  console.info(`[AMS startup] Isolated user data configured: ${isolatedPath}`);
}

function verifyIsolatedDatabaseTarget(): void {
  if (!process.env.AMS_ISOLATED_USER_DATA_DIR) return;
  const expectedPath = path.resolve(process.env.AMS_ISOLATED_USER_DATA_DIR);
  const actualPath = path.resolve(app.getPath('userData'));
  if (actualPath !== expectedPath) throw new Error('AMS user data path changed before database initialization.');
  if (fs.existsSync(path.join(actualPath, 'ams.sqlite'))) {
    throw new Error('Isolated AMS database already exists; refusing to initialize it.');
  }
}

try {
  configureIsolatedUserData();
} catch (error) {
  startupError = error instanceof Error ? error.message : 'Could not configure isolated user data.';
  console.error('[AMS startup] Isolated user data setup failed:', error);
}

async function createWindow(): Promise<void> {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 640,
    backgroundColor: '#0a1119',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (!app.isPackaged) {
    await win.loadURL('http://localhost:5173');
  } else {
    await win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }
}

function registerIpc(): void {
  ipcMain.handle('app:status', () => ({
    ready: !startupError && Boolean(database),
    error: startupError,
  }));
  const requireDatabase = () => {
    if (!database) throw new Error(startupError || 'Database is not initialized');
    return database;
  };
  ipcMain.handle('db:list', (_event, entity: string, orderBy?: string) => requireDatabase().list(entity, orderBy));
  ipcMain.handle('db:get', (_event, entity: string, id: number) => requireDatabase().get(entity, id));
  ipcMain.handle('db:create', (_event, entity: string, input: Record<string, unknown>) => requireDatabase().create(entity, input));
  ipcMain.handle('db:update', (_event, entity: string, id: number, input: Record<string, unknown>) => requireDatabase().update(entity, id, input));
  ipcMain.handle('db:delete', (_event, entity: string, id: number) => requireDatabase().delete(entity, id));
  ipcMain.handle('planner:preview', (_event, start: string, end: string) => requireDatabase().previewStudyPlan(start, end));
  ipcMain.handle('planner:save', (_event, start: string, end: string, plans: import('../src/shared/studyPlanner').PlannedStudy[]) => requireDatabase().saveStudyPlan(start, end, plans));
  ipcMain.handle('planner:mark', (_event, id: number, status: string) => requireDatabase().markStudyPlan(id, status));
  ipcMain.handle('db:save-agent', (_event, id: number | undefined, input: Record<string, unknown>, toolIds: number[], projectIds: number[]) =>
    requireDatabase().saveAgent(id, input, toolIds, projectIds));
  ipcMain.handle('db:archive-agent', (_event, id: number) => requireDatabase().archiveAgent(id));
  ipcMain.handle('db:restore-agent', (_event, id: number) => requireDatabase().restoreAgent(id));
  ipcMain.handle('task:save', (_event, id: number | undefined, input: Record<string, unknown>, assignments: Array<{ agent_id: number; responsibility: string }>, toolIds: number[]) =>
    requireDatabase().saveDelegatedTask(id, input, assignments, toolIds));
  ipcMain.handle('task:transition', (_event, id: number, status: string) => requireDatabase().transitionTask(id, status));
  ipcMain.handle('task:submit', (_event, taskId: number, assignmentId: number, output: string, notes?: string) =>
    requireDatabase().submitTask(taskId, assignmentId, output, notes));
  ipcMain.handle('task:review', (_event, taskId: number, decision: string, feedback: string, reviewer?: string) =>
    requireDatabase().reviewTask(taskId, decision, feedback, reviewer));
  ipcMain.handle('backup:create', async () => {
    const result = await dialog.showSaveDialog(win!, {
      defaultPath: `ams-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
      filters: [{ name: 'SQLite Backup', extensions: ['sqlite'] }],
    });
    if (result.canceled || !result.filePath) return null;
    requireDatabase().backup(result.filePath);
    return result.filePath;
  });
  ipcMain.handle('backup:restore', async () => {
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openFile'],
      filters: [{ name: 'SQLite Backup', extensions: ['sqlite'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    requireDatabase().restore(result.filePaths[0]);
    return result.filePaths[0];
  });
  ipcMain.handle('notify', (_event, title: string, body: string) => {
    if (!Notification.isSupported()) return false;
    new Notification({ title, body }).show();
    return true;
  });
}

function startReminderScheduler(): void {
  if (!database || reminderTimer) return;

  const checkDueReminders = () => {
    if (!Notification.isSupported()) return;
    const now = new Date();
    for (const reminder of database.list('reminders', 'scheduled_at ASC') as Array<Record<string, unknown>>) {
      if (reminder.completed === 1 || reminder.notification_id) continue;
      const scheduledAt = typeof reminder.scheduled_at === 'string'
        ? new Date(reminder.scheduled_at)
        : null;
      if (!scheduledAt || isNaN(scheduledAt.getTime()) || scheduledAt > now) continue;

      const title = String(reminder.title || 'Academic Reminder');
      const body = String(reminder.message || 'You have an upcoming academic reminder.');
      new Notification({ title, body }).show();

      const recurrence = String(reminder.recurrence || 'once');
      if (recurrence === 'once') {
        database.update('reminders', Number(reminder.id), {
          completed: 1,
          notification_id: randomUUID(),
        });
        continue;
      }

      let next = advanceReminderSchedule(scheduledAt.toISOString(), recurrence);
      const until = typeof reminder.until_at === 'string' ? new Date(reminder.until_at) : null;
      let steps = 0;
      while (next && new Date(next) <= now && (!until || new Date(next) <= until) && steps < 10000) {
        next = advanceReminderSchedule(next, recurrence);
        steps += 1;
      }
      if (!next || (until && new Date(next) > until)) {
        database.update('reminders', Number(reminder.id), {
          completed: 1,
          notification_id: randomUUID(),
        });
      } else {
        database.update('reminders', Number(reminder.id), {
          scheduled_at: next,
          completed: 0,
          notification_id: null,
        });
      }
    }
  };

  checkDueReminders();
  reminderTimer = setInterval(checkDueReminders, 30_000);
}

app.whenReady().then(async () => {
  try {
    if (startupError) throw new Error(startupError);
    verifyIsolatedDatabaseTarget();
    if (process.env.AMS_ISOLATED_USER_DATA_DIR) {
      console.info(`[AMS startup] Database path: ${path.join(app.getPath('userData'), 'ams.sqlite')}`);
    }
    database = new AmsDatabase();
    await database.initialize();
  } catch (error) {
    startupError = error instanceof Error ? error.message : 'Unknown database initialization error';
  }
  registerIpc();
  startReminderScheduler();
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (reminderTimer) clearInterval(reminderTimer);
  database?.close();
});
