import { z } from 'zod';
import { ExportProfileIdSchema, PresetIdSchema } from './presets.js';

export const PROJECT_SUBDIRS = [
  '01_brief',
  '02_takes',
  '03_edit',
  '04_out',
  'archive',
] as const;

export const SHOT_FRAMES_DIR = '02_frames' as const;

export const ProjectIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'project_id must use lowercase letters, digits, hyphens or underscores');

export const PosixRelPathSchema = z
  .string()
  .min(1)
  .refine((p) => !p.startsWith('/'), 'Must be a relative path (no leading slash)')
  .refine((p) => !/^[a-zA-Z]:/.test(p), 'Must not contain Windows drive letter')
  .refine((p) => !p.includes('\\'), 'Must use POSIX forward slashes')
  .refine((p) => !p.split('/').includes('..'), 'Path traversal (..) is forbidden');

export const ProjectJsonSchema = z.object({
  schema_version: z.literal('2.2'),
  project_id: ProjectIdSchema,
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  preset: PresetIdSchema,
  created_at: z.string(),
  updated_at: z.string(),
  video_spec: z.object({
    aspect_ratio: z.string(),
    letterbox: z.string().optional(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: z.number().positive(),
    proxy_enabled: z.boolean().default(true),
  }),
  budget: z.object({
    daily_limit_cny: z.number().nonnegative(),
    session_limit_cny: z.number().nonnegative(),
    total_spent_cny: z.number().nonnegative(),
  }),
  export_summary: z.object({
    default_profile: ExportProfileIdSchema,
    last_export_at: z.string().nullable(),
    last_archive_at: z.string().nullable(),
  }),
});

export type ProjectJson = z.infer<typeof ProjectJsonSchema>;

export const ShotStatusSchema = z.enum([
  'gap',
  'previz',
  'keyframe',
  'draft',
  'reviewing',
  'master',
  'approved',
  'archived',
]);

export type ShotStatus = z.infer<typeof ShotStatusSchema>;

export const CacheStatusSchema = z.enum(['cached', 'reencode']);
export type CacheStatus = z.infer<typeof CacheStatusSchema>;

export const EngineTierSchema = z.enum([
  'previz',
  'keyframe',
  'draft',
  'master',
  'import',
]);

export type EngineTier = z.infer<typeof EngineTierSchema>;

export const AssetCategorySchema = z.enum([
  'characters',
  'wardrobe',
  'props',
  'locations',
  'luts',
  'audio',
  'godot_rigs',
  'broll_archive',
  'palettes',
  'skills',
]);

export type AssetCategory = z.infer<typeof AssetCategorySchema>;

export interface ProjectSummary {
  projectId: string;
  title: string;
  description?: string;
  preset: z.infer<typeof PresetIdSchema>;
  rootName: string;
  videoSpec: ProjectJson['video_spec'];
  budget: ProjectJson['budget'];
  defaultExportProfile: z.infer<typeof ExportProfileIdSchema>;
  updatedAt: string;
}

export const ChapterStorylineBeatSchema = z.object({
  id: z.string().trim().min(1).max(128),
  beatNo: z.number().int().positive(),
  title: z.string().trim().min(1).max(160),
  phase: z.string().trim().max(48).optional().default(''),
  emotionTag: z.string().trim().max(64).optional().default(''),
  durationHint: z.string().trim().max(64).optional().default(''),
  narrative: z.string().trim().min(1).max(4000),
  visualDirection: z.string().trim().max(1200).optional().default(''),
  /** Story-grounded scene exterior/interior geometry and spatial layout. */
  sceneLayout: z.string().trim().max(1200).optional().default(''),
  /** Story-grounded interior furnishings, furniture, fixtures, surface materials, and key story props. */
  interiorFurnishings: z.string().trim().max(1200).optional().default(''),
  /** Story-grounded exterior landscape, vista visible through windows/doors, weather, and distant environment. */
  exteriorLandscape: z.string().trim().max(1200).optional().default(''),
  /** Story-grounded character positions, postures, sightlines, and scale relation to architecture/props. */
  characterBlocking: z.string().trim().max(1200).optional().default(''),
  /** Perspective system (1-point/2-point/3-point), horizon line height, vanishing points, and depth planes. */
  perspectiveSpec: z.string().trim().max(600).optional().default(''),
  /** Camera viewpoint, lens focal length, camera height, pitch/angle, and framing. */
  cameraViewpoint: z.string().trim().max(600).optional().default(''),
  keyDialogue: z.string().trim().max(1000).optional().default(''),
  linkedShotNos: z.array(z.number().int().positive()).max(32).optional().default([]),
  /** Frame 1 (opening / establishing state) realistic storyboard sketch prompt. */
  illustrationPrompt: z.string().trim().max(2000).optional().default(''),
  /** Frame 2 (progression / dramatic payoff / key detail) realistic storyboard sketch prompt. */
  illustrationPrompt2: z.string().trim().max(2000).optional().default(''),
  imageRelPath: PosixRelPathSchema.nullable().optional().default(null),
  imageSource: z.enum(['local', 'global_link']).optional(),
  /** Frame 1 short caption. */
  imageCaption: z.string().trim().max(240).optional().default(''),
  /** Frame 2 short caption. */
  imageCaption2: z.string().trim().max(240).optional().default(''),
  sketchSvg: z.string().max(48000).optional().default(''),
  /** Frame 1 fast realistic 16:9 storyboard sketch PNG saved in project assets. */
  sketchPngRelPath: PosixRelPathSchema.nullable().optional().default(null),
  /** Frame 2 fast realistic 16:9 storyboard sketch PNG saved in project assets (anchored on Frame 1 for continuity). */
  sketch2PngRelPath: PosixRelPathSchema.nullable().optional().default(null),
  /** Optional legacy Blender Python (bpy) white-box blocking script. */
  blenderScriptRelPath: PosixRelPathSchema.nullable().optional().default(null),
  /** Optional compiled .blend file. */
  blenderBlendRelPath: PosixRelPathSchema.nullable().optional().default(null),
  /** 3D matte-grey clay white-model render anchored on the beat's storyboard sketch. */
  blenderClayRelPath: PosixRelPathSchema.nullable().optional().default(null),
  /** Downstream 4K cinematic reference image derived from the beat's sketch line-art (and optional clay model). */
  ref4kRelPath: PosixRelPathSchema.nullable().optional().default(null),
});
export type ChapterStorylineBeat = z.infer<typeof ChapterStorylineBeatSchema>;

export const ShotReferenceRoleSchema = z.enum([
  'character',
  'scene',
  'prop',
  'style',
  'camera',
]);
export type ShotReferenceRole = z.infer<typeof ShotReferenceRoleSchema>;

export const ShotReferenceAssetSchema = z.object({
  assetId: z.string().min(1).max(128),
  source: z.enum(['local', 'global_link']),
  sha256: z.string().min(16).max(128),
  title: z.string().min(1).max(200),
  relPath: PosixRelPathSchema,
  role: ShotReferenceRoleSchema.default('character'),
});
export type ShotReferenceAsset = z.infer<typeof ShotReferenceAssetSchema>;

export const SceneBlenderCameraRoleSchema = z.enum([
  'master_wide',
  'ots',
  'closeup',
  'reverse',
  'detail',
  'custom',
]);
export type SceneBlenderCameraRole = z.infer<typeof SceneBlenderCameraRoleSchema>;

export const SceneBlenderCameraPlateSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  lensMm: z.string().trim().max(32).optional().default('35mm'),
  role: SceneBlenderCameraRoleSchema.optional().default('custom'),
  clayRelPath: PosixRelPathSchema.nullable().optional().default(null),
  claySha256: z.string().trim().max(128).nullable().optional().default(null),
  photorealRelPath: PosixRelPathSchema.nullable().optional().default(null),
  photorealSha256: z.string().trim().max(128).nullable().optional().default(null),
  photorealAssetId: z.string().trim().max(128).nullable().optional().default(null),
  updatedAt: z.string().trim().max(64).optional().default(''),
});
export type SceneBlenderCameraPlate = z.infer<typeof SceneBlenderCameraPlateSchema>;

export const SceneBlenderStageSchema = z.object({
  scriptRelPath: PosixRelPathSchema.nullable().optional().default(null),
  blendRelPath: PosixRelPathSchema.nullable().optional().default(null),
  masterCameraId: z.string().trim().max(64).optional().default('CAM_01_WIDE'),
  cameras: z.array(SceneBlenderCameraPlateSchema).max(16).optional().default([]),
  updatedAt: z.string().trim().max(64).optional().default(''),
});
export type SceneBlenderStage = z.infer<typeof SceneBlenderStageSchema>;

export const DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX =
  '35mm 电影胶片实拍质感，自然真实肤质毛孔与柔和微柔光学过渡，克制电影光比与自然胶片颗粒，无磨皮无塑料感';

export const SceneAnchorPackSchema = z.object({
  defaultReferences: z.array(ShotReferenceAssetSchema).max(12).optional().default([]),
  opticalStyleSuffix: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .default(DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX),
  blenderStage: SceneBlenderStageSchema.optional(),
  lockedAt: z.string().trim().max(64).nullable().optional().default(null),
});
export type SceneAnchorPack = z.infer<typeof SceneAnchorPackSchema>;

export const ChapterStorylineDocSchema = z.object({
  version: z.literal('1.0').default('1.0'),
  headline: z.string().trim().min(1).max(200),
  synopsis: z.string().trim().max(3000).optional().default(''),
  moodArc: z.array(z.string().trim().min(1).max(64)).max(12).optional().default([]),
  visualTone: z.string().trim().max(800).optional().default(''),
  beats: z.array(ChapterStorylineBeatSchema).max(24).optional().default([]),
  anchorPack: SceneAnchorPackSchema.optional(),
  generatedByAgent: z.string().trim().max(64).optional().default(''),
  generatedAt: z.string().trim().max(64).optional().default(''),
});
export type ChapterStorylineDoc = z.infer<typeof ChapterStorylineDocSchema>;

export interface ChapterRecord {
  id: string;
  code: string;
  title: string;
  continuityNote: string;
  sourceUnitId?: string | null;
  sourceUnitTitle?: string | null;
  storyline?: ChapterStorylineDoc | null;
  sortOrder: number;
  cacheStatus: CacheStatus;
  cacheRelPath: string | null;
  cacheHash: string | null;
  updatedAt: string;
}

export const ShootModeSchema = z.enum(['ingredients', 'frames']);
export type ShootMode = z.infer<typeof ShootModeSchema>;

/**
 * Single source of truth for resolving a shot's effective generation mode
 * across the storyboard list, shot editor, and shoot view.
 */
export function resolveShotShootMode(brief?: ShotBriefMeta | null): ShootMode {
  if (brief?.shootMode === 'ingredients' || brief?.shootMode === 'frames') {
    return brief.shootMode;
  }
  if (brief?.startFrameRelPath || brief?.endFrameRelPath) {
    return 'frames';
  }
  return 'ingredients';
}

export const ShotFrameRouteSchema = z.enum(['start_only', 'start_end', 'ingredients']);
export type ShotFrameRoute = z.infer<typeof ShotFrameRouteSchema>;

export const ShotFrameSlotSchema = z.enum(['scene_ref', 'start', 'end']);
export type ShotFrameSlot = z.infer<typeof ShotFrameSlotSchema>;

export interface ShotFrameRecord {
  id: string;
  chapterId: string;
  shotId: string;
  slot: ShotFrameSlot;
  relPath: string;
  sha256: string;
  seed: number;
  width: number | null;
  height: number | null;
  fileSizeBytes: number;
  mimeType: string;
  engine: 'tela' | 'comfyui';
  prompt: string;
  metadataJson: string;
  createdAt: string;
}

export const ShotFrameCandidateSchema = z.object({
  id: z.string().trim().min(1).max(128),
  slot: ShotFrameSlotSchema,
  relPath: PosixRelPathSchema,
  source: z.enum(['local', 'global_link']).optional().default('local'),
  sha256: z.string().trim().max(128).optional().default(''),
  seed: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  engine: z.enum(['tela', 'comfyui']).optional().default('tela'),
  createdAt: z.string().trim().max(64).optional().default(''),
});
export type ShotFrameCandidate = z.infer<typeof ShotFrameCandidateSchema>;

export const ShotFrameQaResultSchema = z.object({
  checkedAt: z.string().trim().max(64),
  overall: z.enum(['pass', 'warn', 'fail']),
  startWidth: z.number().int().nonnegative().optional(),
  startHeight: z.number().int().nonnegative().optional(),
  endWidth: z.number().int().nonnegative().optional(),
  endHeight: z.number().int().nonnegative().optional(),
  startResolutionOk: z.boolean().optional(),
  endResolutionOk: z.boolean().optional(),
  bgColorDrift: z.number().min(0).max(100).nullable().optional(),
  motionDelta: z.number().min(0).max(100).nullable().optional(),
  faceCountStart: z.number().int().nonnegative().nullable().optional(),
  faceCountEnd: z.number().int().nonnegative().nullable().optional(),
  warnings: z.array(z.string().max(240)).max(12).optional().default([]),
});
export type ShotFrameQaResult = z.infer<typeof ShotFrameQaResultSchema>;

export const ShotFrameReviewStatusSchema = z.enum([
  'none',
  'start_candidates',
  'start_approved',
  'end_candidates',
  'frames_approved',
]);
export type ShotFrameReviewStatus = z.infer<typeof ShotFrameReviewStatusSchema>;

export const TelaQualityPresetSchema = z.preprocess(
  (val) => (val === 'standard' || val === 'master' || val === 'cinema' ? '1080p' : val),
  z.enum(['draft', '1080p'])
);
export type TelaQualityPreset = z.infer<typeof TelaQualityPresetSchema>;

export const ShotBriefSchema = z.object({
  prompt: z.string().max(32000).optional(),
  /** Preserves the user's original hand-written prompt prior to AI optimization so it can be restored anytime. */
  originalPrompt: z.string().max(32000).nullable().optional(),
  negativePrompt: z.string().max(2000).optional(),
  framing: z.string().max(64).optional(),
  cameraAngle: z.string().max(64).optional(),
  cameraMove: z.string().max(120).optional(),
  lensMm: z.string().max(32).optional(),
  lighting: z.string().max(200).optional(),
  durationSec: z.number().positive().max(60).optional(),
  dialogue: z.string().max(2000).optional(),
  audioNote: z.string().max(500).optional(),
  /** Single-shot continuity override (plain paragraph). Empty/omitted inherits from Chapter. */
  continuityNote: z.string().max(4000).optional(),
  characterNames: z.array(z.string().min(1).max(64)).max(12).optional(),
  locationName: z.string().max(120).optional(),
  propNote: z.string().max(240).optional(),
  /** Isolated staged scene reference image for Reference-mode (ingredients) video generation (`02_frames/`). */
  sceneRefRelPath: PosixRelPathSchema.nullable().optional(),
  sceneRefPrompt: z.string().max(4000).optional(),
  startFrameRelPath: PosixRelPathSchema.nullable().optional(),
  startFrameSource: z.enum(['local', 'global_link']).optional(),
  endFrameRelPath: PosixRelPathSchema.nullable().optional(),
  endFrameSource: z.enum(['local', 'global_link']).optional(),
  cameraPlateId: z.string().trim().max(64).nullable().optional(),
  blockingNote: z.string().trim().max(1000).optional(),
  startClayRelPath: PosixRelPathSchema.nullable().optional(),
  endClayRelPath: PosixRelPathSchema.nullable().optional(),
  frameRoute: ShotFrameRouteSchema.optional(),
  inheritPrevFrame: z.boolean().optional(),
  startFramePrompt: z.string().max(4000).optional(),
  endFramePrompt: z.string().max(4000).optional(),
  frameCandidates: z.array(ShotFrameCandidateSchema).max(16).optional(),
  frameReviewStatus: ShotFrameReviewStatusSchema.optional(),
  frameQa: ShotFrameQaResultSchema.nullable().optional(),
  referenceAssets: z.array(ShotReferenceAssetSchema).max(16).optional(),
  shootMode: ShootModeSchema.optional(),
  engine: z.enum(['auto', 'minimax-h3', 'tela', 'comfyui']).optional(),
  telaQuality: TelaQualityPresetSchema.optional(),
  motionStrength: z.number().min(0).max(1).optional(),
  cfgScale: z.number().min(1).max(20).optional(),
  seed: z.number().int().nonnegative().nullable().optional(),
});

export type ShotBriefMeta = z.infer<typeof ShotBriefSchema>;

export const StoryboardImportShotSchema = z.object({
  shotNo: z.number().int().positive(),
  title: z.string().min(1).max(200),
  prompt: z.string().max(4000).optional(),
  framing: z.string().max(64).optional(),
  cameraMove: z.string().max(120).optional(),
  durationSec: z.number().positive().max(60).optional(),
  dialogue: z.string().max(2000).optional(),
  characterNames: z.array(z.string().min(1).max(64)).max(12).optional(),
  locationName: z.string().max(120).optional(),
  propNote: z.string().max(240).optional(),
  startFrameRelPath: PosixRelPathSchema.optional(),
  endFrameRelPath: PosixRelPathSchema.optional(),
  shootMode: ShootModeSchema.optional(),
  motionStrength: z.number().min(0).max(1).optional(),
});

export const StoryboardImportChapterSchema = z.object({
  code: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[a-zA-Z0-9_-]+$/, 'chapter code must be alphanumeric/hyphen/underscore'),
  title: z.string().min(1).max(200),
  continuityNote: z.string().max(4000).optional(),
  sourceUnitId: z.string().max(64).optional(),
  sourceUnitTitle: z.string().max(200).optional(),
  shots: z.array(StoryboardImportShotSchema).min(1),
});

export const StoryboardImportPayloadSchema = z.object({
  chapters: z.array(StoryboardImportChapterSchema).min(1),
});

export type StoryboardImportPayload = z.infer<typeof StoryboardImportPayloadSchema>;

export interface StoryboardImportResult {
  chaptersUpserted: number;
  shotsUpserted: number;
}

export const ProjectScriptDocSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  title: z.string().max(200).default(''),
  logline: z.string().max(1000).default(''),
  styleNotes: z.string().max(1000).default(''),
  charactersNote: z.string().max(4000).default(''),
  storyOutline: z.string().max(32000).default(''),
  scriptMarkdown: z.string().max(128000).default(''),
  updatedAt: z.string().default(''),
});

export type ProjectScriptDoc = z.infer<typeof ProjectScriptDocSchema>;
export type ProjectScriptDocInput = z.input<typeof ProjectScriptDocSchema>;

export interface ShotRecord {
  id: string;
  chapterId: string;
  shotNo: number;
  title: string | null;
  status: ShotStatus;
  approvedTakeId: string | null;
  inMs: number;
  outMs: number | null;
  asrStartMs: number | null;
  asrEndMs: number | null;
  failStreak: number;
  sortOrder: number;
  updatedAt: string;
  brief?: ShotBriefMeta;
}

export interface TakeRecord {
  id: string;
  shotId: string;
  version: string;
  engine: string;
  tier: EngineTier;
  prompt: string | null;
  contextIr: string | null;
  paramsJson: string;
  recipeHash: string | null;
  fileRelPath: string;
  fileSha256: string;
  proxyRelPath: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  isPruned: boolean;
  costCny: number;
  createdAt: string;
}

export const ShootShotInputSchema = z.object({
  jobId: z.string().trim().min(1).max(128).optional(),
  shotId: z.string().trim().min(1).max(128),
  workstationId: z.string().trim().min(1).max(128).optional(),
  engine: z.enum(['comfyui', 'tela']).optional(),
  telaQuality: TelaQualityPresetSchema.optional(),
  remixFromTakeId: z.string().trim().min(1).max(128).optional(),
  seed: z.number().int().min(-1).max(9007199254740991).nullable().optional(),
  bypassRecipeCache: z.boolean().optional(),
  confirmBudgetOverride: z.boolean().optional(),
});

export type ShootShotInput = z.input<typeof ShootShotInputSchema>;

export type ShootGenerationStage =
  | 'queued'
  | 'optimizing'
  | 'uploading'
  | 'submitting'
  | 'running'
  | 'downloading'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ShootGenerationProgress {
  jobId: string;
  shotId: string;
  workflowId: 'V78' | 'V80';
  stage: ShootGenerationStage;
  percent: number;
  step?: number;
  maxSteps?: number;
  message: string;
  telaStage?: string;
  elapsedSec?: number;
  previewDataUrl?: string;
}

export interface ShootShotResult {
  jobId: string;
  shotId: string;
  workflowId: 'V78' | 'V80';
  engine: 'comfyui' | 'tela';
  take: TakeRecord;
  seed: number;
  durationMs: number;
  deduplicated: boolean;
  reusedFromTakeId?: string;
  estimatedCostCny?: number;
}

export const BatchShootInputSchema = z.object({
  chapterId: z.string().trim().min(1).max(128).optional(),
  shotIds: z.array(z.string().trim().min(1).max(128)).min(1).max(300),
  engine: z.enum(['comfyui', 'tela']).default('tela'),
  telaQuality: TelaQualityPresetSchema.default('draft'),
  /** Optional subset of workstation IDs; empty/omitted uses ALL enabled 5090 nodes in parallel! */
  workstationIds: z.array(z.string().trim().min(1).max(128)).optional(),
  confirmBudgetOverride: z.boolean().optional(),
});

export type BatchShootInput = z.input<typeof BatchShootInputSchema>;

export interface BatchShootShotState {
  shotId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  workstationId?: string;
  workstationName?: string;
  error?: string;
}

export interface BatchShootProgress {
  batchId: string;
  projectId: string;
  chapterId?: string;
  engine: 'comfyui' | 'tela';
  telaQuality: TelaQualityPreset;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  totalShots: number;
  completedShots: number;
  failedShots: number;
  activeShots: number;
  nodeCount: number;
  nodeNames: string[];
  message: string;
  startedAt: string;
  finishedAt?: string;
  shotStatuses: Record<string, BatchShootShotState>;
}

export const BuildRefmodInputSchema = z.object({
  assetId: z.string().trim().min(1).max(128),
  scope: z.enum(['project', 'global']).default('project'),
  workstationIds: z.array(z.string().trim().min(1).max(128)).optional(),
});

export type BuildRefmodInput = z.input<typeof BuildRefmodInputSchema>;

export interface BuildRefmodResult {
  name: string;
  sha256: string;
  results: Array<{
    workstationId: string;
    workstationName: string;
    ok: boolean;
    path?: string;
    message?: string;
  }>;
}

export interface LinkRecord {
  id: string;
  shotId: string | null;
  assetSha256: string;
  assetCategory: AssetCategory;
  hintRelPath: string;
  snapshotRelPath: string | null;
  createdAt: string;
}
