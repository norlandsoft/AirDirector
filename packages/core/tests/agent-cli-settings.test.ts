import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsDB } from '../src/settings-db.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-agent-settings-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('SettingsDB agent CLI settings', () => {
  it('returns default profiles for all 4 CLIs and persists partial updates', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    const defaults = db.getAgentCliSettings();
    expect(defaults.defaultAgentId).toBe('dsh');
    expect(Object.keys(defaults.agents).sort()).toEqual([
      'antigravity',
      'codex',
      'dsh',
      'gemini',
    ]);
    expect(defaults.agents.dsh.executable).toBe('dsh');
    expect(defaults.agents.antigravity.executable).toBe('agy');
    expect(defaults.agents.gemini.executable).toBe('gemini');
    expect(defaults.agents.codex.executable).toBe('codex');

    const updated = await db.setAgentCliSettings({
      defaultAgentId: 'gemini',
      agents: {
        gemini: {
          executable: '/opt/homebrew/bin/gemini',
          args: ['-p', '{{prompt}}'],
          promptMode: 'arg',
          timeoutSec: 240,
        },
        codex: {
          enabled: false,
        },
      },
    });

    expect(updated.defaultAgentId).toBe('gemini');
    expect(updated.agents.gemini.executable).toBe('/opt/homebrew/bin/gemini');
    expect(updated.agents.gemini.timeoutSec).toBe(240);
    expect(updated.agents.codex.enabled).toBe(false);
    // Unmodified agent retains defaults
    expect(updated.agents.dsh.executable).toBe('dsh');

    await db.closeSafely();

    // Reopen and verify persistence
    const reopened = new SettingsDB(dbPath);
    const persisted = reopened.getAgentCliSettings();
    expect(persisted.defaultAgentId).toBe('gemini');
    expect(persisted.agents.gemini.executable).toBe('/opt/homebrew/bin/gemini');
    expect(persisted.agents.codex.enabled).toBe(false);
    await reopened.closeSafely();
  });
});
