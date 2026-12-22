import { RelativePathGuard } from './path-guard.js';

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
