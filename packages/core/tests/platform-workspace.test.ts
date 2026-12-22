import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PLATFORM_LIBRARY_SUBDIRS, PLATFORM_WORKSPACE_SUBDIRS } from '@airdirector/shared';
import {
  SettingsDB,
  createProjectScaffold,
  ensurePlatformWorkspaceScaffold,
  migrateSettingsDbFile,
  readBootstrapWorkspaceDir,
  validateWorkspaceDirCandidate,
  writeBootstrapWorkspaceDir,
} from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-ws-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('platform-workspace', () => {
  it('scaffolds all standardized platform workspace and library subdirectories', () => {
    const base = makeTempDir();
    const defaultWs = path.join(base, 'workspace');

    const info = ensurePlatformWorkspaceScaffold(defaultWs, defaultWs);

    expect(info.workspaceDir).toBe(path.resolve(defaultWs));
    expect(info.isDefault).toBe(true);
    expect(info.settingsDbPath).toBe(path.join(defaultWs, 'config', 'settings.db'));
    expect(info.libraryDbPath).toBe(path.join(defaultWs, 'library', 'library.db'));
    expect(info.projectsDir).toBe(path.join(defaultWs, 'projects'));
    expect(info.directories).toHaveLength(PLATFORM_WORKSPACE_SUBDIRS.length);
    for (const entry of info.directories) {
      expect(entry.exists).toBe(true);
      expect(fs.existsSync(entry.absPath)).toBe(true);
    }
    for (const libSub of PLATFORM_LIBRARY_SUBDIRS) {
      expect(fs.existsSync(path.join(info.libraryDir, libSub))).toBe(true);
    }
  });

  it('rejects empty, relative, root, regular-file, and single-project paths', async () => {
    const base = makeTempDir();
    const filePath = path.join(base, 'not-a-dir.txt');
    fs.writeFileSync(filePath, 'hello', 'utf8');

    expect(() => validateWorkspaceDirCandidate('')).toThrow();
    expect(() => validateWorkspaceDirCandidate('relative/workspace')).toThrow();
    expect(() => validateWorkspaceDirCandidate(path.parse(base).root)).toThrow();
    expect(() => validateWorkspaceDirCandidate(filePath)).toThrow();

    const created = await createProjectScaffold(base, {
      title: 'Test Film',
      preset: 'film',
      slug: 'test-film',
    });
    expect(() => validateWorkspaceDirCandidate(created.projectRoot)).toThrow();
  });

  it('persists, reads, and resets the bootstrap workspace pointer atomically', () => {
    const base = makeTempDir();
    const bootstrapFile = path.join(base, 'userData', 'workspace-bootstrap.json');
    const customWs = path.join(base, 'custom-workspace');

    expect(readBootstrapWorkspaceDir(bootstrapFile)).toBeNull();

    writeBootstrapWorkspaceDir(bootstrapFile, customWs);
    expect(readBootstrapWorkspaceDir(bootstrapFile)).toBe(path.resolve(customWs));

    writeBootstrapWorkspaceDir(bootstrapFile, null);
    expect(readBootstrapWorkspaceDir(bootstrapFile)).toBeNull();
  });

  it('migrates settings.db cleanly with WAL checkpoint and skips if target already exists', async () => {
    const base = makeTempDir();
    const sourceDbPath = path.join(base, 'old-config', 'settings.db');
    const targetDbPath = path.join(base, 'new-workspace', 'config', 'settings.db');

    const sourceDb = new SettingsDB(sourceDbPath);
    await sourceDb.setDisplaySettings({ themeMode: 'light', language: 'en', fontSize: 15 });
    await sourceDb.registerProjectLocation('film-20261222-demo', path.join(base, 'demo-proj'));
    await sourceDb.closeSafely();

    const migrated = await migrateSettingsDbFile(sourceDbPath, targetDbPath);
    expect(migrated).toBe(true);
    expect(fs.existsSync(targetDbPath)).toBe(true);

    const targetDb = new SettingsDB(targetDbPath);
    const display = targetDb.getDisplaySettings();
    expect(display.themeMode).toBe('light');
    expect(display.language).toBe('en');
    expect(display.fontSize).toBe(15);
    expect(targetDb.getProjectLocation('film-20261222-demo')).toBe(path.join(base, 'demo-proj'));
    await targetDb.closeSafely();

    // Second migration should be a no-op because targetDbPath already exists.
    const secondAttempt = await migrateSettingsDbFile(sourceDbPath, targetDbPath);
    expect(secondAttempt).toBe(false);
  });
});
