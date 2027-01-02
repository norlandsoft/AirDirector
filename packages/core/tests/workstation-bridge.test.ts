import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  WorkstationInputSchema,
  resolveWorkstationComfyTarget,
} from '@airdirector/shared';
import { SettingsDB } from '../src/settings-db.js';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-ws-bridge-'));
  tempDirs.push(dir);
  return path.join(dir, 'settings.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Workstation Agent Bridge & Security Settings', () => {
  it('allows Agent-only workstation without baseUrl and rejects empty both', () => {
    const agentOnly = WorkstationInputSchema.parse({
      name: 'RTX 5090 Gateway',
      agentUrl: 'https://uu126024.bjb2.seetacloud.com:8443',
      authToken: 'secret-token-123',
    });
    expect(agentOnly.baseUrl).toBe('');
    expect(agentOnly.useAgentBridge).toBe(true);

    const legacyDirect = WorkstationInputSchema.parse({
      name: 'Legacy Node',
      baseUrl: 'http://127.0.0.1:6006',
      useAgentBridge: false,
    });
    expect(legacyDirect.agentUrl).toBe('');
    expect(legacyDirect.useAgentBridge).toBe(false);

    expect(() =>
      WorkstationInputSchema.parse({
        name: 'Empty Node',
        agentUrl: '',
        baseUrl: '',
      })
    ).toThrow(/请填写 Agent 地址/);
  });

  it('persists workstation security settings and useAgentBridge in SettingsDB', async () => {
    const dbPath = createTempDbPath();
    const db = new SettingsDB(dbPath);
    try {
      expect(db.getWorkstationSecuritySettings()).toEqual({
        allowDirectComfyFallback: true,
      });

      const updated = await db.setWorkstationSecuritySettings({
        allowDirectComfyFallback: false,
      });
      expect(updated.allowDirectComfyFallback).toBe(false);

      const ws = await db.upsertWorkstation({
        name: 'Agent-Only 5090',
        agentUrl: 'https://uu-demo.seetacloud.com:8443',
        useAgentBridge: true,
        authToken: 'enc:demo',
      });
      expect(ws.baseUrl).toBe('');
      expect(ws.agentUrl).toBe('https://uu-demo.seetacloud.com:8443');
      expect(ws.useAgentBridge).toBe(true);
    } finally {
      await db.closeSafely();
    }

    // Reopen to confirm persistence
    const db2 = new SettingsDB(dbPath);
    try {
      expect(db2.getWorkstationSecuritySettings().allowDirectComfyFallback).toBe(false);
      const list = db2.listWorkstations();
      expect(list).toHaveLength(1);
      expect(list[0].useAgentBridge).toBe(true);
    } finally {
      await db2.closeSafely();
    }
  });

  it('resolves ComfyUI routing cleanly across bridge, legacy direct, and blocked policies', () => {
    const hybridNode = {
      agentUrl: 'https://agent.example.com:8443/',
      baseUrl: 'https://comfy.example.com:8443/',
      useAgentBridge: true,
    };
    const hybridDirectPreferred = {
      ...hybridNode,
      useAgentBridge: false,
    };
    const legacyOnlyNode = {
      agentUrl: '',
      baseUrl: 'http://192.168.1.50:6006/',
      useAgentBridge: false,
    };

    // Default: bridge enabled -> routes via Agent /api/proxy/comfy + WS ticket
    expect(resolveWorkstationComfyTarget(hybridNode, { allowDirectComfyFallback: true })).toEqual({
      mode: 'agent_bridge',
      comfyUrl: 'https://agent.example.com:8443/api/proxy/comfy',
      agentUrl: 'https://agent.example.com:8443',
      wsTicketUrl: 'https://agent.example.com:8443/api/auth/ws-ticket',
    });

    // Global direct fallback ON + node explicitly prefers direct -> direct_legacy
    expect(
      resolveWorkstationComfyTarget(hybridDirectPreferred, { allowDirectComfyFallback: true })
    ).toEqual({
      mode: 'direct_legacy',
      comfyUrl: 'https://comfy.example.com:8443',
    });

    // Global direct fallback OFF -> even nodes with useAgentBridge=false are forced through Agent
    expect(
      resolveWorkstationComfyTarget(hybridDirectPreferred, { allowDirectComfyFallback: false })
    ).toEqual({
      mode: 'agent_bridge',
      comfyUrl: 'https://agent.example.com:8443/api/proxy/comfy',
      agentUrl: 'https://agent.example.com:8443',
      wsTicketUrl: 'https://agent.example.com:8443/api/auth/ws-ticket',
    });

    // Legacy-only node works when fallback ON, blocked immediately when fallback OFF
    expect(
      resolveWorkstationComfyTarget(legacyOnlyNode, { allowDirectComfyFallback: true })
    ).toEqual({
      mode: 'direct_legacy',
      comfyUrl: 'http://192.168.1.50:6006',
    });

    const blocked = resolveWorkstationComfyTarget(legacyOnlyNode, {
      allowDirectComfyFallback: false,
    });
    expect(blocked.mode).toBe('blocked');
    if (blocked.mode === 'blocked') {
      expect(blocked.reason).toContain('6008');
      expect(blocked.reason).toContain('6006');
    }
  });
});
