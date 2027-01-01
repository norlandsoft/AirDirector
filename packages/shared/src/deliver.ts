import { z } from 'zod';
import { ExportProfileIdSchema, type ExportProfileId } from './presets.js';
import type { CacheStatus } from './project.js';

export const DeliverExportInputSchema = z.object({
  profileId: ExportProfileIdSchema,
  outputFileName: z.string().min(1).max(160).optional(),
  letterbox239: z.boolean().optional(),
  burnSubtitles: z.boolean().optional(),
  normalizeLoudness: z.boolean().optional(),
  forceReencodeAll: z.boolean().optional(),
});

export type DeliverExportInput = z.infer<typeof DeliverExportInputSchema>;

export interface DeliverExportProgress {
  jobId: string;
  phase:
    | 'preparing'
    | 'encoding_chapter'
    | 'concat'
    | 'mixing'
    | 'done'
    | 'error'
    | 'cancelled';
  percent: number;
  message: string;
  chapterCode?: string;
  reusedChapters: number;
  reencodedChapters: number;
  totalChapters: number;
}

export interface DeliverExportResult {
  jobId: string;
  outputRelPath: string;
  fileSizeBytes: number;
  fileSha256: string;
  durationMs: number;
  profileId: ExportProfileId;
  reusedChapters: number;
  reencodedChapters: number;
  totalChapters: number;
  usedVideoToolbox: boolean;
  elapsedMs: number;
}

export interface DeliverChapterCacheSummary {
  chapterId: string;
  code: string;
  title: string;
  clipCount: number;
  cacheStatus: CacheStatus;
  cacheRelPath: string | null;
}

export interface DeliverExistingExportItem {
  relPath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface DeliverPreflightSummary {
  ffmpegAvailable: boolean;
  ffmpegVersion?: string;
  videoToolbox: boolean;
  totalClips: number;
  readyClips: number;
  missingMediaClips: number;
  estimatedDurationMs: number;
  chapters: DeliverChapterCacheSummary[];
  existingExports: DeliverExistingExportItem[];
}

export const SmartArchiveOptionsSchema = z.object({
  pruneUnapprovedTakes: z.boolean().default(true),
  cleanProxiesAndCache: z.boolean().default(true),
  walCheckpoint: z.boolean().default(true),
  packRefsSnapshot: z.boolean().default(true),
});

export type SmartArchiveOptions = z.infer<typeof SmartArchiveOptionsSchema>;

export interface SmartArchiveCandidateItem {
  relPath: string;
  sizeBytes: number;
  kind: 'unapproved_take' | 'proxy_or_cache';
}

export interface SmartArchivePlanResult {
  workingSizeBytes: number;
  estimatedReclaimedBytes: number;
  estimatedArchivedBytes: number;
  filesToDelete: SmartArchiveCandidateItem[];
  linksToSnapshotCount: number;
  willCheckpointWal: boolean;
  willPackRefsSnapshot: boolean;
}

export interface SmartArchiveExecuteResult {
  deletedFilesCount: number;
  reclaimedBytes: number;
  snapshottedLinksCount: number;
  checksumFileRelPath: string | null;
  walCheckpointed: boolean;
  residualWalFiles: string[];
  archivedAt: string;
}

export const BudgetLimitsInputSchema = z.object({
  dailyLimitCny: z.number().min(0).max(100_000),
  sessionLimitCny: z.number().min(0).max(100_000),
});

export type BudgetLimitsInput = z.infer<typeof BudgetLimitsInputSchema>;
