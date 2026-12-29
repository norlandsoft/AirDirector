import fs from 'node:fs';
import path from 'node:path';

export const DELETE_ALLOWLIST_PREFIXES = ['02_takes/', '03_edit/'] as const;
export const SHOT_FRAMES_PREFIX = '02_frames/' as const;
export const STORY_SKETCHES_PREFIX = '01_brief/story_sketches/' as const;
export const PROJECT_ASSETS_PREFIX = '01_brief/assets/' as const;

export class PathGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathGuardError';
  }
}

export class RelativePathGuard {
  /**
   * Validates that a POSIX relative path contains no absolute root,
   * drive prefix, backslashes, null bytes, or `..` traversal segments.
   */
  static assertValidRelPath(relPath: string): string {
    if (!relPath || typeof relPath !== 'string') {
      throw new PathGuardError('Relative path must be a non-empty string.');
    }
    if (relPath.includes('\0')) {
      throw new PathGuardError('Relative path must not contain null bytes.');
    }
    if (relPath.startsWith('/')) {
      throw new PathGuardError(`Absolute POSIX path forbidden: "${relPath}"`);
    }
    if (/^[a-zA-Z]:/.test(relPath)) {
      throw new PathGuardError(`Windows drive path forbidden: "${relPath}"`);
    }
    if (relPath.includes('\\')) {
      throw new PathGuardError(`Backslash separator forbidden (use POSIX /): "${relPath}"`);
    }
    if (relPath.split('/').includes('..')) {
      throw new PathGuardError(`Path traversal forbidden: "${relPath}"`);
    }

    const normalized = path.posix.normalize(relPath);
    if (normalized === '.' || normalized.startsWith('..') || normalized.split('/').includes('..')) {
      throw new PathGuardError(`Path traversal forbidden: "${relPath}"`);
    }
    if (normalized.startsWith('/')) {
      throw new PathGuardError(`Normalized path escaped to root: "${relPath}"`);
    }
    return normalized;
  }

  /**
   * Converts an absolute path inside `projectRoot` into a safe POSIX relative path.
   * Also rejects symlinks that resolve outside `projectRoot`.
   */
  static toProjectRelative(absPath: string, projectRoot: string): string {
    const resolvedRoot = path.resolve(projectRoot);
    const resolvedTarget = path.resolve(absPath);

    const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync(resolvedRoot) : resolvedRoot;
    const realTarget = fs.existsSync(resolvedTarget) ? fs.realpathSync(resolvedTarget) : resolvedTarget;

    const rel = path.relative(realRoot, realTarget);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new PathGuardError(
        `Path "${absPath}" escapes project root "${projectRoot}".`
      );
    }

    const posixRel = rel.split(path.sep).join('/');
    return RelativePathGuard.assertValidRelPath(posixRel);
  }

  /**
   * Resolves a validated POSIX relative path strictly inside `projectRoot`.
   */
  static resolveInsideProject(projectRoot: string, relPath: string): string {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    const resolvedRoot = path.resolve(projectRoot);
    const resolvedTarget = path.resolve(resolvedRoot, ...safeRel.split('/'));

    const rel = path.relative(resolvedRoot, resolvedTarget);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new PathGuardError(`Resolved path escapes project root: "${relPath}"`);
    }

    if (fs.existsSync(resolvedRoot) && fs.existsSync(resolvedTarget)) {
      const realRoot = fs.realpathSync(resolvedRoot);
      const realTarget = fs.realpathSync(resolvedTarget);
      const realRel = path.relative(realRoot, realTarget);
      if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
        throw new PathGuardError(`Symlink escapes project root: "${relPath}"`);
      }
    }

    return resolvedTarget;
  }

  /**
   * Returns true if a relative path resides inside the dedicated shot start/end frame store (`02_frames/`).
   */
  static isShotFrameRelPath(relPath: string): boolean {
    if (!relPath || typeof relPath !== 'string') return false;
    try {
      const safeRel = RelativePathGuard.assertValidRelPath(relPath);
      return safeRel.startsWith(SHOT_FRAMES_PREFIX) && safeRel.length > SHOT_FRAMES_PREFIX.length;
    } catch {
      return false;
    }
  }

  /**
   * Returns true if a relative path resides inside the dedicated story sketch store (`01_brief/story_sketches/`).
   */
  static isStorySketchRelPath(relPath: string): boolean {
    if (!relPath || typeof relPath !== 'string') return false;
    try {
      const safeRel = RelativePathGuard.assertValidRelPath(relPath);
      return safeRel.startsWith(STORY_SKETCHES_PREFIX) && safeRel.length > STORY_SKETCHES_PREFIX.length;
    } catch {
      return false;
    }
  }

  /**
   * Strictly validates that a shot start/end frame path resides inside `02_frames/`
   * and NEVER points into the project resource asset library (`01_brief/assets/`).
   */
  static assertShotFrameRelPath(relPath: string): string {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    if (!safeRel.startsWith(SHOT_FRAMES_PREFIX) || safeRel.length <= SHOT_FRAMES_PREFIX.length) {
      throw new PathGuardError(
        `Shot start/end frame path must reside under "${SHOT_FRAMES_PREFIX}" (isolated from resource assets): "${safeRel}"`
      );
    }
    return safeRel;
  }

  /**
   * Strictly validates that a resource asset path does NOT reside inside `02_frames/`.
   */
  static assertResourceAssetRelPath(relPath: string): string {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    if (safeRel.startsWith(SHOT_FRAMES_PREFIX)) {
      throw new PathGuardError(
        `Resource asset path cannot access isolated shot frame storage ("${SHOT_FRAMES_PREFIX}"): "${safeRel}"`
      );
    }
    return safeRel;
  }

  /**
   * Ensures a shot frame deletion target resides strictly inside `02_frames/`.
   */
  static assertShotFrameDeletable(projectRoot: string, relPath: string): string {
    const safeRel = RelativePathGuard.assertShotFrameRelPath(relPath);
    return RelativePathGuard.resolveInsideProject(projectRoot, safeRel);
  }

  /**
   * Ensures a destructive deletion target resides strictly inside
   * `02_takes/` or `03_edit/` within the project root.
   */
  static assertDeletable(projectRoot: string, relPath: string): string {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    const allowed = DELETE_ALLOWLIST_PREFIXES.some((prefix) =>
      safeRel.startsWith(prefix) && safeRel.length > prefix.length
    );
    if (!allowed) {
      throw new PathGuardError(
        `Deletion denied outside allowlist (${DELETE_ALLOWLIST_PREFIXES.join(', ')}): "${safeRel}"`
      );
    }
    return RelativePathGuard.resolveInsideProject(projectRoot, safeRel);
  }
}
