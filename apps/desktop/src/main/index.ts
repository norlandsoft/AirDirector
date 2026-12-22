import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import {
  CreateProjectInputSchema,
  IPC_CHANNELS,
  type ProjectSummary,
} from '@airdirector/shared';
import {
  ProjectDB,
  RelativePathGuard,
  createProjectScaffold,
  readProjectJson,
  scanProjects,
  toProjectSummary,
} from '@airdirector/core';

const DEFAULT_PROJECTS_DIR = process.env.AIRDIRECTOR_PROJECTS_DIR
  ? path.resolve(process.env.AIRDIRECTOR_PROJECTS_DIR)
  : path.join('/opt/AirDirector', 'projects');

let mainWindow: BrowserWindow | null = null;
let activeProjectId: string | null = null;
let activeProjectRoot: string | null = null;
let activeProjectDb: ProjectDB | null = null;
let isQuitting = false;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'airmedia',
    privileges: {
      secure: true,
      standard: true,
      stream: true,
      supportFetchAPI: true,
    },
  },
]);

function getActiveSummary(): ProjectSummary | null {
  if (!activeProjectRoot) return null;
  try {
    return toProjectSummary(activeProjectRoot, readProjectJson(activeProjectRoot));
  } catch {
    return null;
  }
}

async function closeActiveProject(): Promise<void> {
  if (activeProjectDb) {
    await activeProjectDb.closeSafely();
    activeProjectDb = null;
  }
  activeProjectId = null;
  activeProjectRoot = null;
}

function registerAirMediaProtocol(): void {
  protocol.handle('airmedia', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'project') {
      return new Response('Unsupported airmedia host', { status: 404 });
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const reqProjectId = parts.shift();
    const relPath = parts.join('/');

    if (!reqProjectId || reqProjectId !== activeProjectId || !activeProjectRoot) {
      return new Response('Project not active (isolated)', { status: 403 });
    }
    try {
      RelativePathGuard.resolveInsideProject(activeProjectRoot, relPath);
      // Full HTTP 206 Range streaming will be wired in M2 media controller.
      return new Response(`Pending media stream: ${relPath}`, { status: 501 });
    } catch {
      return new Response('Forbidden path', { status: 403 });
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.APP_LIST_PROJECTS, () => scanProjects(DEFAULT_PROJECTS_DIR));

  ipcMain.handle(IPC_CHANNELS.APP_GET_ACTIVE_PROJECT, () => getActiveSummary());

  ipcMain.handle(IPC_CHANNELS.PROJECT_CREATE, async (_event, rawInput: unknown) => {
    const input = CreateProjectInputSchema.parse(rawInput);
    const targetParent = input.parentDir ? path.resolve(input.parentDir) : DEFAULT_PROJECTS_DIR;
    const created = await createProjectScaffold(targetParent, input);
    await closeActiveProject();
    activeProjectId = created.summary.projectId;
    activeProjectRoot = created.projectRoot;
    activeProjectDb = new ProjectDB(path.join(created.projectRoot, 'project.db'));
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return created.summary;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_OPEN, async (_event, projectId: string) => {
    if (!projectId || projectId.includes('/') || projectId.includes('..')) {
      throw new Error('Invalid project id.');
    }
    const projectRoot = path.join(DEFAULT_PROJECTS_DIR, projectId);
    const summary = toProjectSummary(projectRoot, readProjectJson(projectRoot));
    await closeActiveProject();
    activeProjectId = summary.projectId;
    activeProjectRoot = projectRoot;
    activeProjectDb = new ProjectDB(path.join(projectRoot, 'project.db'));
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return summary;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_CLOSE, async () => {
    await closeActiveProject();
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_LIST, () => {
    return activeProjectDb ? activeProjectDb.listChapters() : [];
  });

  ipcMain.handle(IPC_CHANNELS.CHAPTER_CREATE, async (_event, code: string, title: string) => {
    if (!activeProjectDb || !activeProjectId) {
      throw new Error('No active project.');
    }
    const existing = activeProjectDb.listChapters();
    const chapter = await activeProjectDb.createChapter({
      id: `${activeProjectId}-${code}`,
      code,
      title,
      sortOrder: existing.length + 1,
    });
    mainWindow?.webContents.send(IPC_CHANNELS.PROJECT_MUTATED, activeProjectId);
    return chapter;
  });

  ipcMain.handle(IPC_CHANNELS.SHOT_LIST_BY_CHAPTER, (_event, chapterId: string) => {
    return activeProjectDb ? activeProjectDb.listShotsByChapter(chapterId) : [];
  });

  ipcMain.handle(IPC_CHANNELS.BUDGET_GET_SUMMARY, () => {
    const summary = getActiveSummary();
    if (!summary) return null;
    return {
      projectId: summary.projectId,
      todaySpentCny: summary.budget.total_spent_cny,
      dailyLimitCny: summary.budget.daily_limit_cny,
      sessionSpentCny: 0,
      sessionLimitCny: summary.budget.session_limit_cny,
      level: 'ok' as const,
    };
  });

  ipcMain.handle(IPC_CHANNELS.TASKS_CANCEL, () => false);

  ipcMain.handle(IPC_CHANNELS.DB_WAL_CHECKPOINT, async () => {
    if (activeProjectDb) {
      await activeProjectDb.checkpointTruncate();
    }
  });

  ipcMain.handle(IPC_CHANNELS.DIALOG_SELECT_DIRECTORY, async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  registerAirMediaProtocol();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void closeActiveProject().finally(() => {
    app.exit(0);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
