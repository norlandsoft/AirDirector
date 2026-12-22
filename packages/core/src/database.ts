import { createRequire } from 'node:module';
import type {
  AssetCategory,
  CacheStatus,
  ChapterRecord,
  EngineTier,
  LinkRecord,
  ShotRecord,
  ShotStatus,
  TakeRecord,
} from '@airdirector/shared';
import { RelativePathGuard } from './path-guard.js';

export interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface SqliteConnection {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

const require = createRequire(import.meta.url);

export function openSqlite(dbPath: string): SqliteConnection {
  try {
    const BetterSqlite3 = require('better-sqlite3') as new (path: string) => {
      exec(sql: string): void;
      pragma(source: string): unknown;
      prepare(sql: string): SqliteStatement;
      close(): void;
    };
    const conn = new BetterSqlite3(dbPath);
    return {
      exec: (sql) => conn.exec(sql),
      prepare: (sql) => conn.prepare(sql),
      close: () => conn.close(),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // When unit tests run under Node 22+/26 while better-sqlite3 is compiled for Electron ABI 132,
    // fall back to built-in `node:sqlite` via runtime require (never a static ESM import,
    // so Electron 34 / Node 20 does not throw ERR_UNKNOWN_BUILTIN_MODULE).
    if (msg.includes('NODE_MODULE_VERSION') || msg.includes('MODULE_NOT_FOUND')) {
      const nodeSqlite = require('node:sqlite') as {
        DatabaseSync: new (path: string) => SqliteConnection;
      };
      return new nodeSqlite.DatabaseSync(dbPath);
    }
    throw err;
  }
}

/**
 * Serializes all async write operations for a single SQLite database
 * so WAL writes never collide under concurrent tasks.
 */
export class SerialWriteQueue {
  private chain: Promise<unknown> = Promise.resolve();

  enqueue<T>(task: () => T | Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async flush(): Promise<void> {
    await this.chain;
  }
}

const PROJECT_SCHEMA_V1 = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS chapters (
    id              TEXT PRIMARY KEY,
    code            TEXT NOT NULL UNIQUE,
    title           TEXT NOT NULL,
    sort_order      INTEGER NOT NULL,
    cache_status    TEXT NOT NULL DEFAULT 'reencode' CHECK (cache_status IN ('cached', 'reencode')),
    cache_rel_path  TEXT CHECK (cache_rel_path IS NULL OR (cache_rel_path NOT LIKE '/%' AND cache_rel_path NOT LIKE '%..%')),
    cache_hash      TEXT,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shots (
    id                TEXT PRIMARY KEY,
    chapter_id        TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    shot_no           INTEGER NOT NULL,
    title             TEXT,
    status            TEXT NOT NULL DEFAULT 'gap'
                      CHECK (status IN ('gap', 'previz', 'keyframe', 'draft', 'reviewing', 'master', 'approved', 'archived')),
    approved_take_id  TEXT,
    in_ms             INTEGER NOT NULL DEFAULT 0,
    out_ms            INTEGER,
    asr_start_ms      INTEGER,
    asr_end_ms        INTEGER,
    fail_streak       INTEGER NOT NULL DEFAULT 0,
    sort_order        INTEGER NOT NULL,
    updated_at        TEXT NOT NULL,
    UNIQUE(chapter_id, shot_no)
);

CREATE TABLE IF NOT EXISTS takes (
    id              TEXT PRIMARY KEY,
    shot_id         TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    version         TEXT NOT NULL,
    engine          TEXT NOT NULL,
    tier            TEXT NOT NULL,
    prompt          TEXT,
    context_ir      TEXT,
    params_json     TEXT NOT NULL DEFAULT '{}',
    recipe_hash     TEXT,
    file_rel_path   TEXT NOT NULL CHECK (file_rel_path NOT LIKE '/%' AND file_rel_path NOT LIKE '%..%'),
    file_sha256     TEXT NOT NULL,
    proxy_rel_path  TEXT CHECK (proxy_rel_path IS NULL OR (proxy_rel_path NOT LIKE '/%' AND proxy_rel_path NOT LIKE '%..%')),
    duration_ms     INTEGER,
    width           INTEGER,
    height          INTEGER,
    fps             REAL,
    is_pruned       INTEGER NOT NULL DEFAULT 0 CHECK (is_pruned IN (0, 1)),
    cost_cny        REAL NOT NULL DEFAULT 0.0,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
    id                TEXT PRIMARY KEY,
    shot_id           TEXT REFERENCES shots(id) ON DELETE CASCADE,
    asset_sha256      TEXT NOT NULL,
    asset_category    TEXT NOT NULL,
    hint_rel_path     TEXT NOT NULL CHECK (hint_rel_path NOT LIKE '/%' AND hint_rel_path NOT LIKE '%..%'),
    snapshot_rel_path TEXT CHECK (snapshot_rel_path IS NULL OR (snapshot_rel_path NOT LIKE '/%' AND snapshot_rel_path NOT LIKE '%..%')),
    created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cost_ledger (
    id          TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL,
    session_id  TEXT NOT NULL,
    engine      TEXT NOT NULL,
    shot_id     TEXT REFERENCES shots(id) ON DELETE SET NULL,
    take_id     TEXT REFERENCES takes(id) ON DELETE SET NULL,
    amount_cny  REAL NOT NULL DEFAULT 0.0,
    cache_hit   INTEGER NOT NULL DEFAULT 0 CHECK (cache_hit IN (0, 1)),
    note        TEXT
);

CREATE TABLE IF NOT EXISTS asr_segments (
    id          TEXT PRIMARY KEY,
    chapter_id  TEXT REFERENCES chapters(id) ON DELETE SET NULL,
    start_ms    INTEGER NOT NULL,
    end_ms      INTEGER NOT NULL,
    text        TEXT NOT NULL,
    speaker     TEXT
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shots_chapter ON shots(chapter_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_takes_shot ON takes(shot_id, created_at);
CREATE INDEX IF NOT EXISTS idx_takes_recipe_hash ON takes(recipe_hash);
CREATE INDEX IF NOT EXISTS idx_takes_file_sha256 ON takes(file_sha256);
CREATE INDEX IF NOT EXISTS idx_links_sha256 ON links(asset_sha256);
CREATE INDEX IF NOT EXISTS idx_cost_ledger_date ON cost_ledger(created_at);
`;

const LIBRARY_SCHEMA_V1 = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS assets (
    sha256          TEXT PRIMARY KEY,
    category        TEXT NOT NULL CHECK (category IN ('characters', 'locations', 'luts', 'audio', 'godot_rigs', 'broll_archive')),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    file_size_bytes INTEGER NOT NULL,
    mime_type       TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    integrity_state TEXT NOT NULL DEFAULT 'ok' CHECK (integrity_state IN ('ok', 'missing', 'corrupted')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_tags (
    asset_sha256 TEXT NOT NULL REFERENCES assets(sha256) ON DELETE CASCADE,
    tag          TEXT NOT NULL,
    PRIMARY KEY (asset_sha256, tag)
);

CREATE TABLE IF NOT EXISTS project_refs (
    asset_sha256  TEXT NOT NULL REFERENCES assets(sha256) ON DELETE CASCADE,
    project_id    TEXT NOT NULL,
    project_title TEXT NOT NULL,
    last_seen_at  TEXT NOT NULL,
    PRIMARY KEY (asset_sha256, project_id)
);

CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    applied_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assets_category ON assets(category);
CREATE INDEX IF NOT EXISTS idx_asset_tags_tag ON asset_tags(tag);
`;

export interface CheckpointResult {
  busy: number;
  log: number;
  checkpointed: number;
}

export class ProjectDB {
  private readonly db: SqliteConnection;
  private readonly writeQueue = new SerialWriteQueue();

  constructor(readonly dbPath: string) {
    this.db = openSqlite(dbPath);
    this.db.exec(PROJECT_SCHEMA_V1);
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(1, now);
  }

  getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .get() as { version: number | null } | undefined;
    return row?.version ?? 0;
  }

  async createChapter(input: {
    id: string;
    code: string;
    title: string;
    sortOrder: number;
  }): Promise<ChapterRecord> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO chapters (id, code, title, sort_order, cache_status, updated_at)
           VALUES (?, ?, ?, ?, 'reencode', ?)`
        )
        .run(input.id, input.code, input.title, input.sortOrder, now);
      return {
        id: input.id,
        code: input.code,
        title: input.title,
        sortOrder: input.sortOrder,
        cacheStatus: 'reencode',
        cacheRelPath: null,
        cacheHash: null,
        updatedAt: now,
      };
    });
  }

  listChapters(): ChapterRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, code, title, sort_order, cache_status, cache_rel_path, cache_hash, updated_at
         FROM chapters ORDER BY sort_order ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      title: String(r.title),
      sortOrder: Number(r.sort_order),
      cacheStatus: r.cache_status as CacheStatus,
      cacheRelPath: r.cache_rel_path ? String(r.cache_rel_path) : null,
      cacheHash: r.cache_hash ? String(r.cache_hash) : null,
      updatedAt: String(r.updated_at),
    }));
  }

  async createShot(input: {
    id: string;
    chapterId: string;
    shotNo: number;
    title?: string | null;
    status?: ShotStatus;
    sortOrder: number;
  }): Promise<ShotRecord> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const status = input.status ?? 'gap';
      this.db
        .prepare(
          `INSERT INTO shots (id, chapter_id, shot_no, title, status, sort_order, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(input.id, input.chapterId, input.shotNo, input.title ?? null, status, input.sortOrder, now);
      return {
        id: input.id,
        chapterId: input.chapterId,
        shotNo: input.shotNo,
        title: input.title ?? null,
        status,
        approvedTakeId: null,
        inMs: 0,
        outMs: null,
        asrStartMs: null,
        asrEndMs: null,
        failStreak: 0,
        sortOrder: input.sortOrder,
        updatedAt: now,
      };
    });
  }

  listShotsByChapter(chapterId: string): ShotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, chapter_id, shot_no, title, status, approved_take_id, in_ms, out_ms,
                asr_start_ms, asr_end_ms, fail_streak, sort_order, updated_at
         FROM shots WHERE chapter_id = ? ORDER BY sort_order ASC`
      )
      .all(chapterId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      chapterId: String(r.chapter_id),
      shotNo: Number(r.shot_no),
      title: r.title ? String(r.title) : null,
      status: r.status as ShotStatus,
      approvedTakeId: r.approved_take_id ? String(r.approved_take_id) : null,
      inMs: Number(r.in_ms),
      outMs: r.out_ms === null ? null : Number(r.out_ms),
      asrStartMs: r.asr_start_ms === null ? null : Number(r.asr_start_ms),
      asrEndMs: r.asr_end_ms === null ? null : Number(r.asr_end_ms),
      failStreak: Number(r.fail_streak),
      sortOrder: Number(r.sort_order),
      updatedAt: String(r.updated_at),
    }));
  }

  async addTake(input: {
    id: string;
    shotId: string;
    version: string;
    engine: string;
    tier: EngineTier;
    prompt?: string | null;
    contextIr?: string | null;
    paramsJson?: string;
    recipeHash?: string | null;
    fileRelPath: string;
    fileSha256: string;
    proxyRelPath?: string | null;
    costCny?: number;
  }): Promise<TakeRecord> {
    const safeFileRel = RelativePathGuard.assertValidRelPath(input.fileRelPath);
    const safeProxyRel = input.proxyRelPath
      ? RelativePathGuard.assertValidRelPath(input.proxyRelPath)
      : null;

    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const paramsJson = input.paramsJson ?? '{}';
      const costCny = input.costCny ?? 0;
      this.db
        .prepare(
          `INSERT INTO takes (
            id, shot_id, version, engine, tier, prompt, context_ir, params_json,
            recipe_hash, file_rel_path, file_sha256, proxy_rel_path, cost_cny, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          input.shotId,
          input.version,
          input.engine,
          input.tier,
          input.prompt ?? null,
          input.contextIr ?? null,
          paramsJson,
          input.recipeHash ?? null,
          safeFileRel,
          input.fileSha256,
          safeProxyRel,
          costCny,
          now
        );
      return {
        id: input.id,
        shotId: input.shotId,
        version: input.version,
        engine: input.engine,
        tier: input.tier,
        prompt: input.prompt ?? null,
        contextIr: input.contextIr ?? null,
        paramsJson,
        recipeHash: input.recipeHash ?? null,
        fileRelPath: safeFileRel,
        fileSha256: input.fileSha256,
        proxyRelPath: safeProxyRel,
        durationMs: null,
        width: null,
        height: null,
        fps: null,
        isPruned: false,
        costCny,
        createdAt: now,
      };
    });
  }

  findTakeByRecipeHash(
    recipeHash: string
  ): { id: string; fileRelPath: string; fileSha256: string } | null {
    const row = this.db
      .prepare(
        `SELECT id, file_rel_path, file_sha256
         FROM takes WHERE recipe_hash = ? AND is_pruned = 0 LIMIT 1`
      )
      .get(recipeHash) as { id: string; file_rel_path: string; file_sha256: string } | undefined;
    if (!row) return null;
    return {
      id: row.id,
      fileRelPath: row.file_rel_path,
      fileSha256: row.file_sha256,
    };
  }

  async addLink(input: {
    id: string;
    shotId?: string | null;
    assetSha256: string;
    assetCategory: AssetCategory;
    hintRelPath: string;
    snapshotRelPath?: string | null;
  }): Promise<LinkRecord> {
    const safeHint = RelativePathGuard.assertValidRelPath(input.hintRelPath);
    const safeSnap = input.snapshotRelPath
      ? RelativePathGuard.assertValidRelPath(input.snapshotRelPath)
      : null;

    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO links (id, shot_id, asset_sha256, asset_category, hint_rel_path, snapshot_rel_path, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          input.shotId ?? null,
          input.assetSha256,
          input.assetCategory,
          safeHint,
          safeSnap,
          now
        );
      return {
        id: input.id,
        shotId: input.shotId ?? null,
        assetSha256: input.assetSha256,
        assetCategory: input.assetCategory,
        hintRelPath: safeHint,
        snapshotRelPath: safeSnap,
        createdAt: now,
      };
    });
  }

  listLinks(): LinkRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, shot_id, asset_sha256, asset_category, hint_rel_path, snapshot_rel_path, created_at
         FROM links ORDER BY created_at ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      shotId: r.shot_id ? String(r.shot_id) : null,
      assetSha256: String(r.asset_sha256),
      assetCategory: r.asset_category as AssetCategory,
      hintRelPath: String(r.hint_rel_path),
      snapshotRelPath: r.snapshot_rel_path ? String(r.snapshot_rel_path) : null,
      createdAt: String(r.created_at),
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
}

export class LibraryDB {
  private readonly db: SqliteConnection;
  private readonly writeQueue = new SerialWriteQueue();

  constructor(readonly dbPath: string) {
    this.db = openSqlite(dbPath);
    this.db.exec(LIBRARY_SCHEMA_V1);
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(1, now);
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
}
