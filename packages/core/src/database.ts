import { createRequire } from 'node:module';
import {
  ChapterStorylineDocSchema,
  SceneAnchorPackSchema,
  sanitizeStorylineSvg,
  type AsrSegmentRecord,
  type AssetCategory,
  type AssetIntegrityState,
  type AssetProjectRef,
  type CacheStatus,
  type ChapterRecord,
  type ChapterStorylineDoc,
  type EngineTier,
  type GlobalAssetCategory,
  type GlobalAssetRecord,
  type LinkRecord,
  type ProjectAssetCategory,
  type SceneAnchorPack,
  type ShotBriefMeta,
  type ShootMode,
  type ShotFrameRecord,
  type ShotFrameSlot,
  type ShotRecord,
  type ShotStatus,
  type StoryboardImportPayload,
  type StoryboardImportResult,
  type TakeRecord,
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

const PROJECT_SCHEMA_V2 = `
CREATE TABLE IF NOT EXISTS project_assets (
    id              TEXT PRIMARY KEY,
    sha256          TEXT NOT NULL,
    category        TEXT NOT NULL CHECK (LENGTH(category) > 0),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    file_size_bytes INTEGER NOT NULL,
    mime_type       TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    integrity_state TEXT NOT NULL DEFAULT 'ok' CHECK (integrity_state IN ('ok', 'missing', 'corrupted')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_asset_tags (
    asset_id TEXT NOT NULL REFERENCES project_assets(id) ON DELETE CASCADE,
    tag      TEXT NOT NULL,
    PRIMARY KEY (asset_id, tag)
);

CREATE INDEX IF NOT EXISTS idx_project_assets_category ON project_assets(category);
CREATE INDEX IF NOT EXISTS idx_project_assets_sha256 ON project_assets(sha256);
CREATE INDEX IF NOT EXISTS idx_project_asset_tags_tag ON project_asset_tags(tag);
`;

const PROJECT_SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS shot_frames (
    id              TEXT PRIMARY KEY,
    chapter_id      TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    shot_id         TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    slot            TEXT NOT NULL CHECK (slot IN ('scene_ref', 'start', 'end')),
    rel_path        TEXT NOT NULL CHECK (rel_path LIKE '02_frames/%' AND rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    sha256          TEXT NOT NULL,
    seed            INTEGER NOT NULL DEFAULT 0,
    width           INTEGER,
    height          INTEGER,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    mime_type       TEXT NOT NULL DEFAULT 'image/png',
    engine          TEXT NOT NULL DEFAULT 'tela',
    prompt          TEXT NOT NULL DEFAULT '',
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shot_frames_scene_shot ON shot_frames(chapter_id, shot_id, slot, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shot_frames_sha256 ON shot_frames(sha256);
`;

const PROJECT_MIGRATION_V4_SHOT_FRAMES = `
PRAGMA foreign_keys = OFF;
BEGIN TRANSACTION;
CREATE TABLE shot_frames_v4 (
    id              TEXT PRIMARY KEY,
    chapter_id      TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    shot_id         TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
    slot            TEXT NOT NULL CHECK (slot IN ('scene_ref', 'start', 'end')),
    rel_path        TEXT NOT NULL CHECK (rel_path LIKE '02_frames/%' AND rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    sha256          TEXT NOT NULL,
    seed            INTEGER NOT NULL DEFAULT 0,
    width           INTEGER,
    height          INTEGER,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    mime_type       TEXT NOT NULL DEFAULT 'image/png',
    engine          TEXT NOT NULL DEFAULT 'tela',
    prompt          TEXT NOT NULL DEFAULT '',
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL
);
INSERT INTO shot_frames_v4 SELECT * FROM shot_frames;
DROP TABLE shot_frames;
ALTER TABLE shot_frames_v4 RENAME TO shot_frames;
CREATE INDEX IF NOT EXISTS idx_shot_frames_scene_shot ON shot_frames(chapter_id, shot_id, slot, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shot_frames_sha256 ON shot_frames(sha256);
COMMIT;
PRAGMA foreign_keys = ON;
`;

const LIBRARY_SCHEMA_V1 = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS assets (
    sha256          TEXT PRIMARY KEY,
    category        TEXT NOT NULL CHECK (LENGTH(category) > 0),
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

const LIBRARY_MIGRATION_V2 = `
PRAGMA foreign_keys = OFF;
BEGIN TRANSACTION;
CREATE TABLE assets_v2 (
    sha256          TEXT PRIMARY KEY,
    category        TEXT NOT NULL CHECK (LENGTH(category) > 0),
    title           TEXT NOT NULL,
    rel_path        TEXT NOT NULL CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%'),
    file_size_bytes INTEGER NOT NULL,
    mime_type       TEXT NOT NULL,
    metadata_json   TEXT NOT NULL DEFAULT '{}',
    integrity_state TEXT NOT NULL DEFAULT 'ok' CHECK (integrity_state IN ('ok', 'missing', 'corrupted')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
INSERT INTO assets_v2 SELECT * FROM assets;
DROP TABLE assets;
ALTER TABLE assets_v2 RENAME TO assets;
CREATE INDEX IF NOT EXISTS idx_assets_category ON assets(category);
COMMIT;
PRAGMA foreign_keys = ON;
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
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(PROJECT_SCHEMA_V1);
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(1, now);
    if (this.getSchemaVersion() < 2) {
      this.db.exec(PROJECT_SCHEMA_V2);
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(2, now);
    }
    if (this.getSchemaVersion() < 3) {
      this.db.exec(PROJECT_SCHEMA_V3);
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(3, now);
    }
    if (this.getSchemaVersion() < 4) {
      this.db.exec(PROJECT_MIGRATION_V4_SHOT_FRAMES);
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(4, now);
    }
    this.ensureShotBriefColumn();
    this.ensureChapterContinuityColumn();
    this.ensureManagedTagsTable();
    this.ensurePromptOptimizationCacheTable();
  }

  private ensureManagedTagsTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS managed_tags (
        tag        TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );
    `);
  }

  private ensurePromptOptimizationCacheTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS prompt_optimization_cache (
        cache_key        TEXT PRIMARY KEY,
        shot_id          TEXT REFERENCES shots(id) ON DELETE CASCADE,
        shoot_mode       TEXT NOT NULL CHECK (shoot_mode IN ('ingredients', 'frames')),
        source_prompt    TEXT NOT NULL,
        optimized_prompt TEXT NOT NULL,
        agent_id         TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prompt_opt_cache_shot
        ON prompt_optimization_cache(shot_id, updated_at DESC);
    `);
  }

  private ensureShotBriefColumn(): void {
    const cols = this.db.prepare('PRAGMA table_info(shots)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'brief_json')) {
      this.db.exec("ALTER TABLE shots ADD COLUMN brief_json TEXT NOT NULL DEFAULT '{}'");
    }
  }

  private ensureChapterContinuityColumn(): void {
    const cols = this.db.prepare('PRAGMA table_info(chapters)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'continuity_note')) {
      this.db.exec("ALTER TABLE chapters ADD COLUMN continuity_note TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.some((c) => c.name === 'source_unit_id')) {
      this.db.exec('ALTER TABLE chapters ADD COLUMN source_unit_id TEXT');
    }
    if (!cols.some((c) => c.name === 'source_unit_title')) {
      this.db.exec('ALTER TABLE chapters ADD COLUMN source_unit_title TEXT');
    }
    if (!cols.some((c) => c.name === 'storyline_json')) {
      this.db.exec("ALTER TABLE chapters ADD COLUMN storyline_json TEXT NOT NULL DEFAULT ''");
    }
  }

  private parseChapterStoryline(raw: unknown): ChapterStorylineDoc | null {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = JSON.parse(raw);
      const result = ChapterStorylineDocSchema.safeParse(parsed);
      return result.success ? result.data : null;
    } catch {
      return null;
    }
  }

  private parseShotBrief(raw: unknown): ShotBriefMeta | undefined {
    if (typeof raw !== 'string' || !raw.trim() || raw.trim() === '{}') return undefined;
    try {
      const parsed = JSON.parse(raw) as ShotBriefMeta;
      return parsed && typeof parsed === 'object' ? parsed : undefined;
    } catch {
      return undefined;
    }
  }

  private mapShotRow(r: Record<string, unknown>): ShotRecord {
    const brief = this.parseShotBrief(r.brief_json);
    return {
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
      ...(brief ? { brief } : {}),
    };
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
    continuityNote?: string;
  }): Promise<ChapterRecord> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const continuityNote = (input.continuityNote ?? '').trim();
      this.db
        .prepare(
          `INSERT INTO chapters (id, code, title, continuity_note, sort_order, cache_status, updated_at)
           VALUES (?, ?, ?, ?, ?, 'reencode', ?)`
        )
        .run(input.id, input.code, input.title, continuityNote, input.sortOrder, now);
      return {
        id: input.id,
        code: input.code,
        title: input.title,
        continuityNote,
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
        `SELECT id, code, title, continuity_note, source_unit_id, source_unit_title, storyline_json, sort_order, cache_status, cache_rel_path, cache_hash, updated_at
         FROM chapters ORDER BY sort_order ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      title: String(r.title),
      continuityNote: String(r.continuity_note ?? ''),
      sourceUnitId: r.source_unit_id ? String(r.source_unit_id) : null,
      sourceUnitTitle: r.source_unit_title ? String(r.source_unit_title) : null,
      storyline: this.parseChapterStoryline(r.storyline_json),
      sortOrder: Number(r.sort_order),
      cacheStatus: r.cache_status as CacheStatus,
      cacheRelPath: r.cache_rel_path ? String(r.cache_rel_path) : null,
      cacheHash: r.cache_hash ? String(r.cache_hash) : null,
      updatedAt: String(r.updated_at),
    }));
  }

  async updateChapterStoryline(
    chapterId: string,
    storyline: ChapterStorylineDoc | null
  ): Promise<ChapterRecord | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT id FROM chapters WHERE id = ?')
        .get(chapterId) as { id: string } | undefined;
      if (!existing) return null;

      let serialized = '';
      if (storyline !== null) {
        const parsed = ChapterStorylineDocSchema.parse(storyline);
        const sanitizedBeats = parsed.beats.map((beat) => {
          if (beat.imageRelPath) {
            RelativePathGuard.assertValidRelPath(beat.imageRelPath);
          }
          return {
            ...beat,
            sketchSvg: beat.sketchSvg ? sanitizeStorylineSvg(beat.sketchSvg) : '',
          };
        });
        if (parsed.anchorPack) {
          for (const ref of parsed.anchorPack.defaultReferences) {
            RelativePathGuard.assertValidRelPath(ref.relPath);
          }
          const stage = parsed.anchorPack.blenderStage;
          if (stage?.scriptRelPath) RelativePathGuard.assertValidRelPath(stage.scriptRelPath);
          if (stage?.blendRelPath) RelativePathGuard.assertValidRelPath(stage.blendRelPath);
          for (const cam of stage?.cameras ?? []) {
            if (cam.clayRelPath) RelativePathGuard.assertValidRelPath(cam.clayRelPath);
            if (cam.photorealRelPath) RelativePathGuard.assertValidRelPath(cam.photorealRelPath);
          }
        }
        serialized = JSON.stringify({
          ...parsed,
          beats: sanitizedBeats,
        });
      }

      const now = new Date().toISOString();
      this.db
        .prepare('UPDATE chapters SET storyline_json = ?, updated_at = ? WHERE id = ?')
        .run(serialized, now, chapterId);
      return this.listChapters().find((c) => c.id === chapterId) ?? null;
    });
  }

  async updateChapterAnchorPack(
    chapterId: string,
    anchorPack: SceneAnchorPack
  ): Promise<ChapterRecord | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT id, title, storyline_json FROM chapters WHERE id = ?')
        .get(chapterId) as { id: string; title: string; storyline_json?: string } | undefined;
      if (!existing) return null;

      const parsedPack = SceneAnchorPackSchema.parse(anchorPack);
      for (const ref of parsedPack.defaultReferences) {
        RelativePathGuard.assertValidRelPath(ref.relPath);
      }
      if (parsedPack.blenderStage?.scriptRelPath) {
        RelativePathGuard.assertValidRelPath(parsedPack.blenderStage.scriptRelPath);
      }
      if (parsedPack.blenderStage?.blendRelPath) {
        RelativePathGuard.assertValidRelPath(parsedPack.blenderStage.blendRelPath);
      }
      for (const cam of parsedPack.blenderStage?.cameras ?? []) {
        if (cam.clayRelPath) RelativePathGuard.assertValidRelPath(cam.clayRelPath);
        if (cam.photorealRelPath) RelativePathGuard.assertValidRelPath(cam.photorealRelPath);
      }

      const currentStoryline = this.parseChapterStoryline(existing.storyline_json);
      const nextDoc = ChapterStorylineDocSchema.parse(
        currentStoryline
          ? { ...currentStoryline, anchorPack: parsedPack }
          : {
              version: '1.0',
              headline: String(existing.title || '场景锚点包'),
              beats: [],
              anchorPack: parsedPack,
            }
      );

      const now = new Date().toISOString();
      this.db
        .prepare('UPDATE chapters SET storyline_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(nextDoc), now, chapterId);
      return this.listChapters().find((c) => c.id === chapterId) ?? null;
    });
  }

  async updateChapterContinuity(
    chapterId: string,
    continuityNote: string
  ): Promise<ChapterRecord | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT id FROM chapters WHERE id = ?')
        .get(chapterId) as { id: string } | undefined;
      if (!existing) return null;
      const now = new Date().toISOString();
      const cleaned = continuityNote.slice(0, 4000);
      this.db
        .prepare('UPDATE chapters SET continuity_note = ?, updated_at = ? WHERE id = ?')
        .run(cleaned, now, chapterId);
      return this.listChapters().find((c) => c.id === chapterId) ?? null;
    });
  }

  async reorderChapters(orderedIds: string[]): Promise<ChapterRecord[]> {
    return this.writeQueue.enqueue(() => {
      const existing = this.listChapters();
      if (existing.length === 0) return [];
      const existingById = new Map(existing.map((c) => [c.id, c]));
      const nextOrder: string[] = [];
      const seen = new Set<string>();
      for (const id of orderedIds) {
        if (existingById.has(id) && !seen.has(id)) {
          seen.add(id);
          nextOrder.push(id);
        }
      }
      for (const ch of existing) {
        if (!seen.has(ch.id)) {
          seen.add(ch.id);
          nextOrder.push(ch.id);
        }
      }

      const now = new Date().toISOString();
      const stmt = this.db.prepare(
        'UPDATE chapters SET sort_order = ?, updated_at = ? WHERE id = ?'
      );
      this.db.exec('BEGIN TRANSACTION');
      try {
        nextOrder.forEach((id, idx) => {
          stmt.run(idx + 1, now, id);
        });
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      return this.listChapters();
    });
  }

  async deleteChapter(chapterId: string): Promise<boolean> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT id FROM chapters WHERE id = ?')
        .get(chapterId) as { id: string } | undefined;
      if (!existing) return false;

      const now = new Date().toISOString();
      this.db.exec('BEGIN TRANSACTION');
      try {
        this.db.prepare('DELETE FROM chapters WHERE id = ?').run(chapterId);
        const remaining = this.db
          .prepare('SELECT id FROM chapters ORDER BY sort_order ASC')
          .all() as Array<{ id: string }>;
        const updateStmt = this.db.prepare(
          'UPDATE chapters SET sort_order = ?, updated_at = ? WHERE id = ?'
        );
        remaining.forEach((row, idx) => {
          updateStmt.run(idx + 1, now, row.id);
        });
        this.db.exec('COMMIT');
        return true;
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async deleteShot(shotId: string): Promise<boolean> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT id, chapter_id FROM shots WHERE id = ?')
        .get(shotId) as { id: string; chapter_id: string } | undefined;
      if (!existing) return false;

      const now = new Date().toISOString();
      this.db.exec('BEGIN TRANSACTION');
      try {
        this.db.prepare('DELETE FROM shots WHERE id = ?').run(shotId);
        const remaining = this.db
          .prepare('SELECT id FROM shots WHERE chapter_id = ? ORDER BY sort_order ASC, shot_no ASC')
          .all(existing.chapter_id) as Array<{ id: string }>;
        const tempStmt = this.db.prepare('UPDATE shots SET shot_no = ? WHERE id = ?');
        const finalStmt = this.db.prepare(
          'UPDATE shots SET shot_no = ?, sort_order = ?, updated_at = ? WHERE id = ?'
        );
        remaining.forEach((row, idx) => {
          tempStmt.run(-(idx + 1), row.id);
        });
        remaining.forEach((row, idx) => {
          finalStmt.run(idx + 1, idx + 1, now, row.id);
        });
        this.db
          .prepare("UPDATE chapters SET cache_status = 'reencode', updated_at = ? WHERE id = ?")
          .run(now, existing.chapter_id);
        this.db.exec('COMMIT');
        return true;
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async createShot(input: {
    id: string;
    chapterId: string;
    shotNo: number;
    title?: string | null;
    status?: ShotStatus;
    sortOrder: number;
    brief?: ShotBriefMeta;
  }): Promise<ShotRecord> {
    if (input.brief?.sceneRefRelPath) {
      RelativePathGuard.assertShotFrameRelPath(input.brief.sceneRefRelPath);
    }
    if (input.brief?.startFrameRelPath) {
      RelativePathGuard.assertShotFrameRelPath(input.brief.startFrameRelPath);
      if (input.brief.startFrameSource === 'global_link') {
        throw new Error('Shot start frame cannot reference global asset library.');
      }
    }
    if (input.brief?.endFrameRelPath) {
      RelativePathGuard.assertShotFrameRelPath(input.brief.endFrameRelPath);
      if (input.brief.endFrameSource === 'global_link') {
        throw new Error('Shot end frame cannot reference global asset library.');
      }
    }
    if (input.brief?.referenceAssets) {
      for (const ref of input.brief.referenceAssets) {
        RelativePathGuard.assertResourceAssetRelPath(ref.relPath);
      }
    }
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const status = input.status ?? (input.brief?.startFrameRelPath ? 'keyframe' : 'gap');
      const briefJson = input.brief ? JSON.stringify(input.brief) : '{}';
      this.db
        .prepare(
          `INSERT INTO shots (id, chapter_id, shot_no, title, status, sort_order, updated_at, brief_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          input.chapterId,
          input.shotNo,
          input.title ?? null,
          status,
          input.sortOrder,
          now,
          briefJson
        );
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
        ...(input.brief ? { brief: input.brief } : {}),
      };
    });
  }

  listShotsByChapter(chapterId: string): ShotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, chapter_id, shot_no, title, status, approved_take_id, in_ms, out_ms,
                asr_start_ms, asr_end_ms, fail_streak, sort_order, updated_at, brief_json
         FROM shots WHERE chapter_id = ? ORDER BY sort_order ASC`
      )
      .all(chapterId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShotRow(r));
  }

  listAllShots(): ShotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.chapter_id, s.shot_no, s.title, s.status, s.approved_take_id,
                s.in_ms, s.out_ms, s.asr_start_ms, s.asr_end_ms, s.fail_streak,
                s.sort_order, s.updated_at, s.brief_json
         FROM shots s
         JOIN chapters c ON c.id = s.chapter_id
         ORDER BY c.sort_order ASC, s.sort_order ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShotRow(r));
  }

  async updateShotBrief(
    shotId: string,
    patch: Partial<ShotBriefMeta> & { title?: string }
  ): Promise<ShotRecord | null> {
    if (patch.sceneRefRelPath) {
      RelativePathGuard.assertValidRelPath(patch.sceneRefRelPath);
    }
    if (patch.startFrameRelPath) {
      RelativePathGuard.assertValidRelPath(patch.startFrameRelPath);
    }
    if (patch.endFrameRelPath) {
      RelativePathGuard.assertValidRelPath(patch.endFrameRelPath);
    }
    if (patch.referenceAssets) {
      for (const ref of patch.referenceAssets) {
        RelativePathGuard.assertResourceAssetRelPath(ref.relPath);
      }
    }
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare(
          `SELECT id, chapter_id, shot_no, title, status, approved_take_id, in_ms, out_ms,
                  asr_start_ms, asr_end_ms, fail_streak, sort_order, updated_at, brief_json
           FROM shots WHERE id = ?`
        )
        .get(shotId) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const { title: nextTitleInput, ...briefPatch } = patch;
      const prevBrief = this.parseShotBrief(existing.brief_json) ?? {};

      // Enforce strict storage isolation whenever binding a new staging image path
      if (
        typeof briefPatch.sceneRefRelPath === 'string' &&
        briefPatch.sceneRefRelPath !== prevBrief.sceneRefRelPath
      ) {
        RelativePathGuard.assertShotFrameRelPath(briefPatch.sceneRefRelPath);
      }
      if (
        typeof briefPatch.startFrameRelPath === 'string' &&
        briefPatch.startFrameRelPath !== prevBrief.startFrameRelPath
      ) {
        RelativePathGuard.assertShotFrameRelPath(briefPatch.startFrameRelPath);
        if (briefPatch.startFrameSource === 'global_link') {
          throw new Error('Shot start frame cannot reference global asset library.');
        }
      }
      if (
        typeof briefPatch.endFrameRelPath === 'string' &&
        briefPatch.endFrameRelPath !== prevBrief.endFrameRelPath
      ) {
        RelativePathGuard.assertShotFrameRelPath(briefPatch.endFrameRelPath);
        if (briefPatch.endFrameSource === 'global_link') {
          throw new Error('Shot end frame cannot reference global asset library.');
        }
      }

      const nextBrief: ShotBriefMeta = { ...prevBrief, ...briefPatch };
      if (
        typeof briefPatch.startFrameRelPath === 'string' &&
        RelativePathGuard.isShotFrameRelPath(briefPatch.startFrameRelPath)
      ) {
        nextBrief.startFrameSource = 'local';
      }
      if (
        typeof briefPatch.endFrameRelPath === 'string' &&
        RelativePathGuard.isShotFrameRelPath(briefPatch.endFrameRelPath)
      ) {
        nextBrief.endFrameSource = 'local';
      }
      if (briefPatch.sceneRefRelPath === null) {
        delete nextBrief.sceneRefRelPath;
      }
      if (briefPatch.startFrameRelPath === null) {
        delete nextBrief.startFrameRelPath;
        delete nextBrief.startFrameSource;
      }
      if (briefPatch.endFrameRelPath === null) {
        delete nextBrief.endFrameRelPath;
        delete nextBrief.endFrameSource;
      }
      if (briefPatch.seed === null) {
        delete nextBrief.seed;
      }
      if (briefPatch.originalPrompt === null) {
        delete nextBrief.originalPrompt;
      }

      const nextTitle =
        nextTitleInput !== undefined
          ? nextTitleInput.trim() || (existing.title ? String(existing.title) : null)
          : existing.title
            ? String(existing.title)
            : null;
      const currentStatus = String(existing.status) as ShotStatus;
      const nextStatus: ShotStatus =
        currentStatus === 'gap' && nextBrief.startFrameRelPath ? 'keyframe' : currentStatus;
      const now = new Date().toISOString();
      this.db
        .prepare('UPDATE shots SET title = ?, status = ?, brief_json = ?, updated_at = ? WHERE id = ?')
        .run(nextTitle, nextStatus, JSON.stringify(nextBrief), now, shotId);

      return this.mapShotRow({
        ...existing,
        title: nextTitle,
        status: nextStatus,
        brief_json: JSON.stringify(nextBrief),
        updated_at: now,
      });
    });
  }

  async reorderShots(chapterId: string, orderedShotIds: string[]): Promise<ShotRecord[]> {
    return this.writeQueue.enqueue(() => {
      const existing = this.listShotsByChapter(chapterId);
      if (existing.length === 0) return this.listAllShots();

      const existingById = new Map(existing.map((s) => [s.id, s]));
      const nextOrder: string[] = [];
      const seen = new Set<string>();
      for (const id of orderedShotIds) {
        if (existingById.has(id) && !seen.has(id)) {
          seen.add(id);
          nextOrder.push(id);
        }
      }
      for (const shot of existing) {
        if (!seen.has(shot.id)) {
          seen.add(shot.id);
          nextOrder.push(shot.id);
        }
      }

      const now = new Date().toISOString();
      const setTempStmt = this.db.prepare('UPDATE shots SET shot_no = ? WHERE id = ?');
      const setFinalStmt = this.db.prepare(
        'UPDATE shots SET shot_no = ?, sort_order = ?, updated_at = ? WHERE id = ?'
      );

      this.db.exec('BEGIN TRANSACTION');
      try {
        nextOrder.forEach((id, idx) => {
          setTempStmt.run(-(idx + 1), id);
        });
        nextOrder.forEach((id, idx) => {
          setFinalStmt.run(idx + 1, idx + 1, now, id);
        });
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }

      return this.listAllShots();
    });
  }

  async importStoryboard(
    projectId: string,
    payload: StoryboardImportPayload
  ): Promise<StoryboardImportResult> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      let chaptersUpserted = 0;
      let shotsUpserted = 0;

      const existingChapters = this.listChapters();
      let nextChapterSort =
        existingChapters.length > 0
          ? Math.max(...existingChapters.map((c) => c.sortOrder)) + 1
          : 1;

      for (const ch of payload.chapters) {
        const chRow = this.db
          .prepare('SELECT id FROM chapters WHERE code = ?')
          .get(ch.code) as { id: string } | undefined;

        let chapterId: string;
        const sourceUnitId = ch.sourceUnitId?.trim() || null;
        const sourceUnitTitle = ch.sourceUnitTitle?.trim() || null;
        const continuityNote = ch.continuityNote?.trim() ?? '';
        if (chRow) {
          chapterId = chRow.id;
          this.db
            .prepare(
              `UPDATE chapters
               SET title = ?,
                   continuity_note = CASE WHEN ? != '' THEN ? ELSE continuity_note END,
                   source_unit_id = COALESCE(?, source_unit_id),
                   source_unit_title = COALESCE(?, source_unit_title),
                   updated_at = ?
               WHERE id = ?`
            )
            .run(ch.title, continuityNote, continuityNote, sourceUnitId, sourceUnitTitle, now, chapterId);
        } else {
          chapterId = `${projectId}-${ch.code}`;
          this.db
            .prepare(
              `INSERT INTO chapters (id, code, title, continuity_note, source_unit_id, source_unit_title, sort_order, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              chapterId,
              ch.code,
              ch.title,
              continuityNote,
              sourceUnitId,
              sourceUnitTitle,
              nextChapterSort++,
              now
            );
        }
        chaptersUpserted += 1;

        for (const shot of ch.shots) {
          if (shot.startFrameRelPath) {
            RelativePathGuard.assertShotFrameRelPath(shot.startFrameRelPath);
          }
          if (shot.endFrameRelPath) {
            RelativePathGuard.assertShotFrameRelPath(shot.endFrameRelPath);
          }
          const brief: ShotBriefMeta = {
            ...(shot.prompt ? { prompt: shot.prompt } : {}),
            ...(shot.framing ? { framing: shot.framing } : {}),
            ...(shot.cameraMove ? { cameraMove: shot.cameraMove } : {}),
            ...(shot.durationSec ? { durationSec: shot.durationSec } : {}),
            ...(shot.dialogue ? { dialogue: shot.dialogue } : {}),
            ...(shot.characterNames?.length ? { characterNames: shot.characterNames } : {}),
            ...(shot.locationName ? { locationName: shot.locationName } : {}),
            ...(shot.propNote ? { propNote: shot.propNote } : {}),
            ...(shot.startFrameRelPath ? { startFrameRelPath: shot.startFrameRelPath } : {}),
            ...(shot.endFrameRelPath ? { endFrameRelPath: shot.endFrameRelPath } : {}),
            ...(shot.shootMode ? { shootMode: shot.shootMode } : {}),
            ...(shot.motionStrength !== undefined ? { motionStrength: shot.motionStrength } : {}),
          };

          const existingShot = this.db
            .prepare('SELECT id, brief_json FROM shots WHERE chapter_id = ? AND shot_no = ?')
            .get(chapterId, shot.shotNo) as { id: string; brief_json: string } | undefined;

          if (existingShot) {
            const prev = this.parseShotBrief(existingShot.brief_json) ?? {};
            const merged = { ...prev, ...brief };
            this.db
              .prepare(
                'UPDATE shots SET title = ?, brief_json = ?, sort_order = ?, updated_at = ? WHERE id = ?'
              )
              .run(shot.title, JSON.stringify(merged), shot.shotNo, now, existingShot.id);
          } else {
            const shotId = `${chapterId}-s${String(shot.shotNo).padStart(3, '0')}`;
            const status: ShotStatus = shot.startFrameRelPath ? 'keyframe' : 'gap';
            this.db
              .prepare(
                `INSERT INTO shots (id, chapter_id, shot_no, title, status, sort_order, updated_at, brief_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                shotId,
                chapterId,
                shot.shotNo,
                shot.title,
                status,
                shot.shotNo,
                now,
                JSON.stringify(brief)
              );
          }
          shotsUpserted += 1;
        }
      }

      return { chaptersUpserted, shotsUpserted };
    });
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

  listTakesByShot(shotId: string): TakeRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, shot_id, version, engine, tier, prompt, context_ir, params_json,
                recipe_hash, file_rel_path, file_sha256, proxy_rel_path,
                duration_ms, width, height, fps, is_pruned, cost_cny, created_at
         FROM takes
         WHERE shot_id = ? AND is_pruned = 0
         ORDER BY created_at DESC`
      )
      .all(shotId) as Array<{
      id: string;
      shot_id: string;
      version: string;
      engine: string;
      tier: TakeRecord['tier'];
      prompt: string | null;
      context_ir: string | null;
      params_json: string;
      recipe_hash: string | null;
      file_rel_path: string;
      file_sha256: string;
      proxy_rel_path: string | null;
      duration_ms: number | null;
      width: number | null;
      height: number | null;
      fps: number | null;
      is_pruned: number;
      cost_cny: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      shotId: r.shot_id,
      version: r.version,
      engine: r.engine,
      tier: r.tier,
      prompt: r.prompt,
      contextIr: r.context_ir,
      paramsJson: r.params_json,
      recipeHash: r.recipe_hash,
      fileRelPath: r.file_rel_path,
      fileSha256: r.file_sha256,
      proxyRelPath: r.proxy_rel_path,
      durationMs: r.duration_ms,
      width: r.width,
      height: r.height,
      fps: r.fps,
      isPruned: Boolean(r.is_pruned),
      costCny: r.cost_cny,
      createdAt: r.created_at,
    }));
  }

  async setShotStatus(shotId: string, status: ShotRecord['status']): Promise<void> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(`UPDATE shots SET status = ?, updated_at = ? WHERE id = ?`)
        .run(status, now, shotId);
    });
  }

  async approveTake(shotId: string, takeId: string): Promise<boolean> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare(`SELECT id FROM takes WHERE id = ? AND shot_id = ? AND is_pruned = 0`)
        .get(takeId, shotId);
      if (!existing) return false;
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE shots SET approved_take_id = ?, status = 'approved', fail_streak = 0, updated_at = ? WHERE id = ?`
        )
        .run(takeId, now, shotId);
      return true;
    });
  }

  async incrementShotFailStreak(shotId: string): Promise<number> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE shots SET fail_streak = COALESCE(fail_streak, 0) + 1, updated_at = ? WHERE id = ?`
        )
        .run(now, shotId);
      const row = this.db
        .prepare(`SELECT fail_streak FROM shots WHERE id = ?`)
        .get(shotId) as { fail_streak: number } | undefined;
      return Number(row?.fail_streak ?? 0);
    });
  }

  async resetShotFailStreak(shotId: string): Promise<void> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(`UPDATE shots SET fail_streak = 0, updated_at = ? WHERE id = ?`)
        .run(now, shotId);
    });
  }

  async updateChapterCache(
    chapterId: string,
    cacheStatus: ChapterRecord['cacheStatus'],
    cacheRelPath: string | null,
    cacheHash: string | null
  ): Promise<void> {
    const safeRel = cacheRelPath ? RelativePathGuard.assertValidRelPath(cacheRelPath) : null;
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE chapters
           SET cache_status = ?, cache_rel_path = ?, cache_hash = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(cacheStatus, safeRel, cacheHash, now, chapterId);
    });
  }

  async resetAllChapterCaches(): Promise<void> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE chapters
           SET cache_status = 'reencode', cache_rel_path = NULL, cache_hash = NULL, updated_at = ?`
        )
        .run(now);
    });
  }

  listAllTakes(includePruned = false): TakeRecord[] {
    const whereClause = includePruned ? '' : 'WHERE is_pruned = 0';
    const rows = this.db
      .prepare(
        `SELECT id, shot_id, version, engine, tier, prompt, context_ir, params_json,
                recipe_hash, file_rel_path, file_sha256, proxy_rel_path,
                duration_ms, width, height, fps, is_pruned, cost_cny, created_at
         FROM takes ${whereClause}
         ORDER BY created_at DESC`
      )
      .all() as Array<{
      id: string;
      shot_id: string;
      version: string;
      engine: string;
      tier: TakeRecord['tier'];
      prompt: string | null;
      context_ir: string | null;
      params_json: string;
      recipe_hash: string | null;
      file_rel_path: string;
      file_sha256: string;
      proxy_rel_path: string | null;
      duration_ms: number | null;
      width: number | null;
      height: number | null;
      fps: number | null;
      is_pruned: number;
      cost_cny: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      shotId: r.shot_id,
      version: r.version,
      engine: r.engine,
      tier: r.tier,
      prompt: r.prompt,
      contextIr: r.context_ir,
      paramsJson: r.params_json,
      recipeHash: r.recipe_hash,
      fileRelPath: r.file_rel_path,
      fileSha256: r.file_sha256,
      proxyRelPath: r.proxy_rel_path,
      durationMs: r.duration_ms,
      width: r.width,
      height: r.height,
      fps: r.fps,
      isPruned: Boolean(r.is_pruned),
      costCny: r.cost_cny,
      createdAt: r.created_at,
    }));
  }

  async markTakePruned(takeId: string): Promise<void> {
    return this.writeQueue.enqueue(() => {
      this.db.prepare(`UPDATE takes SET is_pruned = 1 WHERE id = ?`).run(takeId);
    });
  }

  async updateLinkSnapshot(linkId: string, snapshotRelPath: string | null): Promise<void> {
    const safeSnap = snapshotRelPath
      ? RelativePathGuard.assertValidRelPath(snapshotRelPath)
      : null;
    return this.writeQueue.enqueue(() => {
      this.db
        .prepare(`UPDATE links SET snapshot_rel_path = ? WHERE id = ?`)
        .run(safeSnap, linkId);
    });
  }

  async recordCostLedger(input: {
    id: string;
    sessionId: string;
    engine: string;
    shotId?: string | null;
    takeId?: string | null;
    amountCny: number;
    cacheHit?: boolean;
    note?: string | null;
  }): Promise<void> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO cost_ledger (id, created_at, session_id, engine, shot_id, take_id, amount_cny, cache_hit, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          now,
          input.sessionId,
          input.engine,
          input.shotId ?? null,
          input.takeId ?? null,
          Math.max(0, Number(input.amountCny) || 0),
          input.cacheHit ? 1 : 0,
          input.note ?? null
        );
    });
  }

  getBudgetLedgerTotals(sessionId: string): {
    todaySpentCny: number;
    sessionSpentCny: number;
    totalSpentCny: number;
  } {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const todayRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_cny), 0) AS total
         FROM cost_ledger
         WHERE substr(created_at, 1, 10) = ?`
      )
      .get(todayPrefix) as { total: number } | undefined;
    const sessionRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_cny), 0) AS total
         FROM cost_ledger
         WHERE session_id = ?`
      )
      .get(sessionId) as { total: number } | undefined;
    const allRow = this.db
      .prepare(`SELECT COALESCE(SUM(amount_cny), 0) AS total FROM cost_ledger`)
      .get() as { total: number } | undefined;
    return {
      todaySpentCny: Number((todayRow?.total ?? 0).toFixed(4)),
      sessionSpentCny: Number((sessionRow?.total ?? 0).toFixed(4)),
      totalSpentCny: Number((allRow?.total ?? 0).toFixed(4)),
    };
  }

  async deleteTake(
    shotId: string,
    takeId: string
  ): Promise<{
    deleted: boolean;
    fileRelPath?: string;
    proxyRelPath?: string | null;
    remainingCount: number;
    fileStillReferenced: boolean;
  }> {
    return this.writeQueue.enqueue(() => {
      const shot = this.db
        .prepare(`SELECT approved_take_id FROM shots WHERE id = ?`)
        .get(shotId) as { approved_take_id: string | null } | undefined;
      if (!shot) {
        return { deleted: false, remainingCount: 0, fileStillReferenced: false };
      }
      if (shot.approved_take_id === takeId) {
        throw new Error('已锁定的素材不可删除，请先锁定其他版本后再删除。');
      }

      const row = this.db
        .prepare(
          `SELECT id, file_rel_path, proxy_rel_path
           FROM takes WHERE id = ? AND shot_id = ? AND is_pruned = 0`
        )
        .get(takeId, shotId) as
        | { id: string; file_rel_path: string; proxy_rel_path: string | null }
        | undefined;
      if (!row) {
        const countRow = this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM takes WHERE shot_id = ? AND is_pruned = 0`)
          .get(shotId) as { cnt: number };
        return { deleted: false, remainingCount: countRow.cnt, fileStillReferenced: false };
      }

      this.db.prepare(`DELETE FROM takes WHERE id = ? AND shot_id = ?`).run(takeId, shotId);

      const refRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM takes WHERE file_rel_path = ? AND is_pruned = 0`)
        .get(row.file_rel_path) as { cnt: number };
      const remRow = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM takes WHERE shot_id = ? AND is_pruned = 0`)
        .get(shotId) as { cnt: number };

      return {
        deleted: true,
        fileRelPath: row.file_rel_path,
        proxyRelPath: row.proxy_rel_path,
        remainingCount: remRow.cnt,
        fileStillReferenced: refRow.cnt > 0,
      };
    });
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

  async deleteLink(linkId: string): Promise<{ deleted: boolean; assetSha256: string | null }> {
    return this.writeQueue.enqueue(() => {
      const existing = this.db
        .prepare('SELECT asset_sha256 FROM links WHERE id = ?')
        .get(linkId) as { asset_sha256: string } | undefined;
      if (!existing) {
        return { deleted: false, assetSha256: null };
      }
      this.db.prepare('DELETE FROM links WHERE id = ?').run(linkId);
      return { deleted: true, assetSha256: existing.asset_sha256 };
    });
  }

  hasLinkForSha256(sha256: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS hit FROM links WHERE asset_sha256 = ? LIMIT 1')
      .get(sha256) as { hit: number } | undefined;
    return Boolean(row?.hit);
  }

  findProjectAssetBySha256(sha256: string): StoredProjectAsset | null {
    const row = this.db
      .prepare(
        `SELECT id, sha256, category, title, rel_path, file_size_bytes, mime_type,
                metadata_json, integrity_state, created_at, updated_at
         FROM project_assets WHERE sha256 = ? LIMIT 1`
      )
      .get(sha256) as Record<string, unknown> | undefined;
    return row ? this.hydrateProjectAsset(row) : null;
  }

  getProjectAsset(id: string): StoredProjectAsset | null {
    const row = this.db
      .prepare(
        `SELECT id, sha256, category, title, rel_path, file_size_bytes, mime_type,
                metadata_json, integrity_state, created_at, updated_at
         FROM project_assets WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.hydrateProjectAsset(row) : null;
  }

  listProjectAssets(): StoredProjectAsset[] {
    const rows = this.db
      .prepare(
        `SELECT id, sha256, category, title, rel_path, file_size_bytes, mime_type,
                metadata_json, integrity_state, created_at, updated_at
         FROM project_assets ORDER BY updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateProjectAsset(r));
  }

  async upsertProjectAsset(input: {
    id: string;
    sha256: string;
    category: ProjectAssetCategory;
    title: string;
    relPath: string;
    fileSizeBytes: number;
    mimeType: string;
    metadataJson?: string;
    tags?: string[];
  }): Promise<StoredProjectAsset> {
    const safeRel = RelativePathGuard.assertResourceAssetRelPath(input.relPath);
    const normalizedTags = normalizeTags(input.tags ?? []);

    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const existing = this.db
        .prepare('SELECT id FROM project_assets WHERE id = ?')
        .get(input.id) as { id: string } | undefined;

      if (existing) {
        this.db
          .prepare(
            `UPDATE project_assets
             SET sha256 = ?, category = ?, title = ?, rel_path = ?, file_size_bytes = ?,
                 mime_type = ?, metadata_json = ?, integrity_state = 'ok', updated_at = ?
             WHERE id = ?`
          )
          .run(
            input.sha256,
            input.category,
            input.title,
            safeRel,
            input.fileSizeBytes,
            input.mimeType,
            input.metadataJson ?? '{}',
            now,
            input.id
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO project_assets (
              id, sha256, category, title, rel_path, file_size_bytes,
              mime_type, metadata_json, integrity_state, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)`
          )
          .run(
            input.id,
            input.sha256,
            input.category,
            input.title,
            safeRel,
            input.fileSizeBytes,
            input.mimeType,
            input.metadataJson ?? '{}',
            now,
            now
          );
      }

      if (normalizedTags.length > 0) {
        const insertTag = this.db.prepare(
          'INSERT OR IGNORE INTO project_asset_tags (asset_id, tag) VALUES (?, ?)'
        );
        for (const tag of normalizedTags) {
          insertTag.run(input.id, tag);
        }
      }

      return this.getProjectAsset(input.id)!;
    });
  }

  async updateProjectAsset(input: {
    id: string;
    title?: string;
    category?: ProjectAssetCategory;
    relPath?: string;
    metadataJson?: string;
    tags?: string[];
  }): Promise<StoredProjectAsset | null> {
    const safeRel =
      input.relPath !== undefined ? RelativePathGuard.assertResourceAssetRelPath(input.relPath) : undefined;
    return this.writeQueue.enqueue(() => {
      const current = this.getProjectAsset(input.id);
      if (!current) return null;
      const now = new Date().toISOString();
      const nextTitle = input.title !== undefined ? input.title.trim() || current.title : current.title;
      const nextCategory = input.category ?? current.category;
      const nextRelPath = safeRel ?? current.relPath;
      const nextMetadataJson =
        input.metadataJson !== undefined ? input.metadataJson : current.metadataJson;
      this.db
        .prepare(
          'UPDATE project_assets SET title = ?, category = ?, rel_path = ?, metadata_json = ?, updated_at = ? WHERE id = ?'
        )
        .run(nextTitle, nextCategory, nextRelPath, nextMetadataJson, now, input.id);

      if (input.tags !== undefined) {
        const normalized = normalizeTags(input.tags);
        this.db.prepare('DELETE FROM project_asset_tags WHERE asset_id = ?').run(input.id);
        const insertTag = this.db.prepare(
          'INSERT OR IGNORE INTO project_asset_tags (asset_id, tag) VALUES (?, ?)'
        );
        for (const tag of normalized) {
          insertTag.run(input.id, tag);
        }
      }

      return this.getProjectAsset(input.id);
    });
  }

  async setProjectAssetIntegrity(id: string, state: AssetIntegrityState): Promise<void> {
    return this.writeQueue.enqueue(() => {
      this.db
        .prepare('UPDATE project_assets SET integrity_state = ? WHERE id = ?')
        .run(state, id);
    });
  }

  async setProjectAssetRelPath(id: string, relPath: string): Promise<void> {
    const safeRel = RelativePathGuard.assertResourceAssetRelPath(relPath);
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE project_assets SET rel_path = ?, integrity_state = 'ok', updated_at = ? WHERE id = ?`
        )
        .run(safeRel, now, id);
    });
  }

  private mapShotFrameRow(r: Record<string, unknown>): ShotFrameRecord {
    return {
      id: String(r.id),
      chapterId: String(r.chapter_id),
      shotId: String(r.shot_id),
      slot: String(r.slot) as ShotFrameSlot,
      relPath: String(r.rel_path),
      sha256: String(r.sha256),
      seed: Number(r.seed ?? 0),
      width: r.width !== null && r.width !== undefined ? Number(r.width) : null,
      height: r.height !== null && r.height !== undefined ? Number(r.height) : null,
      fileSizeBytes: Number(r.file_size_bytes ?? 0),
      mimeType: String(r.mime_type ?? 'image/png'),
      engine: String(r.engine) === 'comfyui' ? 'comfyui' : 'tela',
      prompt: String(r.prompt ?? ''),
      metadataJson: String(r.metadata_json ?? '{}'),
      createdAt: String(r.created_at),
    };
  }

  async insertShotFrame(input: {
    id: string;
    chapterId: string;
    shotId: string;
    slot: ShotFrameSlot;
    relPath: string;
    sha256: string;
    seed: number;
    width?: number | null;
    height?: number | null;
    fileSizeBytes: number;
    mimeType: string;
    engine?: 'tela' | 'comfyui';
    prompt?: string;
    metadataJson?: string;
  }): Promise<ShotFrameRecord> {
    const safeRel = RelativePathGuard.assertShotFrameRelPath(input.relPath);
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO shot_frames (
            id, chapter_id, shot_id, slot, rel_path, sha256, seed,
            width, height, file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          input.chapterId,
          input.shotId,
          input.slot,
          safeRel,
          input.sha256,
          input.seed,
          input.width ?? null,
          input.height ?? null,
          input.fileSizeBytes,
          input.mimeType,
          input.engine ?? 'tela',
          input.prompt ?? '',
          input.metadataJson ?? '{}',
          now
        );
      return this.getShotFrame(input.id)!;
    });
  }

  getShotFrame(id: string): ShotFrameRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, chapter_id, shot_id, slot, rel_path, sha256, seed, width, height,
                file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
         FROM shot_frames WHERE id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapShotFrameRow(row) : null;
  }

  findShotFrameBySha256(sha256: string, shotId?: string): ShotFrameRecord | null {
    const row = (
      shotId
        ? this.db
            .prepare(
              `SELECT id, chapter_id, shot_id, slot, rel_path, sha256, seed, width, height,
                      file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
               FROM shot_frames WHERE sha256 = ? AND shot_id = ? ORDER BY created_at DESC LIMIT 1`
            )
            .get(sha256, shotId)
        : this.db
            .prepare(
              `SELECT id, chapter_id, shot_id, slot, rel_path, sha256, seed, width, height,
                      file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
               FROM shot_frames WHERE sha256 = ? ORDER BY created_at DESC LIMIT 1`
            )
            .get(sha256)
    ) as Record<string, unknown> | undefined;
    return row ? this.mapShotFrameRow(row) : null;
  }

  listShotFramesByShot(chapterId: string, shotId: string): ShotFrameRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, chapter_id, shot_id, slot, rel_path, sha256, seed, width, height,
                file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
         FROM shot_frames
         WHERE chapter_id = ? AND shot_id = ?
         ORDER BY created_at DESC`
      )
      .all(chapterId, shotId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShotFrameRow(r));
  }

  listShotFramesByChapter(chapterId: string): ShotFrameRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, chapter_id, shot_id, slot, rel_path, sha256, seed, width, height,
                file_size_bytes, mime_type, engine, prompt, metadata_json, created_at
         FROM shot_frames
         WHERE chapter_id = ?
         ORDER BY created_at DESC`
      )
      .all(chapterId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShotFrameRow(r));
  }

  countShotFramesByRelPath(relPath: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM shot_frames WHERE rel_path = ?')
      .get(relPath) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  async deleteShotFrame(id: string): Promise<ShotFrameRecord | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.getShotFrame(id);
      if (!existing) return null;
      this.db.prepare('DELETE FROM shot_frames WHERE id = ?').run(id);
      return existing;
    });
  }

  async deleteProjectAsset(id: string): Promise<StoredProjectAsset | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.getProjectAsset(id);
      if (!existing) return null;
      this.db.prepare('DELETE FROM project_assets WHERE id = ?').run(id);
      return existing;
    });
  }

  private hydrateProjectAsset(row: Record<string, unknown>): StoredProjectAsset {
    const id = String(row.id);
    const tagRows = this.db
      .prepare('SELECT tag FROM project_asset_tags WHERE asset_id = ? ORDER BY tag ASC')
      .all(id) as Array<{ tag: string }>;
    return {
      id,
      sha256: String(row.sha256),
      category: String(row.category) as ProjectAssetCategory,
      title: String(row.title),
      relPath: String(row.rel_path),
      fileSizeBytes: Number(row.file_size_bytes),
      mimeType: String(row.mime_type),
      metadataJson: String(row.metadata_json ?? '{}'),
      integrityState: String(row.integrity_state) as AssetIntegrityState,
      tags: tagRows.map((t) => t.tag),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listManagedTags(): string[] {
    const rows = this.db
      .prepare('SELECT tag FROM managed_tags ORDER BY tag ASC')
      .all() as Array<{ tag: string }>;
    return rows.map((r) => r.tag);
  }

  async createManagedTag(rawTag: string): Promise<{ tag: string; created: boolean }> {
    const [tag] = normalizeTags([rawTag]);
    if (!tag) {
      throw new Error('Tag name cannot be empty');
    }
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const res = this.db
        .prepare('INSERT OR IGNORE INTO managed_tags (tag, created_at) VALUES (?, ?)')
        .run(tag, now) as { changes?: number } | undefined;
      return { tag, created: Number(res?.changes ?? 0) > 0 };
    });
  }

  async renameManagedTag(
    oldRaw: string,
    newRaw: string
  ): Promise<{ oldTag: string; newTag: string; updatedAssets: number }> {
    const [oldTag] = normalizeTags([oldRaw]);
    const [newTag] = normalizeTags([newRaw]);
    if (!oldTag || !newTag) {
      throw new Error('Tag name cannot be empty');
    }
    if (oldTag === newTag) {
      return { oldTag, newTag, updatedAssets: 0 };
    }
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db.exec('BEGIN');
      try {
        const countRow = this.db
          .prepare('SELECT COUNT(*) AS cnt FROM project_asset_tags WHERE tag = ?')
          .get(oldTag) as { cnt: number } | undefined;
        const updatedAssets = Number(countRow?.cnt ?? 0);

        this.db
          .prepare('INSERT OR IGNORE INTO managed_tags (tag, created_at) VALUES (?, ?)')
          .run(newTag, now);
        this.db.prepare('DELETE FROM managed_tags WHERE tag = ?').run(oldTag);
        this.db
          .prepare(
            'INSERT OR IGNORE INTO project_asset_tags (asset_id, tag) SELECT asset_id, ? FROM project_asset_tags WHERE tag = ?'
          )
          .run(newTag, oldTag);
        this.db.prepare('DELETE FROM project_asset_tags WHERE tag = ?').run(oldTag);

        this.db.exec('COMMIT');
        return { oldTag, newTag, updatedAssets };
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async deleteManagedTag(rawTag: string): Promise<{ tag: string; updatedAssets: number }> {
    const [tag] = normalizeTags([rawTag]);
    if (!tag) {
      throw new Error('Tag name cannot be empty');
    }
    return this.writeQueue.enqueue(() => {
      this.db.exec('BEGIN');
      try {
        this.db.prepare('DELETE FROM managed_tags WHERE tag = ?').run(tag);
        const res = this.db.prepare('DELETE FROM project_asset_tags WHERE tag = ?').run(tag) as
          | { changes?: number }
          | undefined;
        this.db.exec('COMMIT');
        return { tag, updatedAssets: Number(res?.changes ?? 0) };
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async updateTakeProxyRelPath(takeId: string, proxyRelPath: string | null): Promise<boolean> {
    const safeProxy =
      proxyRelPath === null ? null : RelativePathGuard.assertValidRelPath(proxyRelPath);
    return this.writeQueue.enqueue(() => {
      const res = this.db
        .prepare(`UPDATE takes SET proxy_rel_path = ? WHERE id = ?`)
        .run(safeProxy, takeId) as { changes?: number } | undefined;
      return Number(res?.changes ?? 0) > 0;
    });
  }

  listAsrSegments(chapterId?: string | null): AsrSegmentRecord[] {
    const rows = (
      chapterId
        ? this.db
            .prepare(
              `SELECT id, chapter_id, start_ms, end_ms, text, speaker
               FROM asr_segments
               WHERE chapter_id = ?
               ORDER BY start_ms ASC`
            )
            .all(chapterId)
        : this.db
            .prepare(
              `SELECT id, chapter_id, start_ms, end_ms, text, speaker
               FROM asr_segments
               ORDER BY start_ms ASC`
            )
            .all()
    ) as Array<{
      id: string;
      chapter_id: string | null;
      start_ms: number;
      end_ms: number;
      text: string;
      speaker: string | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      chapterId: r.chapter_id,
      startMs: Number(r.start_ms),
      endMs: Number(r.end_ms),
      text: r.text,
      speaker: r.speaker,
    }));
  }

  async replaceAsrSegments(
    segments: ReadonlyArray<{
      id: string;
      chapterId?: string | null;
      startMs: number;
      endMs: number;
      text: string;
      speaker?: string | null;
    }>,
    chapterId?: string | null
  ): Promise<AsrSegmentRecord[]> {
    return this.writeQueue.enqueue(() => {
      this.db.exec('BEGIN');
      try {
        if (chapterId) {
          this.db.prepare(`DELETE FROM asr_segments WHERE chapter_id = ?`).run(chapterId);
        } else {
          this.db.prepare(`DELETE FROM asr_segments`).run();
        }
        const stmt = this.db.prepare(
          `INSERT INTO asr_segments (id, chapter_id, start_ms, end_ms, text, speaker)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const seg of segments) {
          const text = seg.text.trim();
          if (!text || seg.endMs <= seg.startMs) continue;
          stmt.run(
            seg.id,
            seg.chapterId ?? chapterId ?? null,
            Math.max(0, Math.round(seg.startMs)),
            Math.max(1, Math.round(seg.endMs)),
            text,
            seg.speaker ?? null
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      return this.listAsrSegments(chapterId);
    });
  }

  getPromptOptimizationCache(cacheKey: string): PromptOptimizationCacheRecord | null {
    const row = this.db
      .prepare(
        `SELECT cache_key, shot_id, shoot_mode, source_prompt, optimized_prompt,
                agent_id, created_at, updated_at
         FROM prompt_optimization_cache
         WHERE cache_key = ?`
      )
      .get(cacheKey) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      cacheKey: String(row.cache_key),
      shotId: row.shot_id ? String(row.shot_id) : null,
      shootMode: String(row.shoot_mode) as ShootMode,
      sourcePrompt: String(row.source_prompt),
      optimizedPrompt: String(row.optimized_prompt),
      agentId: row.agent_id ? String(row.agent_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async upsertPromptOptimizationCache(input: {
    cacheKey: string;
    shotId: string | null;
    shootMode: ShootMode;
    sourcePrompt: string;
    optimizedPrompt: string;
    agentId?: string | null;
  }): Promise<PromptOptimizationCacheRecord> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO prompt_optimization_cache
            (cache_key, shot_id, shoot_mode, source_prompt, optimized_prompt, agent_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             shot_id = excluded.shot_id,
             shoot_mode = excluded.shoot_mode,
             source_prompt = excluded.source_prompt,
             optimized_prompt = excluded.optimized_prompt,
             agent_id = excluded.agent_id,
             updated_at = excluded.updated_at`
        )
        .run(
          input.cacheKey,
          input.shotId ?? null,
          input.shootMode,
          input.sourcePrompt,
          input.optimizedPrompt,
          input.agentId ?? null,
          now,
          now
        );
      return this.getPromptOptimizationCache(input.cacheKey)!;
    });
  }

  async clearPromptOptimizationCacheByShot(shotId: string): Promise<number> {
    return this.writeQueue.enqueue(() => {
      const res = this.db
        .prepare('DELETE FROM prompt_optimization_cache WHERE shot_id = ?')
        .run(shotId) as { changes?: number };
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
}

export interface PromptOptimizationCacheRecord {
  cacheKey: string;
  shotId: string | null;
  shootMode: ShootMode;
  sourcePrompt: string;
  optimizedPrompt: string;
  agentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredProjectAsset {
  id: string;
  sha256: string;
  category: ProjectAssetCategory;
  title: string;
  relPath: string;
  fileSizeBytes: number;
  mimeType: string;
  metadataJson: string;
  integrityState: AssetIntegrityState;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const cleaned = raw.replace(/^#+/, '').trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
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
    if (this.getSchemaVersion() < 2) {
      this.db.exec(LIBRARY_MIGRATION_V2);
      this.db
        .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(2, now);
    }
    this.ensureManagedTagsTable();
  }

  private ensureManagedTagsTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS managed_tags (
        tag        TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );
    `);
  }

  getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .get() as { version: number | null } | undefined;
    return row?.version ?? 0;
  }

  getAsset(sha256: string): GlobalAssetRecord | null {
    const row = this.db
      .prepare(
        `SELECT sha256, category, title, rel_path, file_size_bytes, mime_type,
                metadata_json, integrity_state, created_at, updated_at
         FROM assets WHERE sha256 = ?`
      )
      .get(sha256) as Record<string, unknown> | undefined;
    return row ? this.hydrateAsset(row) : null;
  }

  listAssets(): GlobalAssetRecord[] {
    const rows = this.db
      .prepare(
        `SELECT sha256, category, title, rel_path, file_size_bytes, mime_type,
                metadata_json, integrity_state, created_at, updated_at
         FROM assets ORDER BY updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateAsset(r));
  }

  async upsertAsset(input: {
    sha256: string;
    category: GlobalAssetCategory;
    title: string;
    relPath: string;
    fileSizeBytes: number;
    mimeType: string;
    metadataJson?: string;
    tags?: string[];
  }): Promise<{ record: GlobalAssetRecord; existed: boolean }> {
    const safeRel = RelativePathGuard.assertValidRelPath(input.relPath);
    const normalizedTags = normalizeTags(input.tags ?? []);

    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const existing = this.db
        .prepare('SELECT sha256 FROM assets WHERE sha256 = ?')
        .get(input.sha256) as { sha256: string } | undefined;

      if (existing) {
        this.db
          .prepare('UPDATE assets SET updated_at = ? WHERE sha256 = ?')
          .run(now, input.sha256);
      } else {
        this.db
          .prepare(
            `INSERT INTO assets (
              sha256, category, title, rel_path, file_size_bytes,
              mime_type, metadata_json, integrity_state, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?)`
          )
          .run(
            input.sha256,
            input.category,
            input.title,
            safeRel,
            input.fileSizeBytes,
            input.mimeType,
            input.metadataJson ?? '{}',
            now,
            now
          );
      }

      if (normalizedTags.length > 0) {
        const insertTag = this.db.prepare(
          'INSERT OR IGNORE INTO asset_tags (asset_sha256, tag) VALUES (?, ?)'
        );
        for (const tag of normalizedTags) {
          insertTag.run(input.sha256, tag);
        }
      }

      return {
        record: this.getAsset(input.sha256)!,
        existed: Boolean(existing),
      };
    });
  }

  async updateAsset(input: {
    sha256: string;
    title?: string;
    category?: GlobalAssetCategory;
    relPath?: string;
    metadataJson?: string;
    tags?: string[];
  }): Promise<GlobalAssetRecord | null> {
    const safeRel =
      input.relPath !== undefined ? RelativePathGuard.assertValidRelPath(input.relPath) : undefined;
    return this.writeQueue.enqueue(() => {
      const current = this.getAsset(input.sha256);
      if (!current) return null;
      const now = new Date().toISOString();
      const nextTitle = input.title !== undefined ? input.title.trim() || current.title : current.title;
      const nextCategory = input.category ?? current.category;
      const nextRelPath = safeRel ?? current.relPath;
      const nextMetadataJson =
        input.metadataJson !== undefined ? input.metadataJson : current.metadataJson;
      this.db
        .prepare(
          'UPDATE assets SET title = ?, category = ?, rel_path = ?, metadata_json = ?, updated_at = ? WHERE sha256 = ?'
        )
        .run(nextTitle, nextCategory, nextRelPath, nextMetadataJson, now, input.sha256);

      if (input.tags !== undefined) {
        const normalized = normalizeTags(input.tags);
        this.db.prepare('DELETE FROM asset_tags WHERE asset_sha256 = ?').run(input.sha256);
        const insertTag = this.db.prepare(
          'INSERT OR IGNORE INTO asset_tags (asset_sha256, tag) VALUES (?, ?)'
        );
        for (const tag of normalized) {
          insertTag.run(input.sha256, tag);
        }
      }

      return this.getAsset(input.sha256);
    });
  }

  async setIntegrityState(sha256: string, state: AssetIntegrityState): Promise<void> {
    return this.writeQueue.enqueue(() => {
      this.db.prepare('UPDATE assets SET integrity_state = ? WHERE sha256 = ?').run(state, sha256);
    });
  }

  async setAssetRelPath(sha256: string, relPath: string): Promise<void> {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE assets SET rel_path = ?, integrity_state = 'ok', updated_at = ? WHERE sha256 = ?`
        )
        .run(safeRel, now, sha256);
    });
  }

  async deleteAsset(sha256: string): Promise<GlobalAssetRecord | null> {
    return this.writeQueue.enqueue(() => {
      const existing = this.getAsset(sha256);
      if (!existing) return null;
      this.db.prepare('DELETE FROM assets WHERE sha256 = ?').run(sha256);
      return existing;
    });
  }

  async upsertProjectRef(input: {
    assetSha256: string;
    projectId: string;
    projectTitle: string;
  }): Promise<void> {
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO project_refs (asset_sha256, project_id, project_title, last_seen_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(asset_sha256, project_id) DO UPDATE SET
             project_title = excluded.project_title,
             last_seen_at = excluded.last_seen_at`
        )
        .run(input.assetSha256, input.projectId, input.projectTitle, now);
    });
  }

  async removeProjectRef(assetSha256: string, projectId: string): Promise<void> {
    return this.writeQueue.enqueue(() => {
      this.db
        .prepare('DELETE FROM project_refs WHERE asset_sha256 = ? AND project_id = ?')
        .run(assetSha256, projectId);
    });
  }

  private hydrateAsset(row: Record<string, unknown>): GlobalAssetRecord {
    const sha256 = String(row.sha256);
    const relPath = String(row.rel_path);
    const fileName = relPath.split('/').pop() ?? relPath;
    const tagRows = this.db
      .prepare('SELECT tag FROM asset_tags WHERE asset_sha256 = ? ORDER BY tag ASC')
      .all(sha256) as Array<{ tag: string }>;
    const refRows = this.db
      .prepare(
        `SELECT project_id, project_title, last_seen_at
         FROM project_refs WHERE asset_sha256 = ? ORDER BY last_seen_at DESC`
      )
      .all(sha256) as Array<{ project_id: string; project_title: string; last_seen_at: string }>;
    const projectRefs: AssetProjectRef[] = refRows.map((r) => ({
      projectId: r.project_id,
      projectTitle: r.project_title,
      lastSeenAt: r.last_seen_at,
    }));
    return {
      sha256,
      category: String(row.category) as GlobalAssetCategory,
      title: String(row.title),
      fileName,
      relPath,
      fileSizeBytes: Number(row.file_size_bytes),
      mimeType: String(row.mime_type),
      metadataJson: String(row.metadata_json ?? '{}'),
      integrityState: String(row.integrity_state) as AssetIntegrityState,
      tags: tagRows.map((t) => t.tag),
      projectRefs,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listManagedTags(): string[] {
    const rows = this.db
      .prepare('SELECT tag FROM managed_tags ORDER BY tag ASC')
      .all() as Array<{ tag: string }>;
    return rows.map((r) => r.tag);
  }

  async createManagedTag(rawTag: string): Promise<{ tag: string; created: boolean }> {
    const [tag] = normalizeTags([rawTag]);
    if (!tag) {
      throw new Error('Tag name cannot be empty');
    }
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      const res = this.db
        .prepare('INSERT OR IGNORE INTO managed_tags (tag, created_at) VALUES (?, ?)')
        .run(tag, now) as { changes?: number } | undefined;
      return { tag, created: Number(res?.changes ?? 0) > 0 };
    });
  }

  async renameManagedTag(
    oldRaw: string,
    newRaw: string
  ): Promise<{ oldTag: string; newTag: string; updatedAssets: number }> {
    const [oldTag] = normalizeTags([oldRaw]);
    const [newTag] = normalizeTags([newRaw]);
    if (!oldTag || !newTag) {
      throw new Error('Tag name cannot be empty');
    }
    if (oldTag === newTag) {
      return { oldTag, newTag, updatedAssets: 0 };
    }
    return this.writeQueue.enqueue(() => {
      const now = new Date().toISOString();
      this.db.exec('BEGIN');
      try {
        const countRow = this.db
          .prepare('SELECT COUNT(*) AS cnt FROM asset_tags WHERE tag = ?')
          .get(oldTag) as { cnt: number } | undefined;
        const updatedAssets = Number(countRow?.cnt ?? 0);

        this.db
          .prepare('INSERT OR IGNORE INTO managed_tags (tag, created_at) VALUES (?, ?)')
          .run(newTag, now);
        this.db.prepare('DELETE FROM managed_tags WHERE tag = ?').run(oldTag);
        this.db
          .prepare(
            'INSERT OR IGNORE INTO asset_tags (asset_sha256, tag) SELECT asset_sha256, ? FROM asset_tags WHERE tag = ?'
          )
          .run(newTag, oldTag);
        this.db.prepare('DELETE FROM asset_tags WHERE tag = ?').run(oldTag);

        this.db.exec('COMMIT');
        return { oldTag, newTag, updatedAssets };
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async deleteManagedTag(rawTag: string): Promise<{ tag: string; updatedAssets: number }> {
    const [tag] = normalizeTags([rawTag]);
    if (!tag) {
      throw new Error('Tag name cannot be empty');
    }
    return this.writeQueue.enqueue(() => {
      this.db.exec('BEGIN');
      try {
        this.db.prepare('DELETE FROM managed_tags WHERE tag = ?').run(tag);
        const res = this.db.prepare('DELETE FROM asset_tags WHERE tag = ?').run(tag) as
          | { changes?: number }
          | undefined;
        this.db.exec('COMMIT');
        return { tag, updatedAssets: Number(res?.changes ?? 0) };
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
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
}
