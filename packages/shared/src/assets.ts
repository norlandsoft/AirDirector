import { z } from 'zod';

export const GLOBAL_ASSET_CATEGORIES = [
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
] as const;

export const GlobalAssetCategorySchema = z.enum(GLOBAL_ASSET_CATEGORIES);
export type GlobalAssetCategory = z.infer<typeof GlobalAssetCategorySchema>;

export const PROJECT_ASSET_CATEGORIES = [
  'concept_drafts',
  'makeup',
  'blank_scenes',
  'camera_designs',
  'props_wardrobe',
  'scripts_refs',
  'audio_inputs',
  'other',
] as const;

export const ProjectAssetCategorySchema = z.enum(PROJECT_ASSET_CATEGORIES);
export type ProjectAssetCategory = z.infer<typeof ProjectAssetCategorySchema>;

export const AssetIntegrityStateSchema = z.enum(['ok', 'missing', 'corrupted']);
export type AssetIntegrityState = z.infer<typeof AssetIntegrityStateSchema>;

export const AssetMediaFormatSchema = z.enum(['all', 'image', 'video', 'audio', 'rig', 'other']);
export type AssetMediaFormat = z.infer<typeof AssetMediaFormatSchema>;

export const AssetSortBySchema = z.enum(['updated_at', 'title', 'size']);
export type AssetSortBy = z.infer<typeof AssetSortBySchema>;

export const AssetTagSchema = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .transform((t) => t.replace(/^#+/, '').trim().toLowerCase());

export const AssetQueryInputSchema = z.object({
  category: z.string().trim().min(1).optional(),
  tags: z.array(AssetTagSchema).optional(),
  search: z.string().trim().max(200).optional(),
  format: AssetMediaFormatSchema.optional(),
  sortBy: AssetSortBySchema.optional(),
});
export type AssetQueryInput = z.infer<typeof AssetQueryInputSchema>;

export const ImportGlobalAssetsInputSchema = z.object({
  filePaths: z.array(z.string().min(1)).min(1),
  category: GlobalAssetCategorySchema,
  tags: z.array(AssetTagSchema).optional().default([]),
});
export type ImportGlobalAssetsInput = z.infer<typeof ImportGlobalAssetsInputSchema>;

export const ImportProjectAssetsInputSchema = z.object({
  filePaths: z.array(z.string().min(1)).min(1),
  category: ProjectAssetCategorySchema,
  tags: z.array(AssetTagSchema).optional().default([]),
});
export type ImportProjectAssetsInput = z.infer<typeof ImportProjectAssetsInputSchema>;

export const UpdateGlobalAssetInputSchema = z.object({
  sha256: z.string().min(16).max(128),
  title: z.string().trim().min(1).max(200).optional(),
  category: GlobalAssetCategorySchema.optional(),
  tags: z.array(AssetTagSchema).optional(),
});
export type UpdateGlobalAssetInput = z.infer<typeof UpdateGlobalAssetInputSchema>;

export const UpdateProjectAssetInputSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(200).optional(),
  category: ProjectAssetCategorySchema.optional(),
  tags: z.array(AssetTagSchema).optional(),
});
export type UpdateProjectAssetInput = z.infer<typeof UpdateProjectAssetInputSchema>;

export const LinkGlobalAssetInputSchema = z.object({
  sha256: z.string().min(16).max(128),
  shotId: z.string().min(1).nullable().optional(),
});
export type LinkGlobalAssetInput = z.infer<typeof LinkGlobalAssetInputSchema>;

export const PromoteProjectAssetInputSchema = z.object({
  assetId: z.string().min(1).max(128),
  targetCategory: GlobalAssetCategorySchema,
  extraTags: z.array(AssetTagSchema).optional().default([]),
});
export type PromoteProjectAssetInput = z.infer<typeof PromoteProjectAssetInputSchema>;

export interface AssetProjectRef {
  projectId: string;
  projectTitle: string;
  lastSeenAt: string;
}

export interface GlobalAssetRecord {
  sha256: string;
  category: GlobalAssetCategory;
  title: string;
  fileName: string;
  relPath: string;
  fileSizeBytes: number;
  mimeType: string;
  metadataJson: string;
  integrityState: AssetIntegrityState;
  tags: string[];
  projectRefs: AssetProjectRef[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAssetRecord {
  id: string;
  source: 'local' | 'global_link';
  sha256: string;
  category: ProjectAssetCategory;
  globalCategory: GlobalAssetCategory | null;
  title: string;
  fileName: string;
  relPath: string;
  fileSizeBytes: number;
  mimeType: string;
  metadataJson: string;
  integrityState: AssetIntegrityState;
  tags: string[];
  shotId: string | null;
  linkId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetTagCount {
  tag: string;
  count: number;
}

export interface GlobalAssetListResponse {
  assets: GlobalAssetRecord[];
  categoryCounts: Record<string, number>;
  tagCounts: AssetTagCount[];
  totalCount: number;
}

export interface ProjectAssetListResponse {
  assets: ProjectAssetRecord[];
  categoryCounts: Record<string, number>;
  tagCounts: AssetTagCount[];
  totalCount: number;
  localCount: number;
  linkedCount: number;
}

export interface ImportAssetsResult {
  imported: number;
  deduplicated: number;
  skipped: number;
  errors: string[];
}

export interface VerifyChecksumsResult {
  total: number;
  ok: number;
  missing: number;
  corrupted: number;
}

export interface RelinkOfflineResult {
  scannedFiles: number;
  relinked: number;
  stillMissing: number;
}

export function mapGlobalToProjectCategory(category: GlobalAssetCategory): ProjectAssetCategory {
  switch (category) {
    case 'characters':
      return 'makeup';
    case 'locations':
    case 'broll_archive':
      return 'blank_scenes';
    case 'godot_rigs':
      return 'camera_designs';
    case 'wardrobe':
    case 'props':
      return 'props_wardrobe';
    case 'audio':
      return 'audio_inputs';
    case 'luts':
    case 'palettes':
    case 'skills':
      return 'scripts_refs';
    default:
      return 'other';
  }
}

export function mapProjectToGlobalCategory(category: ProjectAssetCategory): GlobalAssetCategory {
  switch (category) {
    case 'concept_drafts':
      return 'locations';
    case 'makeup':
      return 'characters';
    case 'blank_scenes':
      return 'locations';
    case 'camera_designs':
      return 'godot_rigs';
    case 'props_wardrobe':
      return 'props';
    case 'audio_inputs':
      return 'audio';
    case 'scripts_refs':
      return 'skills';
    default:
      return 'broll_archive';
  }
}

export const ASSET_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
] as const;

export const AssetAspectRatioSchema = z.enum(ASSET_ASPECT_RATIOS);
export type AssetAspectRatio = z.infer<typeof AssetAspectRatioSchema>;

export const AssetImg2ImgReferenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('global'),
    relPath: z.string().trim().min(1).max(512),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    kind: z.literal('project'),
    relPath: z.string().trim().min(1).max(512),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    kind: z.literal('local_file'),
    absPath: z.string().trim().min(1).max(1024),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
]);

export type AssetImg2ImgReference = z.infer<typeof AssetImg2ImgReferenceSchema>;

export const PortraitSheetPanelPromptsSchema = z.object({
  closeup: z.string().trim().min(1).max(8000),
  fullFront: z.string().trim().min(1).max(8000),
  fullBack: z.string().trim().min(1).max(8000),
  negative: z.string().trim().max(4000).optional().default(''),
  negativeCloseup: z.string().trim().max(4000).optional(),
  negativeFullFront: z.string().trim().max(4000).optional(),
  negativeFullBack: z.string().trim().max(4000).optional(),
});
export type PortraitSheetPanelPrompts = z.infer<typeof PortraitSheetPanelPromptsSchema>;

export const ConceptAssetRoleSchema = z.enum(['scene_sketch', 'character_clay']);
export type ConceptAssetRole = z.infer<typeof ConceptAssetRoleSchema>;

export const CharacterClayLayoutSchema = z.enum(['single', 'sheet_3zone']);
export type CharacterClayLayout = z.infer<typeof CharacterClayLayoutSchema>;

export const AssetConceptMetadataSchema = z.object({
  conceptRole: ConceptAssetRoleSchema.optional(),
  conceptKey: z.string().trim().max(128).optional(),
  clayLayout: CharacterClayLayoutSchema.optional(),
  derivedFromSha256: z.string().trim().max(128).optional(),
  derivedFromTitle: z.string().trim().max(200).optional(),
  derivedFromRole: ConceptAssetRoleSchema.optional(),
  sourceScriptUnitIds: z.array(z.string().trim().min(1).max(128)).max(64).optional(),
});
export type AssetConceptMetadata = z.infer<typeof AssetConceptMetadataSchema>;

export const StorySceneConceptSchema = z.object({
  key: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  sourceUnits: z.array(z.string().trim().min(1).max(128)).optional().default([]),
  spaceType: z.string().trim().max(120).optional().default(''),
  eraStyle: z.string().trim().max(160).optional().default(''),
  layoutElements: z.string().trim().max(1200).optional().default(''),
  cameraComposition: z.string().trim().max(400).optional().default(''),
  lightingHint: z.string().trim().max(400).optional().default(''),
  sketchPrompt: z.string().trim().min(1).max(4000),
  aspectRatio: AssetAspectRatioSchema.optional().default('16:9'),
});
export type StorySceneConcept = z.infer<typeof StorySceneConceptSchema>;

export const StoryCharacterConceptSchema = z.object({
  key: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  roleTier: z.enum(['lead', 'supporting']).optional().default('lead'),
  clayLayout: CharacterClayLayoutSchema.optional(),
  sourceUnits: z.array(z.string().trim().min(1).max(128)).optional().default([]),
  genderAge: z.string().trim().max(160).optional().default(''),
  heightBuild: z.string().trim().max(300).optional().default(''),
  facialStructure: z.string().trim().max(600).optional().default(''),
  hairSilhouette: z.string().trim().max(400).optional().default(''),
  outfitSilhouette: z.string().trim().max(600).optional().default(''),
  clayPrompt: z.string().trim().min(1).max(4000),
});
export type StoryCharacterConcept = z.infer<typeof StoryCharacterConceptSchema>;

export const StoryVisualPlanSchema = z.object({
  scenes: z.array(StorySceneConceptSchema).default([]),
  characters: z.array(StoryCharacterConceptSchema).default([]),
});
export type StoryVisualPlan = z.infer<typeof StoryVisualPlanSchema>;

export const ImageGenerationEngineSchema = z.enum(['comfyui', 'tela']);
export type ImageGenerationEngine = z.infer<typeof ImageGenerationEngineSchema>;

export const GenerateAssetImg2ImgInputSchema = z.object({
  jobId: z.string().trim().min(1).max(128).optional(),
  scope: z.enum(['global', 'project']),
  workstationId: z.string().trim().min(1).max(128).optional(),
  engine: ImageGenerationEngineSchema.optional().default('tela'),
  category: z.string().trim().min(1).max(64),
  prompt: z.string().trim().min(1, '请输入提示词').max(8000),
  negativePrompt: z.string().trim().max(4000).optional().default(''),
  references: z
    .array(AssetImg2ImgReferenceSchema)
    .max(9, '最多支持 9 张参考图')
    .optional()
    .default([]),
  aspectRatio: AssetAspectRatioSchema.optional().default('16:9'),
  upscale4k: z.boolean().optional().default(true),
  /** Fast 720p-class preview generation (e.g. story realistic sketches) prioritizing speed. */
  fastMode: z.boolean().optional().default(false),
  /**
   * Where generated project images are stored:
   * - `'asset_library'` (default): persisted under `01_brief/assets/<category>/` and indexed in `project_assets`.
   * - `'story_sketches'`: persisted strictly under `01_brief/story_sketches/` and associated only with chapter storylines (never shown in Asset Library).
   */
  storageTarget: z.enum(['asset_library', 'story_sketches']).optional().default('asset_library'),
  /** When true, automatically generates 3 synchronized high-res panels and stitches into a single strict 3-zone 4K 16:9 (3840x2160) sheet. */
  portraitSheetMode: z.boolean().optional().default(false),
  portraitSheetPrompts: PortraitSheetPanelPromptsSchema.optional(),
  conceptMeta: AssetConceptMetadataSchema.optional(),
  steps: z.number().int().min(1).max(60).optional().default(6),
  seed: z.number().int().min(-1).max(9007199254740991).nullable().optional().default(null),
  title: z.string().trim().max(200).optional(),
  tags: z.array(AssetTagSchema).optional().default([]),
});

export type GenerateAssetImg2ImgInput = z.input<typeof GenerateAssetImg2ImgInputSchema>;
export type ParsedGenerateAssetImg2ImgInput = z.infer<typeof GenerateAssetImg2ImgInputSchema>;

export type AssetGenerationStage =
  | 'queued'
  | 'uploading'
  | 'submitting'
  | 'running'
  | 'upscaling'
  | 'downloading'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AssetGenerationProgress {
  jobId: string;
  stage: AssetGenerationStage;
  percent: number;
  step?: number;
  maxSteps?: number;
  message: string;
}

export const ShotFrameReferenceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('global'),
    relPath: z.string().trim().min(1).max(512),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    kind: z.literal('project'),
    relPath: z.string().trim().min(1).max(512),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    kind: z.literal('shot_frame'),
    relPath: z.string().trim().min(1).max(512),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
  z.object({
    kind: z.literal('local_file'),
    absPath: z.string().trim().min(1).max(1024),
    fileName: z.string().trim().min(1).max(255).optional(),
  }),
]);
export type ShotFrameReference = z.infer<typeof ShotFrameReferenceSchema>;

export const GenerateShotFrameInputSchema = z.object({
  jobId: z.string().trim().min(1).max(128).optional(),
  chapterId: z.string().trim().min(1).max(128),
  shotId: z.string().trim().min(1).max(128),
  slot: z.enum(['scene_ref', 'start', 'end']),
  workstationId: z.string().trim().min(1).max(128).optional(),
  prompt: z.string().trim().min(1, '请输入首尾帧布景提示词').max(8000),
  negativePrompt: z.string().trim().max(4000).optional().default(''),
  references: z
    .array(ShotFrameReferenceSchema)
    .max(9, '最多支持 9 张参考图')
    .optional()
    .default([]),
  aspectRatio: AssetAspectRatioSchema.optional().default('16:9'),
  upscale4k: z.boolean().optional().default(true),
  steps: z.number().int().min(1).max(60).optional().default(6),
  seed: z.number().int().min(-1).max(9007199254740991).nullable().optional().default(null),
  autoBind: z.boolean().optional().default(false),
});
export type GenerateShotFrameInput = z.input<typeof GenerateShotFrameInputSchema>;
export type ParsedGenerateShotFrameInput = z.infer<typeof GenerateShotFrameInputSchema>;

export interface GenerateShotFrameResult {
  jobId: string;
  frameId: string;
  chapterId: string;
  shotId: string;
  slot: 'scene_ref' | 'start' | 'end';
  sha256: string;
  relPath: string;
  fileName: string;
  seed: number;
  width: number;
  height: number;
  durationMs: number;
  deduplicated: boolean;
  upscaled4k: boolean;
  engine: ImageGenerationEngine;
  createdAt: string;
}

export interface GenerateAssetImg2ImgResult {
  jobId: string;
  workflowId: 'G01' | 'G02' | 'H3-IMAGE';
  engine?: ImageGenerationEngine;
  scope: 'global' | 'project';
  sha256: string;
  relPath: string;
  fileName: string;
  title: string;
  category: string;
  seed: number;
  width: number;
  height: number;
  durationMs: number;
  deduplicated: boolean;
  upscaled4k?: boolean;
  upscaleError?: string;
  sheetType?: 'portrait_3zone_4k' | 'clay_3zone_4k';
  assetId?: string;
}
