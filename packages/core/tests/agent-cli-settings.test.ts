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
  it('returns default profiles for all 3 CLIs and persists partial updates', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    const defaults = db.getAgentCliSettings();
    expect(defaults.defaultAgentId).toBe('dsh');
    expect(Object.keys(defaults.agents).sort()).toEqual([
      'antigravity',
      'codex',
      'dsh',
    ]);
    expect(defaults.agents.dsh.name).toBe('DeepSeek');
    expect(defaults.agents.antigravity.name).toBe('Antigravity');
    expect(defaults.agents.codex.name).toBe('Codex');
    expect(defaults.agents.dsh.executable).toBe('dsh');
    expect(defaults.agents.antigravity.executable).toBe('agy');
    expect(defaults.agents.codex.executable).toBe('codex');

    const updated = await db.setAgentCliSettings({
      defaultAgentId: 'antigravity',
      agents: {
        antigravity: {
          executable: '/opt/homebrew/bin/agy',
          args: ['-p', '{{prompt}}'],
          promptMode: 'arg',
          timeoutSec: 240,
        },
        codex: {
          enabled: false,
        },
      },
    });

    expect(updated.defaultAgentId).toBe('antigravity');
    expect(updated.agents.antigravity.executable).toBe('/opt/homebrew/bin/agy');
    expect(updated.agents.antigravity.timeoutSec).toBe(240);
    expect(updated.agents.codex.enabled).toBe(false);
    // Unmodified agent retains defaults
    expect(updated.agents.dsh.executable).toBe('dsh');

    await db.closeSafely();

    // Reopen and verify persistence
    const reopened = new SettingsDB(dbPath);
    const persisted = reopened.getAgentCliSettings();
    expect(persisted.defaultAgentId).toBe('antigravity');
    expect(persisted.agents.antigravity.executable).toBe('/opt/homebrew/bin/agy');
    expect(persisted.agents.codex.enabled).toBe(false);

    // Encrypted secret storage CRUD
    expect(reopened.getEncryptedSecret('agent_cli:dsh')).toBeNull();
    await reopened.setEncryptedSecret('agent_cli:dsh', 'ZW5jcnlwdGVk', '••••9a1b');
    expect(reopened.getEncryptedSecret('agent_cli:dsh')).toEqual({
      encrypted: 'ZW5jcnlwdGVk',
      hint: '••••9a1b',
    });
    await reopened.deleteEncryptedSecret('agent_cli:dsh');
    expect(reopened.getEncryptedSecret('agent_cli:dsh')).toBeNull();

    await reopened.closeSafely();
  });

  it('migrates legacy CLI display names to clean agent names while preserving custom names', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    await db.setAgentCliSettings({
      agents: {
        dsh: { name: 'DSH CLI' },
        antigravity: { name: 'Antigravity CLI' },
        codex: { name: 'My Custom Codex' },
      },
    });

    const loaded = db.getAgentCliSettings();
    expect(loaded.agents.dsh.name).toBe('DeepSeek');
    expect(loaded.agents.antigravity.name).toBe('Antigravity');
    expect(loaded.agents.codex.name).toBe('My Custom Codex');
    expect(loaded.agents.dsh.defaultModel).toBe('');
    expect(loaded.agents.dsh.reasoningEffort).toBe('');

    await db.closeSafely();
  });

  it('persists defaultModel and reasoningEffort per agent and validates unsafe model values', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'settings.db');
    const db = new SettingsDB(dbPath);

    const updated = await db.setAgentCliSettings({
      agents: {
        dsh: {
          authMode: 'desktop_account',
          defaultModel: 'deepseek-reasoner',
          reasoningEffort: 'high',
        },
        antigravity: {
          defaultModel: 'gemini-4-neon-high',
          reasoningEffort: 'xhigh',
        },
        codex: {
          defaultModel: 'gpt-5.4',
          reasoningEffort: 'medium',
        },
      },
    });

    expect(updated.agents.dsh.defaultModel).toBe('deepseek-reasoner');
    expect(updated.agents.dsh.reasoningEffort).toBe('high');
    expect(updated.agents.antigravity.defaultModel).toBe('gemini-4-neon-high');
    expect(updated.agents.antigravity.reasoningEffort).toBe('xhigh');
    expect(updated.agents.codex.defaultModel).toBe('gpt-5.4');
    expect(updated.agents.codex.reasoningEffort).toBe('medium');

    await expect(
      db.setAgentCliSettings({
        agents: {
          dsh: {
            defaultModel: 'deepseek-flash\n- id: malicious',
          },
        },
      })
    ).rejects.toThrow();

    await db.closeSafely();

    const reopened = new SettingsDB(dbPath);
    const persisted = reopened.getAgentCliSettings();
    expect(persisted.agents.dsh.defaultModel).toBe('deepseek-reasoner');
    expect(persisted.agents.dsh.reasoningEffort).toBe('high');
    expect(persisted.agents.antigravity.defaultModel).toBe('gemini-4-neon-high');
    expect(persisted.agents.antigravity.reasoningEffort).toBe('xhigh');
    expect(persisted.agents.codex.defaultModel).toBe('gpt-5.4');
    expect(persisted.agents.codex.reasoningEffort).toBe('medium');

    await reopened.closeSafely();
  });
});
