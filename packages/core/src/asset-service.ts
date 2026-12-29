import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  mapGlobalToProjectCategory,
  type AssetMediaFormat,
  type AssetQueryInput,
  type AssetTagCount,
  type ChapterStorylineDoc,
  type GlobalAssetCategory,
  type GlobalAssetListResponse,
  type GlobalAssetRecord,
  type ImportAssetsResult,
  type ImportGlobalAssetsInput,
  type ImportProjectAssetsInput,
  type LinkGlobalAssetInput,
  type ProjectAssetCategory,
  type ProjectAssetListResponse,
  type ProjectAssetRecord,
  type PromoteProjectAssetInput,
  type RelinkOfflineResult,
  type UpdateGlobalAssetInput,
  type UpdateProjectAssetInput,
  type VerifyChecksumsResult,
} from '@airdirector/shared';
import type { LibraryDB, ProjectDB, StoredProjectAsset } from './database.js';
import { computeFileSha256 } from './hashing.js';
import { RelativePathGuard } from './path-guard.js';

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.cube': 'application/x-cube-lut',
  '.3dl': 'application/x-3dl-lut',
  '.tscn': 'application/x-godot-scene',
  '.tres': 'application/x-godot-resource',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.fbx': 'application/octet-stream',
  '.obj': 'text/plain',
  '.blend': 'application/x-blender',
  '.py': 'text/x-python',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.srt': 'text/plain',
};

export function detectMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

export function classifyMediaFormat(mimeType: string, fileName: string): Exclude<AssetMediaFormat, 'all'> {
  const ext = path.extname(fileName).toLowerCase();
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (['.tscn', '.tres', '.glb', '.gltf', '.fbx', '.obj', '.blend'].includes(ext)) return 'rig';
  return 'other';
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName);
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  const cleanStem = stem.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'asset';
  const cleanExt = ext.replace(/[\\/:*?"<>|]+/g, '').toLowerCase();
  return `${cleanStem}${cleanExt}`;
}

function deriveTitleFromFileName(fileName: string): string {
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length);
  return stem.replace(/[_-]+/g, ' ').trim() || fileName;
}

function allocateUniqueDestPath(destDir: string, fileName: string, sha256: string): string {
  const safeName = sanitizeFileName(fileName);
  const candidate = path.join(destDir, safeName);
  if (!fs.existsSync(candidate)) {
    return candidate;
  }
  const ext = path.extname(safeName);
  const stem = safeName.slice(0, safeName.length - ext.length);
  const shortHash = sha256.slice(0, 8);
  return path.join(destDir, `${stem}_${shortHash}${ext}`);
}

const PROJECT_VIDEO_OUTPUT_DIRS = new Set(['02_takes', '03_edit', '04_out']);
const SHOT_FRAMES_DIR_NAME = '02_frames';

const STORYLINE_ASSET_TAGS = new Set([
  '故事素描',
  '故事线手稿',
  '素描手稿',
  '故事白模',
  '故事线白模',
]);

const STORYLINE_ASSET_GENERATORS = new Set([
  'agent-cli:storyline-sketch',
  'agent-cli:blender-clay',
  'blender:cli',
]);

const STORYLINE_BEAT_KEY_RE = /_beat_\d+_/i;

export function extractStorylineFileRelPaths(
  storyline: ChapterStorylineDoc | null | undefined
): string[] {
  const out = new Set<string>();
  const beats = storyline?.beats ?? [];
  for (const beat of beats) {
    if (beat.sketchPngRelPath) out.add(beat.sketchPngRelPath);
    if (beat.sketch2PngRelPath) out.add(beat.sketch2PngRelPath);
    if (beat.blenderClayRelPath) out.add(beat.blenderClayRelPath);
    if (beat.blenderScriptRelPath) out.add(beat.blenderScriptRelPath);
    if (beat.blenderBlendRelPath) out.add(beat.blenderBlendRelPath);
  }
  return Array.from(out);
}

function collectStorylineReferencedRelPaths(projectDb: ProjectDB): Set<string> {
  const relPaths = new Set<string>();
  for (const ch of projectDb.listChapters()) {
    for (const rel of extractStorylineFileRelPaths(ch.storyline)) {
      relPaths.add(rel);
    }
  }
  return relPaths;
}

const LEGACY_STORYLINE_CLEANUP_PREFIXES = [
  '01_brief/assets/concept_drafts/',
  '01_brief/assets/camera_designs/',
] as const;

function isDeletableStorylineFileRelPath(relPath: string): boolean {
  if (RelativePathGuard.isStorySketchRelPath(relPath)) return true;
  try {
    const safeRel = RelativePathGuard.assertValidRelPath(relPath);
    return LEGACY_STORYLINE_CLEANUP_PREFIXES.some(
      (prefix) => safeRel.startsWith(prefix) && safeRel.length > prefix.length
    );
  } catch {
    return false;
  }
}

/**
 * Deletes orphaned story sketch files (and any legacy `project_assets` rows referencing them)
 * once they are removed from a chapter storyline or when the chapter/storyline is deleted.
 * Strictly guards allowed subdirectories (`01_brief/story_sketches/` and legacy storyline
 * `concept_drafts/` / `camera_designs/`) and skips any file still referenced elsewhere.
 */
export async function cleanupOrphanedStorylineFiles(
  projectRoot: string,
  projectDb: ProjectDB,
  candidateRelPaths: readonly string[]
): Promise<{ deletedFiles: string[]; deletedAssetRows: number }> {
  const uniqueCandidates = Array.from(
    new Set(candidateRelPaths.map((p) => p.trim()).filter(Boolean))
  );
  if (uniqueCandidates.length === 0) {
    return { deletedFiles: [], deletedAssetRows: 0 };
  }

  const stillReferenced = collectStorylineReferencedRelPaths(projectDb);
  for (const ch of projectDb.listChapters()) {
    for (const ref of ch.storyline?.anchorPack?.defaultReferences ?? []) {
      if (ref.source === 'local' && ref.relPath) {
        stillReferenced.add(ref.relPath);
      }
    }
  }
  for (const shot of projectDb.listAllShots()) {
    for (const ref of shot.brief?.referenceAssets ?? []) {
      if (ref.source === 'local' && ref.relPath) {
        stillReferenced.add(ref.relPath);
      }
    }
  }

  const allStoredAssets = projectDb.listProjectAssets();
  const deletedFiles: string[] = [];
  let deletedAssetRows = 0;

  for (const relPath of uniqueCandidates) {
    if (stillReferenced.has(relPath)) continue;
    if (!isDeletableStorylineFileRelPath(relPath)) continue;

    // Remove any legacy project_assets rows pointing to this removed storyline file
    for (const row of allStoredAssets) {
      if (row.relPath === relPath) {
        const removed = await projectDb.deleteProjectAsset(row.id);
        if (removed) deletedAssetRows += 1;
      }
    }

    try {
      const absPath = RelativePathGuard.resolveInsideProject(projectRoot, relPath);
      if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
        fs.unlinkSync(absPath);
        deletedFiles.push(relPath);
      }
    } catch {
      // Ignore if file was already removed or invalid
    }
  }

  return { deletedFiles, deletedAssetRows };
}

/**
 * Identifies storyline-associated scene sketches (and legacy storyline clay/bpy files)
 * so they remain bound to chapter storylines and are never shown in the project Asset Library.
 */
export function isStorylineBoundProjectAsset(
  item: Pick<StoredProjectAsset, 'relPath' | 'tags' | 'metadataJson'>,
  storylineRelPaths?: ReadonlySet<string>
): boolean {
  if (RelativePathGuard.isStorySketchRelPath(item.relPath)) {
    return true;
  }
  if (storylineRelPaths?.has(item.relPath)) {
    return true;
  }
  if (item.tags.some((t) => STORYLINE_ASSET_TAGS.has(t))) {
    return true;
  }
  if (item.metadataJson && item.metadataJson !== '{}') {
    try {
      const meta = JSON.parse(item.metadataJson) as Record<string, unknown>;
      const generator = typeof meta.generator === 'string' ? meta.generator.trim() : '';
      if (STORYLINE_ASSET_GENERATORS.has(generator)) {
        return true;
      }
      const conceptKey = typeof meta.conceptKey === 'string' ? meta.conceptKey.trim() : '';
      if (conceptKey && STORYLINE_BEAT_KEY_RE.test(conceptKey)) {
        return true;
      }
    } catch {
      // Ignore malformed metadata JSON
    }
  }
  return false;
}

function isIsolatedStorySketchFile(resolvedSrc: string, projectRoot?: string): boolean {
  if (projectRoot) {
    const resolvedProject = path.resolve(projectRoot);
    if (resolvedSrc.startsWith(resolvedProject + path.sep)) {
      const rel = path.relative(resolvedProject, resolvedSrc).split(path.sep).join('/');
      if (RelativePathGuard.isStorySketchRelPath(rel)) {
        return true;
      }
    }
  }
  return false;
}

function isIsolatedShotFrameFile(resolvedSrc: string, projectRoot?: string): boolean {
  if (projectRoot) {
    const resolvedProject = path.resolve(projectRoot);
    if (resolvedSrc.startsWith(resolvedProject + path.sep)) {
      const rel = path.relative(resolvedProject, resolvedSrc).split(path.sep);
      if (rel.length > 0 && rel[0] === SHOT_FRAMES_DIR_NAME) {
        return true;
      }
    }
  }

  let current = path.dirname(resolvedSrc);
  const rootPath = path.parse(current).root;
  while (current !== rootPath) {
    const base = path.basename(current);
    const parent = path.dirname(current);
    if (base === SHOT_FRAMES_DIR_NAME && fs.existsSync(path.join(parent, 'project.json'))) {
      return true;
    }
    if (parent === current) break;
    current = parent;
  }

  return false;
}

function isProjectVideoOutputFile(resolvedSrc: string, projectRoot?: string): boolean {
  const mimeType = detectMimeType(resolvedSrc);
  if (classifyMediaFormat(mimeType, path.basename(resolvedSrc)) !== 'video') {
    return false;
  }

  if (projectRoot) {
    const resolvedProject = path.resolve(projectRoot);
    if (resolvedSrc.startsWith(resolvedProject + path.sep)) {
      const rel = path.relative(resolvedProject, resolvedSrc).split(path.sep);
      if (rel.length > 0 && PROJECT_VIDEO_OUTPUT_DIRS.has(rel[0])) {
        return true;
      }
    }
  }

  let current = path.dirname(resolvedSrc);
  const rootPath = path.parse(current).root;
  while (current !== rootPath) {
    const base = path.basename(current);
    const parent = path.dirname(current);
    if (PROJECT_VIDEO_OUTPUT_DIRS.has(base) && fs.existsSync(path.join(parent, 'project.json'))) {
      return true;
    }
    if (parent === current) break;
    current = parent;
  }

  return false;
}

async function isFileIntact(absPath: string, expectedSha256: string): Promise<boolean> {
  if (!fs.existsSync(absPath)) return false;
  try {
    return (await computeFileSha256(absPath)) === expectedSha256;
  } catch {
    return false;
  }
}

function safeMoveFile(srcAbs: string, destAbs: string): void {
  if (path.resolve(srcAbs) === path.resolve(destAbs)) return;
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  try {
    fs.renameSync(srcAbs, destAbs);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      fs.copyFileSync(srcAbs, destAbs);
      fs.unlinkSync(srcAbs);
    } else {
      throw err;
    }
  }
}

function tryUnlink(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort rollback cleanup.
  }
}

interface FilterableAsset {
  sha256: string;
  category: string;
  title: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  tags: string[];
  updatedAt: string;
}

function computeCounts(
  assets: FilterableAsset[],
  managedTags: string[] = []
): {
  categoryCounts: Record<string, number>;
  tagCounts: AssetTagCount[];
} {
  const categoryCounts: Record<string, number> = {};
  const tagMap = new Map<string, number>();

  for (const tag of managedTags) {
    if (!tagMap.has(tag)) {
      tagMap.set(tag, 0);
    }
  }

  for (const asset of assets) {
    categoryCounts[asset.category] = (categoryCounts[asset.category] ?? 0) + 1;
    for (const tag of asset.tags) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }

  const tagCounts: AssetTagCount[] = Array.from(tagMap.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return { categoryCounts, tagCounts };
}

function applyQuery<T extends FilterableAsset>(assets: T[], query?: AssetQueryInput): T[] {
  let result = assets;

  if (query?.category && query.category !== 'all') {
    result = result.filter((a) => a.category === query.category);
  }

  if (query?.tags && query.tags.length > 0) {
    const required = query.tags.map((t) => t.toLowerCase());
    result = result.filter((a) => required.every((req) => a.tags.includes(req)));
  }

  if (query?.format && query.format !== 'all') {
    result = result.filter((a) => classifyMediaFormat(a.mimeType, a.fileName) === query.format);
  }

  if (query?.search && query.search.trim().length > 0) {
    const q = query.search.trim().toLowerCase();
    result = result.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.fileName.toLowerCase().includes(q) ||
        a.sha256.toLowerCase().includes(q) ||
        a.tags.some((t) => t.includes(q))
    );
  }

  const sortBy = query?.sortBy ?? 'updated_at';
  return [...result].sort((a, b) => {
    if (sortBy === 'title') return a.title.localeCompare(b.title);
    if (sortBy === 'size') return b.fileSizeBytes - a.fileSizeBytes;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function queryGlobalAssets(
  libraryDb: LibraryDB,
  query?: AssetQueryInput
): GlobalAssetListResponse {
  const all = libraryDb.listAssets();
  const { categoryCounts, tagCounts } = computeCounts(all, libraryDb.listManagedTags());
  const filtered = applyQuery(all, query);
  return {
    assets: filtered,
    categoryCounts,
    tagCounts,
    totalCount: all.length,
  };
}

export async function importGlobalAssets(
  libraryDir: string,
  libraryDb: LibraryDB,
  input: ImportGlobalAssetsInput
): Promise<ImportAssetsResult> {
  let imported = 0;
  let deduplicated = 0;
  let skipped = 0;
  const errors: string[] = [];

  const targetDir = RelativePathGuard.resolveInsideProject(libraryDir, input.category);
  fs.mkdirSync(targetDir, { recursive: true });

  for (const srcPath of input.filePaths) {
    let copiedDestAbs: string | null = null;
    try {
      const resolvedSrc = path.resolve(srcPath);
      if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
        skipped++;
        errors.push(`File not found: ${path.basename(srcPath)}`);
        continue;
      }

      if (isIsolatedShotFrameFile(resolvedSrc)) {
        skipped++;
        errors.push(
          `Skipped shot start/end frame "${path.basename(srcPath)}": shot frames are isolated in 02_frames/ and cannot be imported into the asset library.`
        );
        continue;
      }

      if (isProjectVideoOutputFile(resolvedSrc)) {
        skipped++;
        errors.push(
          `Skipped shot take / video output "${path.basename(srcPath)}": shot videos are managed separately per shot.`
        );
        continue;
      }

      const stat = fs.statSync(resolvedSrc);
      const sha256 = await computeFileSha256(resolvedSrc);
      const existing = libraryDb.getAsset(sha256);

      if (existing) {
        const existingAbs = RelativePathGuard.resolveInsideProject(libraryDir, existing.relPath);
        if (!(await isFileIntact(existingAbs, sha256))) {
          const restoreDir = RelativePathGuard.resolveInsideProject(libraryDir, existing.category);
          fs.mkdirSync(restoreDir, { recursive: true });
          const restoreDest = allocateUniqueDestPath(
            restoreDir,
            path.basename(existing.relPath) || path.basename(resolvedSrc),
            sha256
          );
          fs.copyFileSync(resolvedSrc, restoreDest);
          const restoredRel = RelativePathGuard.toProjectRelative(restoreDest, libraryDir);
          await libraryDb.setAssetRelPath(sha256, restoredRel);
        }
        await libraryDb.upsertAsset({
          sha256,
          category: existing.category,
          title: existing.title,
          relPath: existing.relPath,
          fileSizeBytes: existing.fileSizeBytes,
          mimeType: existing.mimeType,
          tags: input.tags,
        });
        deduplicated++;
        continue;
      }

      const destAbs = allocateUniqueDestPath(targetDir, path.basename(resolvedSrc), sha256);
      fs.copyFileSync(resolvedSrc, destAbs);
      copiedDestAbs = destAbs;
      const relPath = RelativePathGuard.toProjectRelative(destAbs, libraryDir);
      const mimeType = detectMimeType(destAbs);
      const title = deriveTitleFromFileName(path.basename(resolvedSrc));

      await libraryDb.upsertAsset({
        sha256,
        category: input.category,
        title,
        relPath,
        fileSizeBytes: stat.size,
        mimeType,
        tags: input.tags,
      });
      copiedDestAbs = null;
      imported++;
    } catch (err) {
      if (copiedDestAbs) {
        tryUnlink(copiedDestAbs);
      }
      skipped++;
      errors.push(
        `${path.basename(srcPath)}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return { imported, deduplicated, skipped, errors };
}

export async function updateGlobalAsset(
  libraryDir: string,
  libraryDb: LibraryDB,
  input: UpdateGlobalAssetInput
): Promise<GlobalAssetRecord | null> {
  const existing = libraryDb.getAsset(input.sha256);
  if (!existing) return null;

  let nextRelPath: string | undefined;
  let movedFromAbs: string | null = null;
  let movedToAbs: string | null = null;

  if (input.category && input.category !== existing.category) {
    const currentAbs = RelativePathGuard.resolveInsideProject(libraryDir, existing.relPath);
    if (fs.existsSync(currentAbs)) {
      const destDir = RelativePathGuard.resolveInsideProject(libraryDir, input.category);
      fs.mkdirSync(destDir, { recursive: true });
      const destAbs = allocateUniqueDestPath(destDir, path.basename(currentAbs), existing.sha256);
      safeMoveFile(currentAbs, destAbs);
      movedFromAbs = currentAbs;
      movedToAbs = destAbs;
      nextRelPath = RelativePathGuard.toProjectRelative(destAbs, libraryDir);
    }
  }

  try {
    return await libraryDb.updateAsset({
      sha256: input.sha256,
      title: input.title,
      category: input.category,
      relPath: nextRelPath,
      tags: input.tags,
    });
  } catch (err) {
    if (movedFromAbs && movedToAbs && fs.existsSync(movedToAbs)) {
      try {
        safeMoveFile(movedToAbs, movedFromAbs);
      } catch {
        // Best-effort rollback on DB failure.
      }
    }
    throw err;
  }
}

export async function deleteGlobalAsset(
  libraryDir: string,
  libraryDb: LibraryDB,
  sha256: string,
  deleteFile = false
): Promise<boolean> {
  const deleted = await libraryDb.deleteAsset(sha256);
  if (!deleted) return false;
  if (deleteFile) {
    try {
      const absPath = RelativePathGuard.resolveInsideProject(libraryDir, deleted.relPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // Do not fail DB deletion if file is already absent.
    }
  }
  return true;
}

export function queryProjectAssets(
  projectDb: ProjectDB,
  libraryDb: LibraryDB,
  query?: AssetQueryInput
): ProjectAssetListResponse {
  const storylineRelPaths = collectStorylineReferencedRelPaths(projectDb);
  const localStored = projectDb
    .listProjectAssets()
    .filter(
      (item) =>
        !RelativePathGuard.isShotFrameRelPath(item.relPath) &&
        !isStorylineBoundProjectAsset(item, storylineRelPaths)
    );
  const localRecords: ProjectAssetRecord[] = localStored.map((item) => ({
    id: item.id,
    source: 'local',
    sha256: item.sha256,
    category: item.category,
    globalCategory: null,
    title: item.title,
    fileName: item.relPath.split('/').pop() ?? item.relPath,
    relPath: item.relPath,
    fileSizeBytes: item.fileSizeBytes,
    mimeType: item.mimeType,
    metadataJson: item.metadataJson,
    integrityState: item.integrityState,
    tags: item.tags,
    shotId: null,
    linkId: null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }));

  const links = projectDb.listLinks();
  const linkedRecords: ProjectAssetRecord[] = links.map((link) => {
    const globalAsset = libraryDb.getAsset(link.assetSha256);
    const mappedCategory = mapGlobalToProjectCategory(
      (globalAsset?.category ?? link.assetCategory) as GlobalAssetCategory
    );
    const relPath = globalAsset?.relPath ?? link.hintRelPath;
    const fileName = relPath.split('/').pop() ?? relPath;
    return {
      id: `link:${link.id}`,
      source: 'global_link',
      sha256: link.assetSha256,
      category: mappedCategory,
      globalCategory: (globalAsset?.category ?? link.assetCategory) as GlobalAssetCategory,
      title: globalAsset?.title ?? deriveTitleFromFileName(fileName),
      fileName,
      relPath,
      fileSizeBytes: globalAsset?.fileSizeBytes ?? 0,
      mimeType: globalAsset?.mimeType ?? detectMimeType(fileName),
      metadataJson: globalAsset?.metadataJson ?? '{}',
      integrityState: globalAsset ? globalAsset.integrityState : 'missing',
      tags: globalAsset?.tags ?? [],
      shotId: link.shotId,
      linkId: link.id,
      createdAt: link.createdAt,
      updatedAt: globalAsset?.updatedAt ?? link.createdAt,
    };
  });

  const combined = [...localRecords, ...linkedRecords];
  const { categoryCounts, tagCounts } = computeCounts(combined, projectDb.listManagedTags());
  const filtered = applyQuery(combined, query);

  return {
    assets: filtered,
    categoryCounts,
    tagCounts,
    totalCount: combined.length,
    localCount: localRecords.length,
    linkedCount: linkedRecords.length,
  };
}

export async function importProjectAssets(
  projectRoot: string,
  projectDb: ProjectDB,
  input: ImportProjectAssetsInput
): Promise<ImportAssetsResult> {
  let imported = 0;
  let deduplicated = 0;
  let skipped = 0;
  const errors: string[] = [];

  const relCategoryDir = `01_brief/assets/${input.category}`;
  const targetDir = RelativePathGuard.resolveInsideProject(projectRoot, relCategoryDir);
  fs.mkdirSync(targetDir, { recursive: true });

  for (const srcPath of input.filePaths) {
    let copiedDestAbs: string | null = null;
    try {
      const resolvedSrc = path.resolve(srcPath);
      if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
        skipped++;
        errors.push(`File not found: ${path.basename(srcPath)}`);
        continue;
      }

      if (isIsolatedShotFrameFile(resolvedSrc, projectRoot)) {
        skipped++;
        errors.push(
          `Skipped shot start/end frame "${path.basename(srcPath)}": shot frames are isolated in 02_frames/ and cannot be imported into project resource images.`
        );
        continue;
      }

      if (isIsolatedStorySketchFile(resolvedSrc, projectRoot)) {
        skipped++;
        errors.push(
          `Skipped story sketch "${path.basename(srcPath)}": story scene sketches are bound to storylines in 01_brief/story_sketches/ and are not shown in the Asset Library.`
        );
        continue;
      }

      if (isProjectVideoOutputFile(resolvedSrc, projectRoot)) {
        skipped++;
        errors.push(
          `Skipped shot take / video output "${path.basename(srcPath)}": shot videos are managed separately per shot.`
        );
        continue;
      }

      const stat = fs.statSync(resolvedSrc);
      const sha256 = await computeFileSha256(resolvedSrc);
      const existing = projectDb.findProjectAssetBySha256(sha256);

      if (existing) {
        const existingAbs = RelativePathGuard.resolveInsideProject(projectRoot, existing.relPath);
        if (!(await isFileIntact(existingAbs, sha256))) {
          const restoreDir = RelativePathGuard.resolveInsideProject(
            projectRoot,
            `01_brief/assets/${existing.category}`
          );
          fs.mkdirSync(restoreDir, { recursive: true });
          const restoreDest = allocateUniqueDestPath(
            restoreDir,
            path.basename(existing.relPath) || path.basename(resolvedSrc),
            sha256
          );
          fs.copyFileSync(resolvedSrc, restoreDest);
          const restoredRel = RelativePathGuard.toProjectRelative(restoreDest, projectRoot);
          await projectDb.setProjectAssetRelPath(existing.id, restoredRel);
        }
        if (input.tags.length > 0) {
          const mergedTags = Array.from(new Set([...existing.tags, ...input.tags]));
          await projectDb.updateProjectAsset({ id: existing.id, tags: mergedTags });
        }
        deduplicated++;
        continue;
      }

      const destAbs = allocateUniqueDestPath(targetDir, path.basename(resolvedSrc), sha256);
      fs.copyFileSync(resolvedSrc, destAbs);
      copiedDestAbs = destAbs;
      const relPath = RelativePathGuard.toProjectRelative(destAbs, projectRoot);
      const mimeType = detectMimeType(destAbs);
      const title = deriveTitleFromFileName(path.basename(resolvedSrc));

      await projectDb.upsertProjectAsset({
        id: `pa-${crypto.randomUUID().slice(0, 12)}`,
        sha256,
        category: input.category,
        title,
        relPath,
        fileSizeBytes: stat.size,
        mimeType,
        tags: input.tags,
      });
      copiedDestAbs = null;
      imported++;
    } catch (err) {
      if (copiedDestAbs) {
        tryUnlink(copiedDestAbs);
      }
      skipped++;
      errors.push(
        `${path.basename(srcPath)}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return { imported, deduplicated, skipped, errors };
}

export async function updateProjectAsset(
  projectRoot: string,
  projectDb: ProjectDB,
  input: UpdateProjectAssetInput
): Promise<StoredProjectAsset | null> {
  const existing = projectDb.getProjectAsset(input.id);
  if (!existing) return null;

  let nextRelPath: string | undefined;
  let movedFromAbs: string | null = null;
  let movedToAbs: string | null = null;

  if (input.category && input.category !== existing.category) {
    const currentAbs = RelativePathGuard.resolveInsideProject(projectRoot, existing.relPath);
    if (fs.existsSync(currentAbs)) {
      const destDir = RelativePathGuard.resolveInsideProject(
        projectRoot,
        `01_brief/assets/${input.category}`
      );
      fs.mkdirSync(destDir, { recursive: true });
      const destAbs = allocateUniqueDestPath(destDir, path.basename(currentAbs), existing.sha256);
      safeMoveFile(currentAbs, destAbs);
      movedFromAbs = currentAbs;
      movedToAbs = destAbs;
      nextRelPath = RelativePathGuard.toProjectRelative(destAbs, projectRoot);
    }
  }

  try {
    return await projectDb.updateProjectAsset({
      id: input.id,
      title: input.title,
      category: input.category,
      relPath: nextRelPath,
      tags: input.tags,
    });
  } catch (err) {
    if (movedFromAbs && movedToAbs && fs.existsSync(movedToAbs)) {
      try {
        safeMoveFile(movedToAbs, movedFromAbs);
      } catch {
        // Best-effort rollback on DB failure.
      }
    }
    throw err;
  }
}

export async function deleteProjectAsset(
  projectRoot: string,
  projectDb: ProjectDB,
  id: string,
  deleteFile = false
): Promise<boolean> {
  const deleted = await projectDb.deleteProjectAsset(id);
  if (!deleted) return false;
  if (deleteFile) {
    try {
      const absPath = RelativePathGuard.resolveInsideProject(projectRoot, deleted.relPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // Ignore if file already missing.
    }
  }
  return true;
}

export async function linkGlobalAssetToProject(
  libraryDb: LibraryDB,
  projectDb: ProjectDB,
  projectId: string,
  projectTitle: string,
  input: LinkGlobalAssetInput
): Promise<boolean> {
  const asset = libraryDb.getAsset(input.sha256);
  if (!asset) {
    throw new Error('Asset not found in global library.');
  }

  const targetShotId = input.shotId ?? null;
  const existing = projectDb
    .listLinks()
    .find((l) => l.assetSha256 === asset.sha256 && l.shotId === targetShotId);

  if (!existing) {
    await projectDb.addLink({
      id: `lnk-${crypto.randomUUID().slice(0, 12)}`,
      shotId: targetShotId,
      assetSha256: asset.sha256,
      assetCategory: asset.category,
      hintRelPath: asset.relPath,
    });
  }

  await libraryDb.upsertProjectRef({
    assetSha256: asset.sha256,
    projectId,
    projectTitle,
  });

  return !existing;
}

export async function unlinkProjectAsset(
  libraryDb: LibraryDB,
  projectDb: ProjectDB,
  projectId: string,
  linkId: string
): Promise<boolean> {
  const res = await projectDb.deleteLink(linkId);
  if (!res.deleted) return false;
  if (res.assetSha256 && !projectDb.hasLinkForSha256(res.assetSha256)) {
    await libraryDb.removeProjectRef(res.assetSha256, projectId);
  }
  return true;
}

export async function promoteProjectAssetToLibrary(
  projectRoot: string,
  projectDb: ProjectDB,
  libraryDir: string,
  libraryDb: LibraryDB,
  projectId: string,
  projectTitle: string,
  input: PromoteProjectAssetInput
): Promise<GlobalAssetRecord> {
  const localAsset = projectDb.getProjectAsset(input.assetId);
  if (!localAsset) {
    throw new Error('Project asset not found.');
  }

  const srcAbs = RelativePathGuard.resolveInsideProject(projectRoot, localAsset.relPath);
  if (!fs.existsSync(srcAbs)) {
    throw new Error('Source file is missing on disk.');
  }

  const mergedTags = Array.from(new Set([...localAsset.tags, ...(input.extraTags ?? [])]));
  const existing = libraryDb.getAsset(localAsset.sha256);

  if (existing) {
    const existingAbs = RelativePathGuard.resolveInsideProject(libraryDir, existing.relPath);
    if (!(await isFileIntact(existingAbs, existing.sha256))) {
      const restoreDir = RelativePathGuard.resolveInsideProject(libraryDir, existing.category);
      fs.mkdirSync(restoreDir, { recursive: true });
      const restoreDest = allocateUniqueDestPath(
        restoreDir,
        path.basename(existing.relPath) || path.basename(srcAbs),
        existing.sha256
      );
      fs.copyFileSync(srcAbs, restoreDest);
      const restoredRel = RelativePathGuard.toProjectRelative(restoreDest, libraryDir);
      await libraryDb.setAssetRelPath(existing.sha256, restoredRel);
    }
    const { record } = await libraryDb.upsertAsset({
      sha256: existing.sha256,
      category: existing.category,
      title: existing.title,
      relPath: existing.relPath,
      fileSizeBytes: existing.fileSizeBytes,
      mimeType: existing.mimeType,
      tags: mergedTags,
    });
    await libraryDb.upsertProjectRef({
      assetSha256: record.sha256,
      projectId,
      projectTitle,
    });
    return record;
  }

  const targetDir = RelativePathGuard.resolveInsideProject(libraryDir, input.targetCategory);
  fs.mkdirSync(targetDir, { recursive: true });
  const destAbs = allocateUniqueDestPath(targetDir, path.basename(srcAbs), localAsset.sha256);
  fs.copyFileSync(srcAbs, destAbs);
  const relPath = RelativePathGuard.toProjectRelative(destAbs, libraryDir);

  try {
    const { record } = await libraryDb.upsertAsset({
      sha256: localAsset.sha256,
      category: input.targetCategory,
      title: localAsset.title,
      relPath,
      fileSizeBytes: localAsset.fileSizeBytes,
      mimeType: localAsset.mimeType,
      metadataJson: localAsset.metadataJson,
      tags: mergedTags,
    });

    await libraryDb.upsertProjectRef({
      assetSha256: record.sha256,
      projectId,
      projectTitle,
    });

    return record;
  } catch (err) {
    tryUnlink(destAbs);
    throw err;
  }
}

export async function verifyGlobalChecksums(
  libraryDir: string,
  libraryDb: LibraryDB
): Promise<VerifyChecksumsResult> {
  const assets = libraryDb.listAssets();
  let ok = 0;
  let missing = 0;
  let corrupted = 0;

  for (const asset of assets) {
    try {
      const absPath = RelativePathGuard.resolveInsideProject(libraryDir, asset.relPath);
      if (!fs.existsSync(absPath)) {
        await libraryDb.setIntegrityState(asset.sha256, 'missing');
        missing++;
        continue;
      }
      const actualHash = await computeFileSha256(absPath);
      if (actualHash === asset.sha256) {
        await libraryDb.setIntegrityState(asset.sha256, 'ok');
        ok++;
      } else {
        await libraryDb.setIntegrityState(asset.sha256, 'corrupted');
        corrupted++;
      }
    } catch {
      await libraryDb.setIntegrityState(asset.sha256, 'missing');
      missing++;
    }
  }

  return { total: assets.length, ok, missing, corrupted };
}

export async function verifyProjectAssetChecksums(
  projectRoot: string,
  projectDb: ProjectDB
): Promise<VerifyChecksumsResult> {
  const assets = projectDb.listProjectAssets();
  let ok = 0;
  let missing = 0;
  let corrupted = 0;

  for (const asset of assets) {
    try {
      const absPath = RelativePathGuard.resolveInsideProject(projectRoot, asset.relPath);
      if (!fs.existsSync(absPath)) {
        await projectDb.setProjectAssetIntegrity(asset.id, 'missing');
        missing++;
        continue;
      }
      const actualHash = await computeFileSha256(absPath);
      if (actualHash === asset.sha256) {
        await projectDb.setProjectAssetIntegrity(asset.id, 'ok');
        ok++;
      } else {
        await projectDb.setProjectAssetIntegrity(asset.id, 'corrupted');
        corrupted++;
      }
    } catch {
      await projectDb.setProjectAssetIntegrity(asset.id, 'missing');
      missing++;
    }
  }

  return { total: assets.length, ok, missing, corrupted };
}

function collectFilesRecursive(rootDir: string, maxFiles = 5000): string[] {
  const results: string[] = [];
  const stack: string[] = [path.resolve(rootDir)];

  while (stack.length > 0 && results.length < maxFiles) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
        if (results.length >= maxFiles) break;
      }
    }
  }

  return results;
}

export async function relinkGlobalOffline(
  libraryDir: string,
  libraryDb: LibraryDB,
  scanRootDir: string
): Promise<RelinkOfflineResult> {
  const missingAssets = libraryDb
    .listAssets()
    .filter((a) => a.integrityState !== 'ok' || !fs.existsSync(path.join(libraryDir, a.relPath)));

  if (missingAssets.length === 0) {
    return { scannedFiles: 0, relinked: 0, stillMissing: 0 };
  }

  const missingBySha = new Map(missingAssets.map((a) => [a.sha256, a]));
  const files = collectFilesRecursive(scanRootDir);
  let relinked = 0;

  for (const filePath of files) {
    if (missingBySha.size === 0) break;
    try {
      const resolvedCandidate = path.resolve(filePath);
      if (isIsolatedShotFrameFile(resolvedCandidate)) continue;
      const hash = await computeFileSha256(filePath);
      const target = missingBySha.get(hash);
      if (!target) continue;

      let nextRelPath: string;
      const resolvedLib = path.resolve(libraryDir);
      const resolvedFile = path.resolve(filePath);
      if (resolvedFile.startsWith(resolvedLib + path.sep)) {
        nextRelPath = RelativePathGuard.toProjectRelative(resolvedFile, libraryDir);
      } else {
        const destDir = RelativePathGuard.resolveInsideProject(libraryDir, target.category);
        fs.mkdirSync(destDir, { recursive: true });
        const destAbs = allocateUniqueDestPath(destDir, path.basename(resolvedFile), hash);
        fs.copyFileSync(resolvedFile, destAbs);
        nextRelPath = RelativePathGuard.toProjectRelative(destAbs, libraryDir);
      }

      await libraryDb.setAssetRelPath(target.sha256, nextRelPath);
      missingBySha.delete(hash);
      relinked++;
    } catch {
      // Skip unreadable files safely.
    }
  }

  return {
    scannedFiles: files.length,
    relinked,
    stillMissing: missingBySha.size,
  };
}

export async function relinkProjectAssetsOffline(
  projectRoot: string,
  projectDb: ProjectDB,
  scanRootDir: string
): Promise<RelinkOfflineResult> {
  const missingAssets = projectDb
    .listProjectAssets()
    .filter((a) => a.integrityState !== 'ok' || !fs.existsSync(path.join(projectRoot, a.relPath)));

  if (missingAssets.length === 0) {
    return { scannedFiles: 0, relinked: 0, stillMissing: 0 };
  }

  const missingBySha = new Map<string, typeof missingAssets>();
  for (const asset of missingAssets) {
    const list = missingBySha.get(asset.sha256) ?? [];
    list.push(asset);
    missingBySha.set(asset.sha256, list);
  }

  const files = collectFilesRecursive(scanRootDir);
  let relinked = 0;

  for (const filePath of files) {
    if (missingBySha.size === 0) break;
    try {
      const resolvedFile = path.resolve(filePath);
      if (isIsolatedShotFrameFile(resolvedFile, projectRoot)) continue;
      const hash = await computeFileSha256(filePath);
      const targets = missingBySha.get(hash);
      if (!targets || targets.length === 0) continue;

      const resolvedRoot = path.resolve(projectRoot);

      for (const target of targets) {
        let nextRelPath: string;
        if (resolvedFile.startsWith(resolvedRoot + path.sep)) {
          nextRelPath = RelativePathGuard.toProjectRelative(resolvedFile, projectRoot);
        } else {
          const destDir = RelativePathGuard.resolveInsideProject(
            projectRoot,
            `01_brief/assets/${target.category}`
          );
          fs.mkdirSync(destDir, { recursive: true });
          const destAbs = allocateUniqueDestPath(destDir, path.basename(resolvedFile), hash);
          fs.copyFileSync(resolvedFile, destAbs);
          nextRelPath = RelativePathGuard.toProjectRelative(destAbs, projectRoot);
        }
        await projectDb.setProjectAssetRelPath(target.id, nextRelPath);
        relinked++;
      }
      missingBySha.delete(hash);
    } catch {
      // Skip unreadable files safely.
    }
  }

  let stillMissing = 0;
  for (const list of missingBySha.values()) {
    stillMissing += list.length;
  }

  return {
    scannedFiles: files.length,
    relinked,
    stillMissing,
  };
}

export interface SaveGeneratedAssetInput {
  data: Buffer;
  fileName: string;
  title?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface SaveGeneratedAssetResult {
  sha256: string;
  relPath: string;
  fileName: string;
  title: string;
  category: string;
  deduplicated: boolean;
  assetId?: string;
}

export async function saveGeneratedGlobalAsset(
  libraryDir: string,
  libraryDb: LibraryDB,
  category: GlobalAssetCategory,
  input: SaveGeneratedAssetInput
): Promise<SaveGeneratedAssetResult> {
  const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
  const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
  const existing = libraryDb.getAsset(sha256);

  if (existing) {
    const existingAbs = RelativePathGuard.resolveInsideProject(libraryDir, existing.relPath);
    let relPath = existing.relPath;
    if (!(await isFileIntact(existingAbs, sha256))) {
      const restoreDir = RelativePathGuard.resolveInsideProject(libraryDir, existing.category);
      fs.mkdirSync(restoreDir, { recursive: true });
      const restoreDest = allocateUniqueDestPath(
        restoreDir,
        path.basename(existing.relPath) || input.fileName,
        sha256
      );
      fs.writeFileSync(restoreDest, input.data);
      relPath = RelativePathGuard.toProjectRelative(restoreDest, libraryDir);
      await libraryDb.setAssetRelPath(sha256, relPath);
    }
    if (tags.length > 0) {
      await libraryDb.upsertAsset({
        sha256,
        category: existing.category,
        title: existing.title,
        relPath,
        fileSizeBytes: existing.fileSizeBytes,
        mimeType: existing.mimeType,
        tags,
      });
    }
    return {
      sha256,
      relPath,
      fileName: path.basename(relPath),
      title: existing.title,
      category: existing.category,
      deduplicated: true,
    };
  }

  const targetDir = RelativePathGuard.resolveInsideProject(libraryDir, category);
  fs.mkdirSync(targetDir, { recursive: true });
  const destAbs = allocateUniqueDestPath(targetDir, input.fileName, sha256);
  fs.writeFileSync(destAbs, input.data);

  try {
    const relPath = RelativePathGuard.toProjectRelative(destAbs, libraryDir);
    const mimeType = detectMimeType(destAbs);
    const title = input.title?.trim() || deriveTitleFromFileName(path.basename(destAbs));
    await libraryDb.upsertAsset({
      sha256,
      category,
      title,
      relPath,
      fileSizeBytes: input.data.length,
      mimeType,
      metadataJson: JSON.stringify(input.metadata ?? {}),
      tags,
    });
    return {
      sha256,
      relPath,
      fileName: path.basename(destAbs),
      title,
      category,
      deduplicated: false,
    };
  } catch (err) {
    tryUnlink(destAbs);
    throw err;
  }
}

export async function saveGeneratedProjectAsset(
  projectRoot: string,
  projectDb: ProjectDB,
  category: ProjectAssetCategory,
  input: SaveGeneratedAssetInput
): Promise<SaveGeneratedAssetResult> {
  const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
  const tags = Array.from(new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)));
  const existing = projectDb.findProjectAssetBySha256(sha256);

  if (existing) {
    const existingAbs = RelativePathGuard.resolveInsideProject(projectRoot, existing.relPath);
    let relPath = existing.relPath;
    if (!(await isFileIntact(existingAbs, sha256))) {
      const restoreDir = RelativePathGuard.resolveInsideProject(
        projectRoot,
        `01_brief/assets/${existing.category}`
      );
      fs.mkdirSync(restoreDir, { recursive: true });
      const restoreDest = allocateUniqueDestPath(
        restoreDir,
        path.basename(existing.relPath) || input.fileName,
        sha256
      );
      fs.writeFileSync(restoreDest, input.data);
      relPath = RelativePathGuard.toProjectRelative(restoreDest, projectRoot);
      await projectDb.setProjectAssetRelPath(existing.id, relPath);
    }
    if (tags.length > 0) {
      const mergedTags = Array.from(new Set([...existing.tags, ...tags]));
      await projectDb.updateProjectAsset({ id: existing.id, tags: mergedTags });
    }
    return {
      sha256,
      relPath,
      fileName: path.basename(relPath),
      title: existing.title,
      category: existing.category,
      deduplicated: true,
      assetId: existing.id,
    };
  }

  const targetDir = RelativePathGuard.resolveInsideProject(
    projectRoot,
    `01_brief/assets/${category}`
  );
  fs.mkdirSync(targetDir, { recursive: true });
  const destAbs = allocateUniqueDestPath(targetDir, input.fileName, sha256);
  fs.writeFileSync(destAbs, input.data);

  try {
    const relPath = RelativePathGuard.toProjectRelative(destAbs, projectRoot);
    const mimeType = detectMimeType(destAbs);
    const title = input.title?.trim() || deriveTitleFromFileName(path.basename(destAbs));
    const assetId = `pa-${crypto.randomUUID().slice(0, 12)}`;
    await projectDb.upsertProjectAsset({
      id: assetId,
      sha256,
      category,
      title,
      relPath,
      fileSizeBytes: input.data.length,
      mimeType,
      metadataJson: JSON.stringify(input.metadata ?? {}),
      tags,
    });
    return {
      sha256,
      relPath,
      fileName: path.basename(destAbs),
      title,
      category,
      deduplicated: false,
      assetId,
    };
  } catch (err) {
    tryUnlink(destAbs);
    throw err;
  }
}

/**
 * Saves a story-associated scene sketch strictly inside `01_brief/story_sketches/` without
 * indexing it into `project_assets`, keeping story sketches bound only to chapters' storylines
 * and completely absent from the project Asset Library.
 */
export function saveIsolatedStorySketchFile(
  projectRoot: string,
  input: Pick<SaveGeneratedAssetInput, 'data' | 'fileName' | 'title'>
): SaveGeneratedAssetResult {
  const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
  const targetDir = RelativePathGuard.resolveInsideProject(projectRoot, '01_brief/story_sketches');
  fs.mkdirSync(targetDir, { recursive: true });
  const destAbs = allocateUniqueDestPath(targetDir, input.fileName, sha256);
  fs.writeFileSync(destAbs, input.data);
  const relPath = RelativePathGuard.toProjectRelative(destAbs, projectRoot);
  const title = input.title?.trim() || deriveTitleFromFileName(path.basename(destAbs));
  return {
    sha256,
    relPath,
    fileName: path.basename(destAbs),
    title,
    category: 'story_sketches',
    deduplicated: false,
  };
}
