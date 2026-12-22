import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DisplaySettingsSchema,
  WorkstationInputSchema,
  type DisplaySettings,
  type WorkstationInput,
  type WorkstationProvider,
  type WorkstationRecord,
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
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    provider        TEXT NOT NULL CHECK (provider IN ('autodl', 'runpod', 'local', 'custom')),
    service_type    TEXT NOT NULL CHECK (service_type IN ('comfyui', 'tela', 'custom')),
    base_url        TEXT NOT NULL,
    ssh_host        TEXT NOT NULL DEFAULT '',
    ssh_port        INTEGER,
    auth_token      TEXT NOT NULL DEFAULT '',
    enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    is_default      INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    notes           TEXT NOT NULL DEFAULT '',
    last_status     TEXT NOT NULL DEFAULT 'unknown' CHECK (last_status IN ('unknown', 'online', 'offline')),
    last_latency_ms INTEGER,
    last_checked_at TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);
`;

const DISPLAY_SETTINGS_KEY = 'display';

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
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(1, now);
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
        `SELECT id, name, provider, service_type, base_url, ssh_host, ssh_port,
                auth_token, enabled, is_default, notes,
                last_status, last_latency_ms, last_checked_at, created_at, updated_at
         FROM workstations
         ORDER BY is_default DESC, updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapWorkstation(r));
  }

  getWorkstation(id: string): WorkstationRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, name, provider, service_type, base_url, ssh_host, ssh_port,
                auth_token, enabled, is_default, notes,
                last_status, last_latency_ms, last_checked_at, created_at, updated_at
         FROM workstations WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapWorkstation(row) : null;
  }

  async upsertWorkstation(rawInput: WorkstationInput): Promise<WorkstationRecord> {
    const input = WorkstationInputSchema.parse(rawInput);
    const id = input.id ?? `ws-${crypto.randomUUID().slice(0, 8)}`;
    const normalizedUrl = input.baseUrl.replace(/\/+$/, '');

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
             SET name = ?, provider = ?, service_type = ?, base_url = ?, ssh_host = ?,
                 ssh_port = ?, auth_token = ?, enabled = ?, is_default = ?, notes = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            input.name.trim(),
            input.provider,
            input.serviceType,
            normalizedUrl,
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
              id, name, provider, service_type, base_url, ssh_host, ssh_port,
              auth_token, enabled, is_default, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.name.trim(),
            input.provider,
            input.serviceType,
            normalizedUrl,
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
    checkedAt: string
  ): Promise<void> {
    await this.writeQueue.enqueue(() => {
      this.db
        .prepare(
          `UPDATE workstations
           SET last_status = ?, last_latency_ms = ?, last_checked_at = ?
           WHERE id = ?`
        )
        .run(status, latencyMs, checkedAt, id);
    });
  }

  async deleteWorkstation(id: string): Promise<void> {
    await this.writeQueue.enqueue(() => {
      this.db.prepare('DELETE FROM workstations WHERE id = ?').run(id);
    });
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
