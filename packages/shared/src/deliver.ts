import { z } from 'zod';
import { ExportProfileIdSchema, type ExportProfileId } from './presets.js';
import type { CacheStatus } from './project.js';
import { TimelineAspectRatioSchema, type TimelineAspectRatio } from './timeline.js';
import { GlobalAssetCategorySchema } from './assets.js';

export const DeliverExportInputSchema = z.object({
  profileId: ExportProfileIdSchema,
  outputFileName: z.string().min(1).max(160).optional(),
  aspectRatio: TimelineAspectRatioSchema.optional(),
  letterbox239: z.boolean().optional(),
  burnSubtitles: z.boolean().optional(),
  normalizeLoudness: z.boolean().optional(),
  forceReencodeAll: z.boolean().optional(),
  interpolateFps: z.boolean().optional(),
});

export type DeliverExportInput = z.infer<typeof DeliverExportInputSchema>;

export const DeliverBatchAspectExportInputSchema = z.object({
  profileId: ExportProfileIdSchema,
  aspectRatios: z.array(TimelineAspectRatioSchema).min(1).max(3),
  baseFileName: z.string().min(1).max(140).optional(),
  letterbox239: z.boolean().optional(),
  burnSubtitles: z.boolean().optional(),
  normalizeLoudness: z.boolean().optional(),
  forceReencodeAll: z.boolean().optional(),
  interpolateFps: z.boolean().optional(),
});
export type DeliverBatchAspectExportInput = z.infer<typeof DeliverBatchAspectExportInputSchema>;

export interface DeliverBatchAspectExportResult {
  items: Array<{
    aspectRatio: TimelineAspectRatio;
    result: DeliverExportResult;
  }>;
  elapsedMs: number;
}

export const DeliverUpscaleTakesInputSchema = z.object({
  shotIds: z.array(z.string().min(1).max(128)).optional(),
  engine: z.enum(['a12_vovr', 'a11_relayvsr', 'tela']).default('a12_vovr'),
  workstationId: z.string().trim().min(1).max(128).optional(),
  skipAlready4k: z.boolean().default(true),
});
export type DeliverUpscaleTakesInput = z.input<typeof DeliverUpscaleTakesInputSchema>;

export interface DeliverUpscaleTakesItemResult {
  shotId: string;
  title: string;
  status: 'succeeded' | 'skipped' | 'failed';
  relPath?: string;
  width?: number;
  height?: number;
  message?: string;
}

export interface DeliverUpscaleTakesResult {
  total: number;
  succeeded: number;
  skipped: number;
  failed: number;
  engine: 'a12_vovr' | 'a11_relayvsr' | 'tela';
  elapsedMs: number;
  items: DeliverUpscaleTakesItemResult[];
}

export const DeliverPromoteMasterInputSchema = z.object({
  relPath: z
    .string()
    .min(1)
    .max(512)
    .refine((v) => !v.startsWith('/') && !v.includes('..') && v.startsWith('04_out/'), {
      message: 'relPath must be a safe POSIX relative path under 04_out/',
    }),
  title: z.string().trim().min(1).max(200).optional(),
  category: GlobalAssetCategorySchema.default('broll_archive'),
  tags: z.array(z.string().trim().min(1).max(48)).optional().default([]),
});
export type DeliverPromoteMasterInput = z.input<typeof DeliverPromoteMasterInputSchema>;

export interface DeliverPromoteMasterResult {
  sha256: string;
  title: string;
  category: string;
  libraryRelPath: string;
  deduplicated: boolean;
}

export interface AsrSegmentRecord {
  id: string;
  chapterId: string | null;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
}

export interface BrollGapItem {
  id: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  excerpt: string;
  suggestedPrompt: string;
}

export const AsrTranscribeInputSchema = z.object({
  relPath: z
    .string()
    .min(1)
    .max(512)
    .refine((v) => !v.startsWith('/') && !v.includes('..'), {
      message: 'relPath must be a safe POSIX relative path',
    }),
  source: z.enum(['project', 'library']).default('project'),
  chapterId: z.string().min(1).max(128).nullable().optional(),
  language: z.string().trim().min(1).max(24).default('zh'),
  model: z.string().trim().min(1).max(64).default('base'),
});
export type AsrTranscribeInput = z.input<typeof AsrTranscribeInputSchema>;

export const AsrImportSrtInputSchema = z.object({
  srtText: z.string().min(1).max(2_000_000),
  chapterId: z.string().min(1).max(128).nullable().optional(),
});
export type AsrImportSrtInput = z.input<typeof AsrImportSrtInputSchema>;

export interface AsrTranscribeResult {
  engine: string;
  segments: AsrSegmentRecord[];
  brollGaps: BrollGapItem[];
  elapsedMs: number;
}

export const MediaBuildProxiesInputSchema = z.object({
  takeIds: z.array(z.string().min(1).max(128)).optional(),
  forceRebuild: z.boolean().default(false),
});
export type MediaBuildProxiesInput = z.input<typeof MediaBuildProxiesInputSchema>;

export interface MediaBuildProxiesResult {
  total: number;
  built: number;
  skipped: number;
  failed: number;
  usedVideoToolbox: boolean;
  elapsedMs: number;
  items: Array<{
    takeId: string;
    shotId: string;
    proxyRelPath?: string;
    status: 'built' | 'skipped' | 'failed';
    message?: string;
  }>;
}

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

export interface SystemReadinessReport {
  checkedAt: string;
  ffmpeg: {
    available: boolean;
    videoToolbox: boolean;
    versionLine?: string;
  };
  whisperAsr: {
    available: boolean;
    executable?: string;
    kind?: string;
  };
  workstations: {
    totalConfigured: number;
    onlineCount: number;
    nodes: Array<{
      id: string;
      name: string;
      online: boolean;
      gpuName?: string;
    }>;
  };
  agents: {
    installedCount: number;
    defaultAgentId: string;
    installedIds: string[];
  };
  workspaceDir: string;
}
