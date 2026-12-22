import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DisplaySettingsSchema,
  WorkstationInputSchema,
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

      if (input.isDefault) {
        this.db
          .prepare('UPDATE workstations SET is_default = 0 WHERE service_type = ? AND id != ?')
          .run(input.serviceType, id);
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
            input.provider,
            input.serviceType,
            normalizedBase,
            normalizedAgent,
            normalizedTela,
            input.telaMode,
            input.gpuModel.trim(),
            input.hourlyRateCny,
            input.maxConcurrentPerNode,
            input.serviceStatus,
            input.sshHost.trim(),
            input.sshPort ?? null,
            input.authToken,
            input.enabled ? 1 : 0,
            input.isDefault ? 1 : 0,
            input.notes.trim(),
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
            input.provider,
            input.serviceType,
            normalizedBase,
            normalizedAgent,
            normalizedTela,
            input.telaMode,
            input.gpuModel.trim(),
            input.hourlyRateCny,
            input.maxConcurrentPerNode,
            input.serviceStatus,
            input.sshHost.trim(),
            input.sshPort ?? null,
            input.authToken,
            input.enabled ? 1 : 0,
            input.isDefault ? 1 : 0,
            input.notes.trim(),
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
    serviceStatus?: WorkstationServiceStatus
  ): Promise<void> {
    await this.writeQueue.enqueue(() => {
      if (serviceStatus) {
        this.db
          .prepare(
            `UPDATE workstations
             SET last_status = ?, last_latency_ms = ?, last_checked_at = ?, service_status = ?
             WHERE id = ?`
          )
          .run(status, latencyMs, checkedAt, serviceStatus, id);
      } else {
        this.db
          .prepare(
            `UPDATE workstations
             SET last_status = ?, last_latency_ms = ?, last_checked_at = ?
             WHERE id = ?`
          )
          .run(status, latencyMs, checkedAt, id);
      }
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
      gpuModel: String(r.gpu_model ?? 'RTX 5090 32GB'),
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
