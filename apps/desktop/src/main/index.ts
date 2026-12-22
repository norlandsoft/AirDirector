import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, protocol } from 'electron';
import {
  CreateProjectInputSchema,
  IPC_CHANNELS,
  type DisplaySettings,
  type ProjectSummary,
  type WorkstationInput,
  type WorkstationTestResult,
} from '@airdirector/shared';
import {
  ProjectDB,
  RelativePathGuard,
  SettingsDB,
  createProjectScaffold,
  readProjectJson,
  scanProjects,
  toProjectSummary,
} from '@airdirector/core';

const DEFAULT_PROJECTS_DIR = process.env.AIRDIRECTOR_PROJECTS_DIR
  ? path.resolve(process.env.AIRDIRECTOR_PROJECTS_DIR)
  : path.join('/opt/AirDirector', 'projects');

const DEFAULT_CONFIG_DIR = process.env.AIRDIRECTOR_CONFIG_DIR
  ? path.resolve(process.env.AIRDIRECTOR_CONFIG_DIR)
  : path.join('/opt/AirDirector', 'config');

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.srt': 'text/plain; charset=utf-8',
};

let mainWindow: BrowserWindow | null = null;
let activeProjectId: string | null = null;
let activeProjectRoot: string | null = null;
let activeProjectDb: ProjectDB | null = null;
let settingsDb: SettingsDB | null = null;
let isQuitting = false;

function getSettingsDb(): SettingsDB {
  if (!settingsDb) {
    settingsDb = new SettingsDB(path.join(DEFAULT_CONFIG_DIR, 'settings.db'));
  }
  return settingsDb;
}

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

async function closeAllOnQuit(): Promise<void> {
  await closeActiveProject();
  if (settingsDb) {
    await settingsDb.closeSafely();
    settingsDb = null;
  }
}

async function testWorkstationEndpoint(id: string): Promise<WorkstationTestResult> {
  const db = getSettingsDb();
  const ws = db.getWorkstation(id);
  const checkedAt = new Date().toISOString();
  if (!ws) {
    return {
      workstationId: id,
      online: false,
      statusCode: null,
      latencyMs: 0,
      message: 'Workstation not found.',
      checkedAt,
    };
  }

  const probePath =
    ws.serviceType === 'comfyui' ? '/system_stats' : ws.serviceType === 'tela' ? '/health' : '';
  const targetUrl = `${ws.baseUrl.replace(/\/+$/, '')}${probePath}`;
  const headers: Record<string, string> = {};
  if (ws.authToken) {
    headers.Authorization = `Bearer ${ws.authToken}`;
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    const online = res.ok || res.status === 401 || res.status === 403;
    const message = res.ok
      ? `Connected (HTTP ${res.status})`
      : res.status === 401 || res.status === 403
        ? `Reachable, auth required (HTTP ${res.status})`
        : `Unexpected status (HTTP ${res.status})`;
    await db.updateWorkstationStatus(id, online ? 'online' : 'offline', latencyMs, checkedAt);
    return { workstationId: id, online, statusCode: res.status, latencyMs, message, checkedAt };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Connection timed out (5s)'
        : err instanceof Error
          ? err.message
          : 'Connection failed';
    await db.updateWorkstationStatus(id, 'offline', null, checkedAt);
    return { workstationId: id, online: false, statusCode: null, latencyMs, message, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}

function streamFileWithRange(filePath: string, request: Request): Response {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return new Response('Not a file', { status: 404 });
    }
  } catch {
    return new Response('Media file not found', { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const totalSize = stat.size;
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response('Invalid Range header', {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
      });
    }

    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { 'Content-Range': `bytes */${totalSize}` },
      });
    }

    const nodeStream = fs.createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
      status: 206,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Accept-Ranges': 'bytes',
      },
    });
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(totalSize),
      'Accept-Ranges': 'bytes',
    },
  });
}

function registerAirMediaProtocol(): void {
  protocol.handle('airmedia', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'project') {
      return new Response('Unsupported airmedia host', { status: 404 });
    }
    const parts = url.pathname.split('/').filter(Boolean);
    const reqProjectId = parts.shift();
    const relPath = parts.map((segment) => decodeURIComponent(segment)).join('/');

    // Strict project isolation: only serve media belonging to the currently active project.
    if (!reqProjectId || reqProjectId !== activeProjectId || !activeProjectRoot) {
      return new Response('Project not active (isolated)', { status: 403 });
    }

    try {
      const resolvedAbs = RelativePathGuard.resolveInsideProject(activeProjectRoot, relPath);
      return streamFileWithRange(resolvedAbs, request);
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
    const ratio =
      summary.budget.daily_limit_cny > 0
        ? summary.budget.total_spent_cny / summary.budget.daily_limit_cny
        : 0;
    const level = ratio >= 1 ? 'blocked' : ratio >= 0.8 ? 'warn' : 'ok';
    return {
      projectId: summary.projectId,
      todaySpentCny: summary.budget.total_spent_cny,
      dailyLimitCny: summary.budget.daily_limit_cny,
      sessionSpentCny: 0,
      sessionLimitCny: summary.budget.session_limit_cny,
      level,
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

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET_DISPLAY, () => getSettingsDb().getDisplaySettings());

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_SET_DISPLAY,
    async (_event, patch: Partial<DisplaySettings>) => getSettingsDb().setDisplaySettings(patch)
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_LIST, () => getSettingsDb().listWorkstations());

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_UPSERT, async (_event, input: WorkstationInput) =>
    getSettingsDb().upsertWorkstation(input)
  );

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_DELETE, async (_event, id: string) => {
    await getSettingsDb().deleteWorkstation(id);
  });

  ipcMain.handle(IPC_CHANNELS.WORKSTATION_TEST, async (_event, id: string) =>
    testWorkstationEndpoint(id)
  );
}

function resolveAppIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources/icon.png'),
    path.join(__dirname, '../../resources/icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function createWindow(): void {
  const icon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    title: 'AirDirector',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0f1115',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  if (process.platform === 'darwin' && icon && app.dock) {
    app.dock.setIcon(icon);
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('close', (event) => {
    if (isQuitting || !mainWindow) return;
    event.preventDefault();
    void dialog
      .showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['取消', '退出'],
        defaultId: 1,
        cancelId: 0,
        title: '退出 AirDirector',
        message: '确定要退出 AirDirector 吗？',
        detail: '退出前将自动完成当前项目数据库 WAL Checkpoint，确保数据安全。',
      })
      .then(({ response }) => {
        if (response === 1) {
          isQuitting = true;
          void closeAllOnQuit().finally(() => {
            app.exit(0);
          });
        }
      });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') return;
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'AirDirector',
      submenu: [
        { role: 'about', label: 'About AirDirector' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide AirDirector' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit AirDirector' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.setName('AirDirector');

app.whenReady().then(() => {
  setupApplicationMenu();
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
  void closeAllOnQuit().finally(() => {
    app.exit(0);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
