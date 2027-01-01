import fs from 'node:fs';
import path from 'node:path';
import type {
  SmartArchiveExecuteResult,
  SmartArchivePlanResult,
} from '@airdirector/shared';
import type { LibraryDB, ProjectDB } from './database.js';
import { computeFileSha256 } from './hashing.js';
import { RelativePathGuard } from './path-guard.js';
import { readProjectJson, writeJsonAtomic } from './workspace.js';

export interface ArchiveOptions {
  pruneUnapprovedTakes: boolean;
  cleanProxiesAndCache: boolean;
  walCheckpoint: boolean;
  packRefsSnapshot: boolean;
}

export interface ArchiveCandidateFile {
  relPath: string;
  sizeBytes: number;
  kind: 'unapproved_take' | 'proxy_or_cache';
  takeId?: string;
}

export interface ArchivePlan {
  workingSizeBytes: number;
  estimatedReclaimedBytes: number;
  estimatedArchivedBytes: number;
  filesToDelete: ArchiveCandidateFile[];
  willCheckpointWal: boolean;
  willPackRefsSnapshot: boolean;
}

export function planSmartArchive(
  projectRoot: string,
  workingSizeBytes: number,
  candidates: ArchiveCandidateFile[],
  options: ArchiveOptions
): ArchivePlan {
  const filesToDelete = candidates.filter((file) => {
    if (file.kind === 'unapproved_take' && !options.pruneUnapprovedTakes) {
      return false;
    }
    if (file.kind === 'proxy_or_cache' && !options.cleanProxiesAndCache) {
      return false;
    }
    // Fail fast if any candidate lies outside the deletion allowlist.
    RelativePathGuard.assertDeletable(projectRoot, file.relPath);
    return true;
  });

  const estimatedReclaimedBytes = filesToDelete.reduce(
    (sum, item) => sum + item.sizeBytes,
    0
  );

  return {
    workingSizeBytes,
    estimatedReclaimedBytes,
    estimatedArchivedBytes: Math.max(0, workingSizeBytes - estimatedReclaimedBytes),
    filesToDelete,
    willCheckpointWal: options.walCheckpoint,
    willPackRefsSnapshot: options.packRefsSnapshot,
  };
}

function walkDirectoryFiles(rootDir: string): string[] {
  if (!fs.existsSync(rootDir)) return [];
  const results: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function computeDirectorySizeBytes(rootDir: string): number {
  let total = 0;
  for (const absPath of walkDirectoryFiles(rootDir)) {
    try {
      total += fs.statSync(absPath).size;
    } catch {
      // ignore transient files
    }
  }
  return total;
}

export interface ScannedArchiveWorkspace {
  workingSizeBytes: number;
  candidates: ArchiveCandidateFile[];
  linksToSnapshotCount: number;
}

/**
 * Scans a project directory and its ProjectDB to discover exact disk footprint,
 * unapproved take candidates in `02_takes/`, and proxy/cache files in `03_edit/`.
 */
export function scanProjectArchiveCandidates(
  projectRoot: string,
  projectDb: ProjectDB
): ScannedArchiveWorkspace {
  const workingSizeBytes = computeDirectorySizeBytes(projectRoot);
  const candidates: ArchiveCandidateFile[] = [];
  const seenRelPaths = new Set<string>();

  const shots = projectDb.listAllShots();
  const approvedTakeIds = new Set<string>();
  const approvedFileRelPaths = new Set<string>();
  for (const shot of shots) {
    if (shot.approvedTakeId) {
      approvedTakeIds.add(shot.approvedTakeId);
    }
  }

  const allTakes = projectDb.listAllTakes(false);
  for (const take of allTakes) {
    if (approvedTakeIds.has(take.id)) {
      approvedFileRelPaths.add(take.fileRelPath);
    }
  }

  for (const take of allTakes) {
    if (approvedTakeIds.has(take.id)) continue;
    // Never delete a physical file if another approved take shares the exact same path
    if (approvedFileRelPaths.has(take.fileRelPath)) continue;
    if (seenRelPaths.has(take.fileRelPath)) continue;
    try {
      const absPath = RelativePathGuard.assertDeletable(projectRoot, take.fileRelPath);
      if (!fs.existsSync(absPath)) continue;
      const stat = fs.statSync(absPath);
      seenRelPaths.add(take.fileRelPath);
      candidates.push({
        relPath: take.fileRelPath,
        sizeBytes: stat.size,
        kind: 'unapproved_take',
        takeId: take.id,
      });
    } catch {
      // Skip paths outside allowlist defensively
    }
  }

  const cacheSubdirs = [
    path.join(projectRoot, '03_edit', 'proxies'),
    path.join(projectRoot, '03_edit', 'segment_cache'),
  ];
  for (const dir of cacheSubdirs) {
    for (const absPath of walkDirectoryFiles(dir)) {
      try {
        const relPath = RelativePathGuard.toProjectRelative(absPath, projectRoot);
        if (seenRelPaths.has(relPath)) continue;
        RelativePathGuard.assertDeletable(projectRoot, relPath);
        const stat = fs.statSync(absPath);
        seenRelPaths.add(relPath);
        candidates.push({
          relPath,
          sizeBytes: stat.size,
          kind: 'proxy_or_cache',
        });
      } catch {
        // Skip invalid files
      }
    }
  }

  const links = projectDb.listLinks();
  return {
    workingSizeBytes,
    candidates,
    linksToSnapshotCount: links.length,
  };
}

export function buildProjectArchivePlan(
  projectRoot: string,
  projectDb: ProjectDB,
  options: ArchiveOptions
): SmartArchivePlanResult {
  const scanned = scanProjectArchiveCandidates(projectRoot, projectDb);
  const plan = planSmartArchive(
    projectRoot,
    scanned.workingSizeBytes,
    scanned.candidates,
    options
  );
  return {
    workingSizeBytes: plan.workingSizeBytes,
    estimatedReclaimedBytes: plan.estimatedReclaimedBytes,
    estimatedArchivedBytes: plan.estimatedArchivedBytes,
    filesToDelete: plan.filesToDelete.map((f) => ({
      relPath: f.relPath,
      sizeBytes: f.sizeBytes,
      kind: f.kind,
    })),
    linksToSnapshotCount: scanned.linksToSnapshotCount,
    willCheckpointWal: plan.willCheckpointWal,
    willPackRefsSnapshot: plan.willPackRefsSnapshot,
  };
}

function sanitizeSnapshotName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Executes Smart Archive in the strict PRD order:
 * 1. Pack `archive/refs_snapshot/` + generate `archive/checksums.sha256`
 * 2. Prune unapproved takes (keeping SQLite recipes/seeds intact with `is_pruned = 1`)
 * 3. Clean 720p proxies & chapter segment caches
 * 4. Run `PRAGMA wal_checkpoint(TRUNCATE)` and update `project.json`
 */
export async function executeSmartArchive(input: {
  projectRoot: string;
  projectDb: ProjectDB;
  libraryRoot: string;
  libraryDb?: LibraryDB | null;
  options: ArchiveOptions;
}): Promise<SmartArchiveExecuteResult> {
  const { projectRoot, projectDb, libraryRoot, libraryDb, options } = input;
  const scanned = scanProjectArchiveCandidates(projectRoot, projectDb);
  const plan = planSmartArchive(
    projectRoot,
    scanned.workingSizeBytes,
    scanned.candidates,
    options
  );

  let snapshottedLinksCount = 0;
  let checksumFileRelPath: string | null = null;

  // Step 1: Materialize logical references into archive/refs_snapshot/
  if (options.packRefsSnapshot) {
    const links = projectDb.listLinks();
    const snapshotRoot = path.join(projectRoot, 'archive', 'refs_snapshot');
    fs.mkdirSync(snapshotRoot, { recursive: true });

    for (const link of links) {
      const libAsset = libraryDb?.getAsset(link.assetSha256) ?? null;
      const sourceRel = libAsset?.relPath ?? link.hintRelPath;
      let sourceAbs: string | null = null;
      try {
        const candidate = RelativePathGuard.resolveInsideProject(libraryRoot, sourceRel);
        if (fs.existsSync(candidate)) {
          sourceAbs = candidate;
        }
      } catch {
        sourceAbs = null;
      }

      if (!sourceAbs && link.snapshotRelPath) {
        try {
          const existingSnap = RelativePathGuard.resolveInsideProject(
            projectRoot,
            link.snapshotRelPath
          );
          if (fs.existsSync(existingSnap)) {
            snapshottedLinksCount += 1;
            continue;
          }
        } catch {
          // fall through
        }
      }
      if (!sourceAbs) continue;

      const safeCat = sanitizeSnapshotName(link.assetCategory || 'other');
      const base = sanitizeSnapshotName(path.basename(sourceAbs));
      const snapRel = RelativePathGuard.assertValidRelPath(
        `archive/refs_snapshot/${safeCat}/${link.assetSha256.slice(0, 12)}_${base}`
      );
      const snapAbs = RelativePathGuard.resolveInsideProject(projectRoot, snapRel);
      fs.mkdirSync(path.dirname(snapAbs), { recursive: true });
      if (!fs.existsSync(snapAbs)) {
        fs.copyFileSync(sourceAbs, snapAbs);
      }
      await projectDb.updateLinkSnapshot(link.id, snapRel);
      snapshottedLinksCount += 1;
    }
  }

  // Step 2 & 3: Delete approved allowlisted candidates
  let deletedFilesCount = 0;
  let reclaimedBytes = 0;
  const prunedRelPaths = new Set<string>();

  for (const item of plan.filesToDelete) {
    const absPath = RelativePathGuard.assertDeletable(projectRoot, item.relPath);
    if (fs.existsSync(absPath)) {
      fs.rmSync(absPath, { force: true });
      deletedFilesCount += 1;
      reclaimedBytes += item.sizeBytes;
    }
    if (item.kind === 'unapproved_take') {
      prunedRelPaths.add(item.relPath);
    }
  }

  if (options.pruneUnapprovedTakes && prunedRelPaths.size > 0) {
    const allTakes = projectDb.listAllTakes(false);
    for (const take of allTakes) {
      if (prunedRelPaths.has(take.fileRelPath)) {
        await projectDb.markTakePruned(take.id);
      }
    }
  }

  if (options.cleanProxiesAndCache) {
    await projectDb.resetAllChapterCaches();
  }

  // Generate archive/checksums.sha256 after pruning so every entry corresponds to retained files
  if (options.packRefsSnapshot) {
    const checksumLines: string[] = [];
    const targetPaths: string[] = [];
    const projectJsonAbs = path.join(projectRoot, 'project.json');
    if (fs.existsSync(projectJsonAbs)) {
      targetPaths.push(projectJsonAbs);
    }
    for (const sub of ['01_brief', '02_takes', '04_out', 'archive/refs_snapshot']) {
      targetPaths.push(...walkDirectoryFiles(path.join(projectRoot, sub)));
    }
    targetPaths.sort();
    for (const absPath of targetPaths) {
      try {
        const rel = RelativePathGuard.toProjectRelative(absPath, projectRoot);
        const digest = await computeFileSha256(absPath);
        checksumLines.push(`${digest}  ${rel}`);
      } catch {
        // skip unreadable file
      }
    }
    const checksumsRel = RelativePathGuard.assertValidRelPath('archive/checksums.sha256');
    const checksumsAbs = RelativePathGuard.resolveInsideProject(projectRoot, checksumsRel);
    fs.mkdirSync(path.dirname(checksumsAbs), { recursive: true });
    fs.writeFileSync(checksumsAbs, checksumLines.join('\n') + (checksumLines.length ? '\n' : ''), 'utf8');
    checksumFileRelPath = checksumsRel;
  }

  // Step 4: SQLite WAL checkpoint & project.json timestamp update
  const archivedAt = new Date().toISOString();
  try {
    const pjson = readProjectJson(projectRoot);
    pjson.updated_at = archivedAt;
    pjson.export_summary.last_archive_at = archivedAt;
    writeJsonAtomic(path.join(projectRoot, 'project.json'), pjson);
  } catch {
    // non-fatal if project.json is absent in synthetic test fixtures
  }

  let walCheckpointed = false;
  if (options.walCheckpoint) {
    await projectDb.checkpointTruncate();
    walCheckpointed = true;
  }

  // Verify no uncheckpointed WAL frames remain on disk (note: -shm is held while connection stays open and removed on closeSafely).
  const residualWalFiles: string[] = [];
  const walFile = `${projectDb.dbPath}-wal`;
  if (fs.existsSync(walFile) && fs.statSync(walFile).size > 0) {
    residualWalFiles.push(path.basename(walFile));
  }

  return {
    deletedFilesCount,
    reclaimedBytes,
    snapshottedLinksCount,
    checksumFileRelPath,
    walCheckpointed,
    residualWalFiles,
    archivedAt,
  };
}
