import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nativeImage } from 'electron';
import { computeFileSha256 } from '@airdirector/core';
import { runFfmpegCommand } from '@airdirector/engines';

const IMAGE_THUMB_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp',
  '.gif',
  '.tif',
  '.tiff',
]);

const VIDEO_THUMB_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const THUMB_CACHE_VERSION = 'v2';
const THUMB_MAX_DIM = 1280;
const MAX_CONCURRENT_VIDEO_THUMBS = 3;

export function isThumbnailableImage(filePath: string): boolean {
  return IMAGE_THUMB_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isThumbnailableVideo(filePath: string): boolean {
  return VIDEO_THUMB_EXTS.has(path.extname(filePath).toLowerCase());
}

export function isThumbnailableMedia(filePath: string): boolean {
  return isThumbnailableImage(filePath) || isThumbnailableVideo(filePath);
}

/**
 * Resolves the SHA-256 content-addressed JPEG thumbnail path inside `<cacheDir>/thumbs/v2/<ab>/<sha256>.jpg`.
 */
export function resolveThumbnailPath(cacheDir: string, sha256: string): string | null {
  const clean = sha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(clean)) return null;
  return path.join(cacheDir, 'thumbs', THUMB_CACHE_VERSION, clean.slice(0, 2), `${clean}.jpg`);
}

function resolveLegacyThumbnailPath(cacheDir: string, sha256: string): string | null {
  const clean = sha256.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(clean)) return null;
  return path.join(cacheDir, 'thumbs', clean.slice(0, 2), `${clean}.jpg`);
}

function resolveFfmpegExecutable(): string {
  const candidates = [
    process.env.FFMPEG_PATH,
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return 'ffmpeg';
}

export class ThumbnailService {
  private readonly inflight = new Map<string, Promise<string | null>>();
  private activeVideoJobs = 0;
  private readonly videoQueue: Array<() => void> = [];

  constructor(private readonly getCacheDir: () => string) {}

  getExistingThumbnailPath(sha256: string): string | null {
    const thumbPath = resolveThumbnailPath(this.getCacheDir(), sha256);
    if (!thumbPath) return null;
    try {
      if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0) {
        return thumbPath;
      }
    } catch {
      // ignore
    }
    return null;
  }

  /**
   * Ensures a JPEG thumbnail exists for the given media file (image resize or video first frame).
   * Deduplicates concurrent calls for the same SHA-256.
   */
  async ensureThumbnail(absFilePath: string, knownSha256?: string | null): Promise<string | null> {
    if (!isThumbnailableMedia(absFilePath)) return null;
    try {
      if (!fs.existsSync(absFilePath) || !fs.statSync(absFilePath).isFile()) {
        return null;
      }
    } catch {
      return null;
    }

    const sha256 =
      knownSha256 && SHA256_HEX_RE.test(knownSha256.trim())
        ? knownSha256.trim().toLowerCase()
        : await computeFileSha256(absFilePath).catch(() => null);
    if (!sha256) return null;

    const existing = this.getExistingThumbnailPath(sha256);
    if (existing) return existing;

    const inflightKey = `${this.getCacheDir()}:${sha256}`;
    const pending = this.inflight.get(inflightKey);
    if (pending) return pending;

    const task = this.generateAndStore(absFilePath, sha256).finally(() => {
      this.inflight.delete(inflightKey);
    });
    this.inflight.set(inflightKey, task);
    return task;
  }

  /**
   * Stores an already-rendered image buffer (e.g. a Blender 3D venue isometric preview PNG)
   * directly into the content-addressed JPEG thumbnail cache keyed by the asset's SHA-256.
   */
  storeThumbnailFromBuffer(sha256: string, imageBuffer: Buffer): string | null {
    const thumbPath = resolveThumbnailPath(this.getCacheDir(), sha256);
    if (!thumbPath || imageBuffer.length === 0) return null;
    fs.mkdirSync(path.dirname(thumbPath), { recursive: true });
    const tmpPath = `${thumbPath}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`;
    try {
      const img = nativeImage.createFromBuffer(imageBuffer);
      if (img.isEmpty()) return null;
      const size = img.getSize();
      const resized =
        size.width > THUMB_MAX_DIM || size.height > THUMB_MAX_DIM
          ? img.resize(
              size.width >= size.height ? { width: THUMB_MAX_DIM } : { height: THUMB_MAX_DIM }
            )
          : img;
      const jpegBuf = resized.toJPEG(88);
      if (jpegBuf.length === 0) return null;
      fs.writeFileSync(tmpPath, jpegBuf);
      fs.renameSync(tmpPath, thumbPath);
      return thumbPath;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      return null;
    }
  }

  /**
   * Removes the cached thumbnail for a SHA-256 when its main resource is deleted/orphaned.
   */
  deleteThumbnail(sha256: string): boolean {
    const cacheDir = this.getCacheDir();
    const candidates = [
      resolveThumbnailPath(cacheDir, sha256),
      resolveLegacyThumbnailPath(cacheDir, sha256),
    ].filter((p): p is string => Boolean(p));
    let deleted = false;
    for (const thumbPath of candidates) {
      try {
        if (fs.existsSync(thumbPath)) {
          fs.unlinkSync(thumbPath);
          deleted = true;
        }
      } catch {
        // Best-effort cleanup
      }
    }
    return deleted;
  }

  /**
   * Pre-warms thumbnails in the background for a batch of media files (e.g. after import/relink/verify).
   */
  prewarmBatch(items: Array<{ absPath: string; sha256?: string | null }>): void {
    for (const item of items) {
      if (!isThumbnailableMedia(item.absPath)) continue;
      void this.ensureThumbnail(item.absPath, item.sha256).catch(() => {
        // Non-fatal background warm-up
      });
    }
  }

  private async generateAndStore(absFilePath: string, sha256: string): Promise<string | null> {
    const thumbPath = resolveThumbnailPath(this.getCacheDir(), sha256);
    if (!thumbPath) return null;

    fs.mkdirSync(path.dirname(thumbPath), { recursive: true });
    const tmpPath = `${thumbPath}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`;

    try {
      if (isThumbnailableImage(absFilePath)) {
        const img = nativeImage.createFromPath(absFilePath);
        if (img.isEmpty()) return null;
        const size = img.getSize();
        const resized =
          size.width > THUMB_MAX_DIM || size.height > THUMB_MAX_DIM
            ? img.resize(
                size.width >= size.height ? { width: THUMB_MAX_DIM } : { height: THUMB_MAX_DIM }
              )
            : img;
        const jpegBuf = resized.toJPEG(86);
        if (jpegBuf.length === 0) return null;
        fs.writeFileSync(tmpPath, jpegBuf);
        fs.renameSync(tmpPath, thumbPath);
        return thumbPath;
      }

      if (isThumbnailableVideo(absFilePath)) {
        await this.withVideoSlot(async () => {
          const ffmpegBin = resolveFfmpegExecutable();
          const args = [
            '-y',
            '-i',
            absFilePath,
            '-frames:v',
            '1',
            '-vf',
            `scale='min(${THUMB_MAX_DIM},iw)':'min(${THUMB_MAX_DIM},ih)':force_original_aspect_ratio=decrease`,
            '-q:v',
            '3',
            tmpPath,
          ];
          const res = await runFfmpegCommand(args, undefined, ffmpegBin);
          if (res.exitCode !== 0 || !fs.existsSync(tmpPath) || fs.statSync(tmpPath).size === 0) {
            throw new Error(`ffmpeg thumbnail failed (exit ${res.exitCode})`);
          }
          fs.renameSync(tmpPath, thumbPath);
        });
        return fs.existsSync(thumbPath) ? thumbPath : null;
      }

      return null;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      return null;
    }
  }

  private async withVideoSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeVideoJobs >= MAX_CONCURRENT_VIDEO_THUMBS) {
      await new Promise<void>((resolve) => {
        this.videoQueue.push(resolve);
      });
    }
    this.activeVideoJobs += 1;
    try {
      return await fn();
    } finally {
      this.activeVideoJobs -= 1;
      const next = this.videoQueue.shift();
      if (next) next();
    }
  }
}
