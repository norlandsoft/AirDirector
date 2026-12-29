import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ShotFrameRecord, ShotFrameSlot } from '@airdirector/shared';
import type { ProjectDB } from './database.js';
import { computeFileSha256 } from './hashing.js';
import { RelativePathGuard, SHOT_FRAMES_PREFIX } from './path-guard.js';

const FRAME_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function detectFrameMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return FRAME_EXT_TO_MIME[ext] ?? 'image/png';
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

function sanitizeFrameFileName(rawName: string, slot: ShotFrameSlot): string {
  const base = path.basename(rawName);
  const ext = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - ext.length);
  const cleanStem = stem.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || slot;
  const cleanExt = FRAME_EXT_TO_MIME[ext] ? ext : '.png';
  return `${cleanStem}${cleanExt}`;
}

function allocateUniqueFrameDest(destDir: string, fileName: string, sha256: string): string {
  const candidate = path.join(destDir, fileName);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length);
  return path.join(destDir, `${stem}_${sha256.slice(0, 8)}${ext}`);
}

async function isFrameFileIntact(absPath: string, expectedSha256: string): Promise<boolean> {
  if (!fs.existsSync(absPath)) return false;
  try {
    return (await computeFileSha256(absPath)) === expectedSha256;
  } catch {
    return false;
  }
}

function tryUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup on rollback.
  }
}

/**
 * Computes the canonical POSIX relative directory for a shot's isolated start/end frames:
 * `02_frames/<chapterSlug>/<shotSlug>`
 */
export function buildShotFrameDirRelPath(chapterCode: string, shotNo: number): string {
  const chSlug = sanitizeSegment(chapterCode, 'scene');
  const shotSlug = `shot_${String(Math.max(1, Math.trunc(shotNo))).padStart(3, '0')}`;
  return `${SHOT_FRAMES_PREFIX}${chSlug}/${shotSlug}`;
}

export interface SaveGeneratedShotFrameInput {
  chapterId: string;
  shotId: string;
  slot: ShotFrameSlot;
  data: Buffer;
  fileName?: string;
  seed: number;
  width?: number | null;
  height?: number | null;
  engine?: 'tela' | 'comfyui';
  prompt?: string;
  metadata?: Record<string, unknown>;
}

export interface SaveGeneratedShotFrameResult {
  record: ShotFrameRecord;
  deduplicated: boolean;
}

/**
 * Saves a generated start/end frame exclusively into `02_frames/<scene>/<shot>/`
 * and indexes it in `shot_frames` (strictly isolated from `01_brief/assets/` and `project_assets`).
 */
export async function saveGeneratedShotFrame(
  projectRoot: string,
  projectDb: ProjectDB,
  input: SaveGeneratedShotFrameInput
): Promise<SaveGeneratedShotFrameResult> {
  const chapter = projectDb.listChapters().find((c) => c.id === input.chapterId);
  if (!chapter) {
    throw new Error(`Scene/chapter not found: "${input.chapterId}"`);
  }
  const shot = projectDb.listShotsByChapter(input.chapterId).find((s) => s.id === input.shotId);
  if (!shot) {
    throw new Error(`Shot "${input.shotId}" not found in scene "${chapter.code}"`);
  }

  const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
  const dirRel = buildShotFrameDirRelPath(chapter.code, shot.shotNo);
  const targetDir = RelativePathGuard.resolveInsideProject(projectRoot, dirRel);
  fs.mkdirSync(targetDir, { recursive: true });

  // Deduplicate strictly within the SAME (chapterId, shotId, slot) so frames never leak across shots.
  const existing = projectDb
    .listShotFramesByShot(input.chapterId, input.shotId)
    .find((f) => f.slot === input.slot && f.sha256 === sha256);

  if (existing) {
    const existingAbs = RelativePathGuard.resolveInsideProject(projectRoot, existing.relPath);
    if (!(await isFrameFileIntact(existingAbs, sha256))) {
      fs.mkdirSync(path.dirname(existingAbs), { recursive: true });
      fs.writeFileSync(existingAbs, input.data);
    }
    return {
      record: existing,
      deduplicated: true,
    };
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const defaultFileName = `${input.slot}_${timestamp}_${input.seed}.png`;
  const safeName = sanitizeFrameFileName(input.fileName ?? defaultFileName, input.slot);
  const destAbs = allocateUniqueFrameDest(targetDir, safeName, sha256);
  fs.writeFileSync(destAbs, input.data);

  try {
    const relPath = RelativePathGuard.assertShotFrameRelPath(
      RelativePathGuard.toProjectRelative(destAbs, projectRoot)
    );
    const mimeType = detectFrameMimeType(destAbs);
    const record = await projectDb.insertShotFrame({
      id: `sf-${crypto.randomUUID().slice(0, 12)}`,
      chapterId: input.chapterId,
      shotId: input.shotId,
      slot: input.slot,
      relPath,
      sha256,
      seed: input.seed,
      width: input.width ?? null,
      height: input.height ?? null,
      fileSizeBytes: input.data.length,
      mimeType,
      engine: input.engine ?? 'tela',
      prompt: input.prompt ?? '',
      metadataJson: JSON.stringify(input.metadata ?? {}),
    });
    return {
      record,
      deduplicated: false,
    };
  } catch (err) {
    tryUnlink(destAbs);
    throw err;
  }
}

/**
 * Deletes an isolated shot frame record from `shot_frames`, unbinds it from its shot brief
 * if currently selected, and optionally removes the physical file strictly under `02_frames/`.
 */
export async function deleteShotFrameResource(
  projectRoot: string,
  projectDb: ProjectDB,
  frameId: string,
  deleteFile = true
): Promise<{ deleted: boolean; sha256?: string; relPath?: string }> {
  const existing = projectDb.getShotFrame(frameId);
  if (!existing) return { deleted: false };

  const deleted = await projectDb.deleteShotFrame(frameId);
  if (!deleted) return { deleted: false };

  // Unbind from shot brief & candidate list if this frame was active
  const shot = projectDb.listShotsByChapter(deleted.chapterId).find((s) => s.id === deleted.shotId);
  if (shot?.brief) {
    const patch: Record<string, unknown> = {};
    if (shot.brief.sceneRefRelPath === deleted.relPath) {
      patch.sceneRefRelPath = null;
    }
    if (shot.brief.startFrameRelPath === deleted.relPath) {
      patch.startFrameRelPath = null;
    }
    if (shot.brief.endFrameRelPath === deleted.relPath) {
      patch.endFrameRelPath = null;
    }
    if (shot.brief.frameCandidates?.some((c) => c.relPath === deleted.relPath)) {
      patch.frameCandidates = shot.brief.frameCandidates.filter(
        (c) => c.relPath !== deleted.relPath
      );
    }
    if (Object.keys(patch).length > 0) {
      await projectDb.updateShotBrief(shot.id, patch);
    }
  }

  if (deleteFile && projectDb.countShotFramesByRelPath(deleted.relPath) === 0) {
    try {
      const absPath = RelativePathGuard.assertShotFrameDeletable(projectRoot, deleted.relPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // Ignore if file already missing on disk.
    }
  }

  return {
    deleted: true,
    sha256: deleted.sha256,
    relPath: deleted.relPath,
  };
}
