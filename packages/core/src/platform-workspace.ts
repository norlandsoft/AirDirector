import fs from 'node:fs';
import path from 'node:path';
import {
  PLATFORM_LIBRARY_SUBDIRS,
  PLATFORM_WORKSPACE_SUBDIRS,
  type PlatformWorkspaceSubdir,
  type WorkspaceConfigInfo,
  type WorkspaceDirectoryEntry,
} from '@airdirector/shared';
import { SettingsDB } from './settings-db.js';
import { writeJsonAtomic } from './workspace.js';

interface WorkspaceBootstrapFile {
  schema_version: '1';
  workspace_dir: string | null;
  updated_at: string;
}

/**
 * Validates that a candidate platform workspace directory is a safe, absolute path
 * and does not point to a filesystem root, a regular file, or an individual project folder.
 */
export function validateWorkspaceDirCandidate(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error('工作目录路径不能为空。');
  }
  if (!path.isAbsolute(trimmed)) {
    throw new Error('工作目录必须是绝对路径。');
  }

  const resolved = path.resolve(trimmed);
  const parsedRoot = path.parse(resolved).root;
  if (resolved === parsedRoot) {
    throw new Error('不能将系统根目录设为平台工作目录。');
  }

  if (fs.existsSync(resolved)) {
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new Error('指定的路径不是目录。');
    }
    if (
      fs.existsSync(path.join(resolved, 'project.json')) &&
      fs.existsSync(path.join(resolved, 'project.db'))
    ) {
      throw new Error('不能将单个独立项目目录直接设为平台工作目录，请选择其上级目录或其他目录。');
    }
  }

  return resolved;
}

/**
 * Resolves the standardized subdirectories and database paths inside a platform workspace.
 */
export function resolveWorkspaceLayout(
  workspaceDir: string,
  defaultWorkspaceDir: string
): WorkspaceConfigInfo {
  const resolved = path.resolve(workspaceDir);
  const resolvedDefault = path.resolve(defaultWorkspaceDir);

  const configDir = path.join(resolved, 'config');
  const libraryDir = path.join(resolved, 'library');
  const projectsDir = path.join(resolved, 'projects');
  const cacheDir = path.join(resolved, 'cache');
  const logsDir = path.join(resolved, 'logs');

  const dirMap: Record<PlatformWorkspaceSubdir, string> = {
    config: configDir,
    library: libraryDir,
    projects: projectsDir,
    cache: cacheDir,
    logs: logsDir,
  };

  const directories: WorkspaceDirectoryEntry[] = PLATFORM_WORKSPACE_SUBDIRS.map((key) => {
    const absPath = dirMap[key];
    return {
      key,
      relPath: key,
      absPath,
      exists: fs.existsSync(absPath),
    };
  });

  return {
    workspaceDir: resolved,
    defaultWorkspaceDir: resolvedDefault,
    isDefault: resolved === resolvedDefault,
    configDir,
    settingsDbPath: path.join(configDir, 'settings.db'),
    libraryDir,
    libraryDbPath: path.join(libraryDir, 'library.db'),
    projectsDir,
    cacheDir,
    logsDir,
    directories,
  };
}

/**
 * Ensures the platform workspace root and all standardized subdirectories exist:
 * - config/         (settings.db, platform config)
 * - library/        (library.db + 8 category subdirectories)
 * - projects/       (default isolated project workspaces)
 * - cache/          (platform temporary cache & staging)
 * - logs/           (application & engine diagnostic logs)
 */
export function ensurePlatformWorkspaceScaffold(
  workspaceDir: string,
  defaultWorkspaceDir: string
): WorkspaceConfigInfo {
  const resolved = validateWorkspaceDirCandidate(workspaceDir);
  fs.mkdirSync(resolved, { recursive: true });
  fs.accessSync(resolved, fs.constants.W_OK);

  for (const subdir of PLATFORM_WORKSPACE_SUBDIRS) {
    fs.mkdirSync(path.join(resolved, subdir), { recursive: true });
  }
  const libraryDir = path.join(resolved, 'library');
  for (const libSubdir of PLATFORM_LIBRARY_SUBDIRS) {
    fs.mkdirSync(path.join(libraryDir, libSubdir), { recursive: true });
  }

  return resolveWorkspaceLayout(resolved, defaultWorkspaceDir);
}

/**
 * Reads the persisted custom workspace path from the lightweight bootstrap pointer file.
 */
export function readBootstrapWorkspaceDir(bootstrapFilePath: string): string | null {
  if (!fs.existsSync(bootstrapFilePath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(bootstrapFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceBootstrapFile>;
    if (typeof parsed.workspace_dir === 'string' && parsed.workspace_dir.trim().length > 0) {
      return validateWorkspaceDirCandidate(parsed.workspace_dir);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Persists the custom workspace path (or null to revert to default) atomically.
 */
export function writeBootstrapWorkspaceDir(
  bootstrapFilePath: string,
  workspaceDir: string | null
): void {
  const parentDir = path.dirname(bootstrapFilePath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  const payload: WorkspaceBootstrapFile = {
    schema_version: '1',
    workspace_dir: workspaceDir ? validateWorkspaceDirCandidate(workspaceDir) : null,
    updated_at: new Date().toISOString(),
  };
  writeJsonAtomic(bootstrapFilePath, payload);
}

/**
 * Safely migrates a SQLite settings.db file to a new workspace location if the target
 * does not already exist. Performs WAL checkpoint(TRUNCATE) on the source first to
 * guarantee a self-contained single-file copy without orphaned -wal/-shm frames.
 */
export async function migrateSettingsDbFile(
  sourceDbPath: string,
  targetDbPath: string
): Promise<boolean> {
  const resolvedSource = path.resolve(sourceDbPath);
  const resolvedTarget = path.resolve(targetDbPath);

  if (resolvedSource === resolvedTarget) return false;
  if (!fs.existsSync(resolvedSource)) return false;
  if (fs.existsSync(resolvedTarget)) return false;

  // Flush any pending WAL frames on the source DB before copying.
  const sourceDb = new SettingsDB(resolvedSource);
  await sourceDb.closeSafely();

  const targetDir = path.dirname(resolvedTarget);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const tmpTarget = path.join(targetDir, `.${path.basename(resolvedTarget)}.${process.pid}.tmp`);
  fs.copyFileSync(resolvedSource, tmpTarget);
  fs.renameSync(tmpTarget, resolvedTarget);
  return true;
}
