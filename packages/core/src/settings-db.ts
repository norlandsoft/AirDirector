import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_CLI_PROVIDERS,
  AgentCliSettingsPatchSchema,
  AgentCliSettingsSchema,
  DisplaySettingsSchema,
  WorkstationInputSchema,
  createDefaultAgentCliSettings,
  inferWorkstationProvider,
  type AgentCliSettings,
  type AgentCliSettingsPatch,
  type DisplaySettings,
  type TelaMode,
  type WorkstationInput,
  type WorkstationProvider,
  type WorkstationRecord,
  type WorkstationServiceStatus,
  type WorkstationServiceType,
} from '@airdirector/shared';
import { openSqlite, SerialWriteQueue, type CheckpointResult, type SqliteConnection } from './database.js';

const SETTINGS_SCHEMA_V1 = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_settings (
    key         TEXT PRIMARY KEY,
    value_json  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workstations (
    id                      TEXT PRIMARY KEY,
    name                    TEXT NOT NULL,
    provider                TEXT NOT NULL CHECK (provider IN ('autodl', 'runpod', 'local', 'custom')),
    service_type            TEXT NOT NULL CHECK (service_type IN ('comfyui', 'tela', 'custom')),
    base_url                TEXT NOT NULL,
    agent_url               TEXT NOT NULL DEFAULT '',
    tela_url                TEXT NOT NULL DEFAULT '',
    tela_mode               TEXT NOT NULL DEFAULT 'embedded' CHECK (tela_mode IN ('embedded', 'standalone')),
    gpu_model               TEXT NOT NULL DEFAULT 'RTX 5090 32GB',
    hourly_rate_cny         REAL NOT NULL DEFAULT 0.0,
    max_concurrent_per_node INTEGER NOT NULL DEFAULT 1,
    service_status          TEXT NOT NULL DEFAULT 'unknown' CHECK (service_status IN ('unknown', 'running', 'stopped')),
    ssh_host                TEXT NOT NULL DEFAULT '',
    ssh_port                INTEGER,
    auth_token              TEXT NOT NULL DEFAULT '',
    enabled                 INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    is_default              INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    notes                   TEXT NOT NULL DEFAULT '',
    last_status             TEXT NOT NULL DEFAULT 'unknown' CHECK (last_status IN ('unknown', 'online', 'offline')),
    last_latency_ms         INTEGER,
    last_checked_at         TEXT,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_locations (
    project_id  TEXT PRIMARY KEY,
    root_path   TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
`;

const WORKSTATION_V2_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'agent_url', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'tela_url', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'tela_mode', ddl: "TEXT NOT NULL DEFAULT 'embedded'" },
  { name: 'gpu_model', ddl: "TEXT NOT NULL DEFAULT 'RTX 5090 32GB'" },
  { name: 'hourly_rate_cny', ddl: 'REAL NOT NULL DEFAULT 0.0' },
  { name: 'max_concurrent_per_node', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  { name: 'service_status', ddl: "TEXT NOT NULL DEFAULT 'unknown'" },
];

const DISPLAY_SETTINGS_KEY = 'display';
const LEGACY_AGENT_CLI_NAMES: Record<(typeof AGENT_CLI_PROVIDERS)[number], readonly string[]> = {
  dsh: ['DSH CLI', 'DSH'],
  antigravity: ['Antigravity CLI'],
  codex: ['Codex CLI'],
};

const AGENT_CLI_SETTINGS_KEY = 'agent_cli';

const SELECT_WORKSTATION_COLUMNS = `
  id, name, provider, service_type, base_url, agent_url, tela_url, tela_mode,
  gpu_model, hourly_rate_cny, max_concurrent_per_node, service_status,
  ssh_host, ssh_port, auth_token, enabled, is_default, notes,
  last_status, last_latency_ms, last_checked_at, created_at, updated_at
`;

export class SettingsDB {
  private readonly db: SqliteConnection;
  private readonly writeQueue = new SerialWriteQueue();

  constructor(readonly dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = openSqlite(dbPath);
    this.db.exec(SETTINGS_SCHEMA_V1);
    this.migrateWorkstationsV2();
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(2, now);
  }

  private migrateWorkstationsV2(): void {
    const info = this.db.prepare('PRAGMA table_info(workstations)').all() as Array<{
      name: string;
    }>;
    const existing = new Set(info.map((col) => col.name));
    for (const col of WORKSTATION_V2_COLUMNS) {
      if (!existing.has(col.name)) {
        this.db.exec(`ALTER TABLE workstations ADD COLUMN ${col.name} ${col.ddl}`);
      }
    }
  }

  getDisplaySettings(): DisplaySettings {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(DISPLAY_SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) {
      return DisplaySettingsSchema.parse({});
    }
    try {
      return DisplaySettingsSchema.parse(JSON.parse(row.value_json));
    } catch {
      return DisplaySettingsSchema.parse({});
    }
  }

  async setDisplaySettings(patch: Partial<DisplaySettings>): Promise<DisplaySettings> {
    return this.writeQueue.enqueue(() => {
      const current = this.getDisplaySettings();
      const next = DisplaySettingsSchema.parse({ ...current, ...patch });
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(DISPLAY_SETTINGS_KEY, JSON.stringify(next), now);
      return next;
    });
  }

  getAgentCliSettings(): AgentCliSettings {
    const defaults = createDefaultAgentCliSettings();
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(AGENT_CLI_SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) {
      return defaults;
    }
    try {
      const parsed = JSON.parse(row.value_json) as Partial<AgentCliSettings>;
      const mergedAgents = { ...defaults.agents };
      if (parsed.agents && typeof parsed.agents === 'object') {
        for (const id of AGENT_CLI_PROVIDERS) {
          if (parsed.agents[id]) {
            const rawName = parsed.agents[id]?.name;
            const migratedName =
              typeof rawName === 'string' && LEGACY_AGENT_CLI_NAMES[id].includes(rawName.trim())
                ? defaults.agents[id].name
                : rawName;
            mergedAgents[id] = {
              ...defaults.agents[id],
              ...parsed.agents[id],
              ...(migratedName ? { name: migratedName } : {}),
              id,
            };
          }
        }
      }
      const rawDefaultId = parsed.defaultAgentId as string | undefined;
      const migratedDefaultId =
        rawDefaultId === 'gemini'
          ? 'antigravity'
          : rawDefaultId && AGENT_CLI_PROVIDERS.includes(rawDefaultId as AgentCliSettings['defaultAgentId'])
            ? (rawDefaultId as AgentCliSettings['defaultAgentId'])
            : defaults.defaultAgentId;
      return AgentCliSettingsSchema.parse({
        defaultAgentId: migratedDefaultId,
        agents: mergedAgents,
      });
    } catch {
      return defaults;
    }
  }

  async setAgentCliSettings(rawPatch: AgentCliSettingsPatch): Promise<AgentCliSettings> {
    const patch = AgentCliSettingsPatchSchema.parse(rawPatch);
    return this.writeQueue.enqueue(() => {
      const current = this.getAgentCliSettings();
      const nextAgents = { ...current.agents };
      if (patch.agents) {
        for (const id of AGENT_CLI_PROVIDERS) {
          const agentPatch = patch.agents[id];
          if (agentPatch) {
            nextAgents[id] = {
              ...current.agents[id],
              ...agentPatch,
              id,
            };
          }
        }
      }
      const next = AgentCliSettingsSchema.parse({
        defaultAgentId: patch.defaultAgentId ?? current.defaultAgentId,
        agents: nextAgents,
      });
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(AGENT_CLI_SETTINGS_KEY, JSON.stringify(next), now);
      return next;
    });
  }

  getEncryptedSecret(secretKey: string): { encrypted: string; hint: string } | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(`secret:${secretKey}`) as { value_json: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value_json) as { encrypted?: unknown; hint?: unknown };
      if (typeof parsed.encrypted === 'string' && parsed.encrypted.length > 0) {
        return {
          encrypted: parsed.encrypted,
          hint: typeof parsed.hint === 'string' ? parsed.hint : '••••',
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  async setEncryptedSecret(secretKey: string, encrypted: string, hint: string): Promise<void> {
    await this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(`secret:${secretKey}`, JSON.stringify({ encrypted, hint }), now);
    });
  }

  async deleteEncryptedSecret(secretKey: string): Promise<void> {
    await this.writeQueue.enqueue(() => {
      this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(`secret:${secretKey}`);
    });
  }

  listWorkstations(): WorkstationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT ${SELECT_WORKSTATION_COLUMNS}
         FROM workstations
         ORDER BY is_default DESC, updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapWorkstation(r));
  }

  getWorkstation(id: string): WorkstationRecord | null {
    const row = this.db
      .prepare(`SELECT ${SELECT_WORKSTATION_COLUMNS} FROM workstations WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWorkstation(row) : null;
  }

  async upsertWorkstation(rawInput: WorkstationInput): Promise<WorkstationRecord> {
    const input = WorkstationInputSchema.parse(rawInput);
    const id = input.id ?? `ws-${crypto.randomUUID().slice(0, 8)}`;
    const normalizedBase = input.baseUrl.replace(/\/+$/, '');
    const normalizedAgent = input.agentUrl.replace(/\/+$/, '');
    const normalizedTela = input.telaUrl.replace(/\/+$/, '');

    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const existing = this.getWorkstation(id);
      const inferredProvider =
        rawInput.provider ?? inferWorkstationProvider(normalizedBase, normalizedAgent);

      const resolvedServiceType = rawInput.serviceType ?? existing?.serviceType ?? input.serviceType;
      const resolvedTelaUrl = rawInput.telaUrl !== undefined ? normalizedTela : (existing?.telaUrl ?? '');
      const resolvedTelaMode = rawInput.telaMode ?? existing?.telaMode ?? input.telaMode;
      const resolvedGpuModel =
        rawInput.gpuModel !== undefined ? input.gpuModel.trim() : (existing?.gpuModel ?? '');
      const resolvedHourlyRate =
        rawInput.hourlyRateCny !== undefined
          ? input.hourlyRateCny
          : (existing?.hourlyRateCny ?? input.hourlyRateCny);
      const resolvedMaxConcurrent =
        rawInput.maxConcurrentPerNode !== undefined
          ? input.maxConcurrentPerNode
          : (existing?.maxConcurrentPerNode ?? input.maxConcurrentPerNode);
      const resolvedServiceStatus =
        rawInput.serviceStatus ?? existing?.serviceStatus ?? input.serviceStatus;
      const resolvedSshHost =
        rawInput.sshHost !== undefined ? input.sshHost.trim() : (existing?.sshHost ?? '');
      const resolvedSshPort =
        rawInput.sshPort !== undefined ? (input.sshPort ?? null) : (existing?.sshPort ?? null);
      const resolvedAuthToken =
        rawInput.authToken !== undefined ? input.authToken : (existing?.authToken ?? '');
      const resolvedEnabled =
        rawInput.enabled !== undefined ? input.enabled : (existing?.enabled ?? true);
      const resolvedNotes =
        rawInput.notes !== undefined ? input.notes.trim() : (existing?.notes ?? '');

      let resolvedIsDefault =
        rawInput.isDefault !== undefined ? input.isDefault : (existing?.isDefault ?? false);
      if (!existing && rawInput.isDefault === undefined) {
        const countRow = this.db
          .prepare('SELECT COUNT(*) AS cnt FROM workstations')
          .get() as { cnt: number };
        if (countRow.cnt === 0) {
          resolvedIsDefault = true;
        }
      }

      if (resolvedIsDefault) {
        this.db
          .prepare('UPDATE workstations SET is_default = 0 WHERE service_type = ? AND id != ?')
          .run(resolvedServiceType, id);
      }

      if (existing) {
        this.db
          .prepare(
            `UPDATE workstations
             SET name = ?, provider = ?, service_type = ?, base_url = ?,
                 agent_url = ?, tela_url = ?, tela_mode = ?, gpu_model = ?,
                 hourly_rate_cny = ?, max_concurrent_per_node = ?, service_status = ?,
                 ssh_host = ?, ssh_port = ?, auth_token = ?, enabled = ?,
                 is_default = ?, notes = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            input.name.trim(),
            inferredProvider,
            resolvedServiceType,
            normalizedBase,
            normalizedAgent,
            resolvedTelaUrl,
            resolvedTelaMode,
            resolvedGpuModel,
            resolvedHourlyRate,
            resolvedMaxConcurrent,
            resolvedServiceStatus,
            resolvedSshHost,
            resolvedSshPort,
            resolvedAuthToken,
            resolvedEnabled ? 1 : 0,
            resolvedIsDefault ? 1 : 0,
            resolvedNotes,
            now,
            id
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO workstations (
              id, name, provider, service_type, base_url, agent_url, tela_url, tela_mode,
              gpu_model, hourly_rate_cny, max_concurrent_per_node, service_status,
              ssh_host, ssh_port, auth_token, enabled, is_default, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.name.trim(),
            inferredProvider,
            resolvedServiceType,
            normalizedBase,
            normalizedAgent,
            resolvedTelaUrl,
            resolvedTelaMode,
            resolvedGpuModel,
            resolvedHourlyRate,
            resolvedMaxConcurrent,
            resolvedServiceStatus,
            resolvedSshHost,
            resolvedSshPort,
            resolvedAuthToken,
            resolvedEnabled ? 1 : 0,
            resolvedIsDefault ? 1 : 0,
            resolvedNotes,
            now,
            now
          );
      }

      return this.getWorkstation(id)!;
    });
  }

  async updateWorkstationStatus(
    id: string,
    status: 'online' | 'offline',
    latencyMs: number | null,
    checkedAt: string,
    serviceStatus?: WorkstationServiceStatus,
    detected?: {
      gpuModel?: string;
      provider?: WorkstationProvider;
      telaMode?: TelaMode;
    }
  ): Promise<void> {
    await this.writeQueue.enqueue(() => {
      const sets: string[] = ['last_status = ?', 'last_latency_ms = ?', 'last_checked_at = ?'];
      const params: unknown[] = [status, latencyMs, checkedAt];
      if (serviceStatus) {
        sets.push('service_status = ?');
        params.push(serviceStatus);
      }
      if (detected?.gpuModel) {
        sets.push('gpu_model = ?');
        params.push(detected.gpuModel);
      }
      if (detected?.provider) {
        sets.push('provider = ?');
        params.push(detected.provider);
      }
      if (detected?.telaMode) {
        sets.push('tela_mode = ?');
        params.push(detected.telaMode);
      }
      params.push(id);
      this.db.prepare(`UPDATE workstations SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    });
  }

  async deleteWorkstation(id: string): Promise<void> {
    await this.writeQueue.enqueue(() => {
      this.db.prepare('DELETE FROM workstations WHERE id = ?').run(id);
    });
  }

  async registerProjectLocation(projectId: string, rootPath: string): Promise<void> {
    const resolved = path.resolve(rootPath);
    const now = new Date().toISOString();
    await this.writeQueue.enqueue(() => {
      this.db
        .prepare(
          `INSERT INTO project_locations (project_id, root_path, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(project_id) DO UPDATE SET
             root_path = excluded.root_path,
             updated_at = excluded.updated_at`
        )
        .run(projectId, resolved, now);
    });
  }

  getProjectLocation(projectId: string): string | null {
    const row = this.db
      .prepare('SELECT root_path FROM project_locations WHERE project_id = ?')
      .get(projectId) as { root_path?: string } | undefined;
    return row?.root_path ? String(row.root_path) : null;
  }

  listProjectLocations(): Array<{ projectId: string; rootPath: string }> {
    const rows = this.db
      .prepare('SELECT project_id, root_path FROM project_locations ORDER BY updated_at DESC')
      .all() as Array<{ project_id: string; root_path: string }>;
    return rows.map((r) => ({
      projectId: String(r.project_id),
      rootPath: String(r.root_path),
    }));
  }

  async checkpointTruncate(): Promise<CheckpointResult> {
    await this.writeQueue.flush();
    const row = this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as
      | CheckpointResult
      | undefined;
    return row ?? { busy: 0, log: 0, checkpointed: 0 };
  }

  async closeSafely(): Promise<void> {
    await this.checkpointTruncate();
    this.db.close();
  }

  private mapWorkstation(r: Record<string, unknown>): WorkstationRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      provider: r.provider as WorkstationProvider,
      serviceType: r.service_type as WorkstationServiceType,
      baseUrl: String(r.base_url),
      agentUrl: String(r.agent_url ?? ''),
      telaUrl: String(r.tela_url ?? ''),
      telaMode: (r.tela_mode ? String(r.tela_mode) : 'embedded') as TelaMode,
      gpuModel: String(r.gpu_model ?? ''),
      hourlyRateCny: Number(r.hourly_rate_cny ?? 0),
      maxConcurrentPerNode: Number(r.max_concurrent_per_node ?? 1),
      serviceStatus: (r.service_status ? String(r.service_status) : 'unknown') as WorkstationServiceStatus,
      sshHost: String(r.ssh_host ?? ''),
      sshPort: r.ssh_port === null || r.ssh_port === undefined ? null : Number(r.ssh_port),
      authToken: String(r.auth_token ?? ''),
      enabled: Number(r.enabled) === 1,
      isDefault: Number(r.is_default) === 1,
      notes: String(r.notes ?? ''),
      lastStatus: r.last_status as WorkstationRecord['lastStatus'],
      lastLatencyMs:
        r.last_latency_ms === null || r.last_latency_ms === undefined
          ? null
          : Number(r.last_latency_ms),
      lastCheckedAt: r.last_checked_at ? String(r.last_checked_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}
