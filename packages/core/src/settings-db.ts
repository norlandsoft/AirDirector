import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_CLI_PROVIDERS,
  AgentCliSettingsPatchSchema,
  AgentCliSettingsSchema,
  DEFAULT_AGENT_ADAPTERS,
  DEFAULT_VIDEO_TYPE_GUIDANCE,
  DisplaySettingsSchema,
  PROMPT_WORK_ITEM_CATALOG,
  PromptSettingsActionSchema,
  PromptTemplateSettingsSchema,
  WorkstationInputSchema,
  WorkstationSecuritySettingsSchema,
  createDefaultAgentCliSettings,
  createDefaultPromptSettings,
  inferWorkstationProvider,
  makePromptOverrideKey,
  parsePromptTemplateSettings,
  type AgentCliSettings,
  type AgentCliSettingsPatch,
  type DisplaySettings,
  type PromptSettingsAction,
  type PromptTemplateSettings,
  type TaskKind,
  type TaskPriority,
  type TaskProgress,
  type TaskStatus,
  type TelaMode,
  type WorkstationInput,
  type WorkstationProvider,
  type WorkstationRecord,
  type WorkstationSecuritySettings,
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
    base_url                TEXT NOT NULL DEFAULT '',
    agent_url               TEXT NOT NULL DEFAULT '',
    use_agent_bridge        INTEGER NOT NULL DEFAULT 1 CHECK (use_agent_bridge IN (0, 1)),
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

CREATE TABLE IF NOT EXISTS task_history (
    task_id         TEXT PRIMARY KEY,
    kind            TEXT NOT NULL,
    project_id      TEXT,
    shot_id         TEXT,
    scope           TEXT,
    workstation_id  TEXT,
    priority        TEXT NOT NULL DEFAULT 'interactive',
    label           TEXT NOT NULL,
    percent         INTEGER NOT NULL DEFAULT 0,
    step            INTEGER,
    max_steps       INTEGER,
    status          TEXT NOT NULL,
    message         TEXT,
    error           TEXT,
    result_summary  TEXT,
    created_at      TEXT NOT NULL,
    started_at      TEXT,
    updated_at      TEXT NOT NULL,
    finished_at     TEXT,
    duration_ms     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_task_history_created ON task_history(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_history_status ON task_history(status);
`;

const WORKSTATION_V2_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'agent_url', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'use_agent_bridge', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  { name: 'tela_url', ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: 'tela_mode', ddl: "TEXT NOT NULL DEFAULT 'embedded'" },
  { name: 'gpu_model', ddl: "TEXT NOT NULL DEFAULT 'RTX 5090 32GB'" },
  { name: 'hourly_rate_cny', ddl: 'REAL NOT NULL DEFAULT 0.0' },
  { name: 'max_concurrent_per_node', ddl: 'INTEGER NOT NULL DEFAULT 1' },
  { name: 'service_status', ddl: "TEXT NOT NULL DEFAULT 'unknown'" },
];

const DISPLAY_SETTINGS_KEY = 'display';
const WORKSTATION_SECURITY_SETTINGS_KEY = 'workstation_security';
const LEGACY_AGENT_CLI_NAMES: Record<(typeof AGENT_CLI_PROVIDERS)[number], readonly string[]> = {
  dsh: ['DSH CLI', 'DSH'],
  antigravity: ['Antigravity CLI'],
  codex: ['Codex CLI'],
};

const AGENT_CLI_SETTINGS_KEY = 'agent_cli';
const PROMPT_TEMPLATES_SETTINGS_KEY = 'prompt_templates';

const SELECT_WORKSTATION_COLUMNS = `
  id, name, provider, service_type, base_url, agent_url, use_agent_bridge, tela_url, tela_mode,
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
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(3, now);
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

  getWorkstationSecuritySettings(): WorkstationSecuritySettings {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(WORKSTATION_SECURITY_SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) {
      return WorkstationSecuritySettingsSchema.parse({});
    }
    try {
      return WorkstationSecuritySettingsSchema.parse(JSON.parse(row.value_json));
    } catch {
      return WorkstationSecuritySettingsSchema.parse({});
    }
  }

  async setWorkstationSecuritySettings(
    patch: Partial<WorkstationSecuritySettings>
  ): Promise<WorkstationSecuritySettings> {
    return this.writeQueue.enqueue(() => {
      const current = this.getWorkstationSecuritySettings();
      const next = WorkstationSecuritySettingsSchema.parse({ ...current, ...patch });
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(WORKSTATION_SECURITY_SETTINGS_KEY, JSON.stringify(next), now);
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

  getPromptSettings(): PromptTemplateSettings {
    const defaults = createDefaultPromptSettings();
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(PROMPT_TEMPLATES_SETTINGS_KEY) as { value_json: string } | undefined;
    if (!row) {
      return defaults;
    }
    try {
      return parsePromptTemplateSettings(JSON.parse(row.value_json));
    } catch {
      return defaults;
    }
  }

  async updatePromptSettings(rawAction: PromptSettingsAction): Promise<PromptTemplateSettings> {
    const action = PromptSettingsActionSchema.parse(rawAction);
    return this.writeQueue.enqueue(() => {
      const current = this.getPromptSettings();
      const now = new Date().toISOString();
      let next: PromptTemplateSettings = {
        version: current.version,
        overrides: { ...current.overrides },
        videoTypeGuidance: { ...current.videoTypeGuidance },
        agentAdapters: { ...current.agentAdapters },
      };

      switch (action.action) {
        case 'set_override': {
          const key = makePromptOverrideKey(
            action.workItemId,
            action.videoType,
            action.agentId
          );
          const isBuiltInDefaultScope =
            action.videoType === 'default' &&
            action.agentId === 'default' &&
            action.template === PROMPT_WORK_ITEM_CATALOG[action.workItemId].defaultTemplate;
          if (isBuiltInDefaultScope) {
            delete next.overrides[key];
          } else {
            next.overrides[key] = {
              workItemId: action.workItemId,
              videoType: action.videoType,
              agentId: action.agentId,
              template: action.template,
              updatedAt: now,
            };
          }
          break;
        }
        case 'delete_override': {
          const key = makePromptOverrideKey(
            action.workItemId,
            action.videoType,
            action.agentId
          );
          delete next.overrides[key];
          break;
        }
        case 'set_video_type_guidance': {
          const def = DEFAULT_VIDEO_TYPE_GUIDANCE[action.videoType];
          const existing = next.videoTypeGuidance[action.videoType] ?? {};
          const merged = { ...existing, ...action.patch };
          const cleaned: Partial<typeof def> = {};
          if (
            merged.assetGuidance !== undefined &&
            merged.assetGuidance.trim() !== def.assetGuidance.trim()
          ) {
            cleaned.assetGuidance = merged.assetGuidance;
          }
          if (
            merged.videoGuidance !== undefined &&
            merged.videoGuidance.trim() !== def.videoGuidance.trim()
          ) {
            cleaned.videoGuidance = merged.videoGuidance;
          }
          if (
            merged.scriptGuidance !== undefined &&
            merged.scriptGuidance.trim() !== def.scriptGuidance.trim()
          ) {
            cleaned.scriptGuidance = merged.scriptGuidance;
          }
          if (Object.keys(cleaned).length === 0) {
            delete next.videoTypeGuidance[action.videoType];
          } else {
            next.videoTypeGuidance[action.videoType] = cleaned;
          }
          break;
        }
        case 'reset_video_type_guidance': {
          delete next.videoTypeGuidance[action.videoType];
          break;
        }
        case 'set_agent_adapter': {
          const def = DEFAULT_AGENT_ADAPTERS[action.agentId];
          if (action.adapter.trim() === def.trim()) {
            delete next.agentAdapters[action.agentId];
          } else {
            next.agentAdapters[action.agentId] = action.adapter;
          }
          break;
        }
        case 'reset_agent_adapter': {
          delete next.agentAdapters[action.agentId];
          break;
        }
        case 'reset_all': {
          next = createDefaultPromptSettings();
          break;
        }
      }

      const validated = PromptTemplateSettingsSchema.parse(next);
      this.db
        .prepare(
          `INSERT INTO app_settings (key, value_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
        .run(PROMPT_TEMPLATES_SETTINGS_KEY, JSON.stringify(validated), now);
      return validated;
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
      const resolvedUseAgentBridge =
        rawInput.useAgentBridge !== undefined
          ? rawInput.useAgentBridge
          : (existing?.useAgentBridge ?? (normalizedAgent ? true : false));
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
                 agent_url = ?, use_agent_bridge = ?, tela_url = ?, tela_mode = ?, gpu_model = ?,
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
            resolvedUseAgentBridge ? 1 : 0,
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
              id, name, provider, service_type, base_url, agent_url, use_agent_bridge, tela_url, tela_mode,
              gpu_model, hourly_rate_cny, max_concurrent_per_node, service_status,
              ssh_host, ssh_port, auth_token, enabled, is_default, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.name.trim(),
            inferredProvider,
            resolvedServiceType,
            normalizedBase,
            normalizedAgent,
            resolvedUseAgentBridge ? 1 : 0,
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

  async upsertTaskHistory(task: TaskProgress, maxRows = 500): Promise<void> {
    const safeMax = Math.max(20, Math.min(2000, Math.floor(maxRows)));
    await this.writeQueue.enqueue(() => {
      this.db
        .prepare(
          `INSERT INTO task_history (
            task_id, kind, project_id, shot_id, scope, workstation_id, priority,
            label, percent, step, max_steps, status, message, error, result_summary,
            created_at, started_at, updated_at, finished_at, duration_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(task_id) DO UPDATE SET
            kind = excluded.kind,
            project_id = excluded.project_id,
            shot_id = excluded.shot_id,
            scope = excluded.scope,
            workstation_id = excluded.workstation_id,
            priority = excluded.priority,
            label = excluded.label,
            percent = excluded.percent,
            step = excluded.step,
            max_steps = excluded.max_steps,
            status = excluded.status,
            message = excluded.message,
            error = excluded.error,
            result_summary = excluded.result_summary,
            started_at = COALESCE(excluded.started_at, task_history.started_at),
            updated_at = excluded.updated_at,
            finished_at = COALESCE(excluded.finished_at, task_history.finished_at),
            duration_ms = COALESCE(excluded.duration_ms, task_history.duration_ms)`
        )
        .run(
          task.taskId,
          task.kind,
          task.projectId ?? null,
          task.shotId ?? null,
          task.scope ?? null,
          task.workstationId ?? null,
          task.priority,
          task.label,
          Math.max(0, Math.min(100, Math.round(task.percent))),
          task.step ?? null,
          task.maxSteps ?? null,
          task.status,
          task.message ?? null,
          task.error ?? null,
          task.resultSummary ?? null,
          task.createdAt,
          task.startedAt ?? null,
          task.updatedAt,
          task.finishedAt ?? null,
          task.durationMs ?? null
        );

      // Keep persisted finished history bounded
      this.db
        .prepare(
          `DELETE FROM task_history
           WHERE status IN ('completed', 'failed', 'cancelled')
             AND task_id NOT IN (
               SELECT task_id FROM task_history
               WHERE status IN ('completed', 'failed', 'cancelled')
               ORDER BY COALESCE(finished_at, updated_at, created_at) DESC
               LIMIT ?
             )`
        )
        .run(safeMax);
    });
  }

  async markOrphanedTasksInterrupted(): Promise<number> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const res = this.db
        .prepare(
          `UPDATE task_history
           SET status = 'cancelled',
               message = '应用重启前未完成，已自动中止',
               updated_at = ?,
               finished_at = COALESCE(finished_at, ?)
           WHERE status IN ('queued', 'running')`
        )
        .run(now, now) as { changes?: number };
      return Number(res?.changes ?? 0);
    });
  }

  listTaskHistory(limit = 200): TaskProgress[] {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT task_id, kind, project_id, shot_id, scope, workstation_id, priority,
                label, percent, step, max_steps, status, message, error, result_summary,
                created_at, started_at, updated_at, finished_at, duration_ms
         FROM task_history
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      taskId: String(r.task_id),
      kind: String(r.kind) as TaskKind,
      projectId: r.project_id ? String(r.project_id) : null,
      ...(r.shot_id ? { shotId: String(r.shot_id) } : {}),
      ...(r.scope === 'global' || r.scope === 'project' ? { scope: r.scope } : {}),
      ...(r.workstation_id ? { workstationId: String(r.workstation_id) } : {}),
      priority: String(r.priority || 'interactive') as TaskPriority,
      label: String(r.label),
      percent: Number(r.percent ?? 0),
      ...(r.step !== null && r.step !== undefined ? { step: Number(r.step) } : {}),
      ...(r.max_steps !== null && r.max_steps !== undefined
        ? { maxSteps: Number(r.max_steps) }
        : {}),
      status: String(r.status) as TaskStatus,
      ...(r.message ? { message: String(r.message) } : {}),
      ...(r.error ? { error: String(r.error) } : {}),
      ...(r.result_summary ? { resultSummary: String(r.result_summary) } : {}),
      createdAt: String(r.created_at),
      ...(r.started_at ? { startedAt: String(r.started_at) } : {}),
      updatedAt: String(r.updated_at),
      ...(r.finished_at ? { finishedAt: String(r.finished_at) } : {}),
      ...(r.duration_ms !== null && r.duration_ms !== undefined
        ? { durationMs: Number(r.duration_ms) }
        : {}),
    }));
  }

  async deleteTaskHistory(taskId: string): Promise<boolean> {
    return this.writeQueue.enqueue(() => {
      const res = this.db
        .prepare(
          `DELETE FROM task_history
           WHERE task_id = ? AND status IN ('completed', 'failed', 'cancelled')`
        )
        .run(taskId) as { changes?: number };
      return Number(res?.changes ?? 0) > 0;
    });
  }

  async clearFinishedTaskHistory(): Promise<number> {
    return this.writeQueue.enqueue(() => {
      const res = this.db
        .prepare(`DELETE FROM task_history WHERE status IN ('completed', 'failed', 'cancelled')`)
        .run() as { changes?: number };
      return Number(res?.changes ?? 0);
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
      baseUrl: String(r.base_url ?? ''),
      agentUrl: String(r.agent_url ?? ''),
      useAgentBridge:
        r.use_agent_bridge === null || r.use_agent_bridge === undefined
          ? Boolean(r.agent_url)
          : Number(r.use_agent_bridge) === 1,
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
