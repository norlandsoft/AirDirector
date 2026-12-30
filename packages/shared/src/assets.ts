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

// ============================================================================
// 3D Venue / Location Model Generation & Camera Staging
// ============================================================================

export const VENUE_3D_PRESET_TYPES = [
  'apartment',
  'office',
  'villa',
  'street',
  'cafe',
  'custom',
] as const;

export const Venue3DPresetTypeSchema = z.enum(VENUE_3D_PRESET_TYPES);
export type Venue3DPresetType = z.infer<typeof Venue3DPresetTypeSchema>;

export const Venue3DStyleModeSchema = z.enum(['cutaway', 'enclosed', 'exterior']);
export type Venue3DStyleMode = z.infer<typeof Venue3DStyleModeSchema>;

export const Venue3DCameraRoleSchema = z.enum([
  'overview',
  'wide',
  'medium',
  'closeup',
  'ots',
  'reverse',
  'custom',
]);
export type Venue3DCameraRole = z.infer<typeof Venue3DCameraRoleSchema>;

const FiniteVec3Schema = z.tuple([
  z.number().finite().min(-2000).max(2000),
  z.number().finite().min(-2000).max(2000),
  z.number().finite().min(-2000).max(2000),
]);

export const Venue3DCameraPresetSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  role: Venue3DCameraRoleSchema.optional().default('custom'),
  lensMm: z.number().finite().min(10).max(250).default(35),
  /** Position in glTF/Three.js Y-up world meters [x, y, z]. */
  position: FiniteVec3Schema,
  /** Look-at target in glTF/Three.js Y-up world meters [x, y, z]. */
  target: FiniteVec3Schema,
  note: z.string().trim().max(400).optional(),
});
export type Venue3DCameraPreset = z.infer<typeof Venue3DCameraPresetSchema>;

export const Venue3DAssetMetadataSchema = z.object({
  kind: z.literal('venue_3d'),
  preset: Venue3DPresetTypeSchema.default('custom'),
  prompt: z.string().max(8000).default(''),
  styleMode: Venue3DStyleModeSchema.default('cutaway'),
  generatedBy: z.enum(['ai_blender', 'template_blender']).default('template_blender'),
  dimensionsMeters: FiniteVec3Schema.optional(),
  cameras: z.array(Venue3DCameraPresetSchema).max(64).default([]),
  /** POSIX relative path to companion .blend file inside project/library root (if saved). */
  blendRelPath: z.string().max(512).nullable().optional(),
  /** POSIX relative path to companion .py bpy script inside project/library root (if saved). */
  scriptRelPath: z.string().max(512).nullable().optional(),
  blenderVersion: z.string().max(120).nullable().optional(),
  aiNote: z.string().max(500).nullable().optional(),
  updatedAt: z.string().max(64).optional(),
});
export type Venue3DAssetMetadata = z.infer<typeof Venue3DAssetMetadataSchema>;

export function is3DModelAsset(mimeType: string, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    mimeType === 'model/gltf-binary' ||
    mimeType === 'model/gltf+json' ||
    lower.endsWith('.glb') ||
    lower.endsWith('.gltf')
  );
}

export function parseVenue3DMetadata(metadataJson: string | null | undefined): Venue3DAssetMetadata | null {
  if (!metadataJson || metadataJson === '{}') return null;
  try {
    const raw = JSON.parse(metadataJson) as unknown;
    if (!raw || typeof raw !== 'object') return null;
    if ((raw as Record<string, unknown>).kind !== 'venue_3d') return null;
    const parsed = Venue3DAssetMetadataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const GenerateVenue3DInputSchema = z.object({
  jobId: z.string().trim().min(1).max(128).optional(),
  scope: z.enum(['global', 'project']),
  category: z.string().trim().min(1).max(64),
  preset: Venue3DPresetTypeSchema.default('apartment'),
  styleMode: Venue3DStyleModeSchema.default('cutaway'),
  title: z.string().trim().max(200).optional(),
  prompt: z.string().trim().max(8000).optional().default(''),
  cameraCount: z.number().int().min(3).max(12).optional().default(6),
  /** Optional AI-authored bpy Python script; if omitted, uses AirDirector's parametric Blender builder. */
  pythonCode: z.string().max(120000).optional(),
  generatedBy: z.enum(['ai_blender', 'template_blender']).optional().default('template_blender'),
  tags: z.array(AssetTagSchema).optional().default([]),
});
export type GenerateVenue3DInput = z.input<typeof GenerateVenue3DInputSchema>;
export type ParsedGenerateVenue3DInput = z.infer<typeof GenerateVenue3DInputSchema>;

export interface GenerateVenue3DResult {
  jobId: string;
  scope: 'global' | 'project';
  sha256: string;
  relPath: string;
  fileName: string;
  title: string;
  category: string;
  fileSizeBytes: number;
  durationMs: number;
  deduplicated: boolean;
  assetId?: string;
  metadata: Venue3DAssetMetadata;
  usedFallbackTemplate?: boolean;
  fallbackReason?: string | null;
}

export interface Venue3DEnvironmentStatus {
  blenderAvailable: boolean;
  blenderPath: string | null;
  blenderVersion: string | null;
}

export const SaveVenue3DCamerasInputSchema = z.object({
  scope: z.enum(['global', 'project']),
  sha256: z.string().trim().min(16).max(128),
  assetId: z.string().trim().min(1).max(128).optional(),
  cameras: z.array(Venue3DCameraPresetSchema).max(64),
});
export type SaveVenue3DCamerasInput = z.input<typeof SaveVenue3DCamerasInputSchema>;

export const SaveVenue3DSnapshotInputSchema = z.object({
  scope: z.enum(['global', 'project']),
  category: z.string().trim().min(1).max(64),
  dataUrl: z.string().min(32).max(32 * 1024 * 1024),
  title: z.string().trim().min(1).max(200),
  fileName: z.string().trim().min(1).max(200),
  cameraName: z.string().trim().max(120).optional(),
  lensMm: z.number().finite().min(10).max(250).optional(),
  venueSha256: z.string().trim().min(16).max(128),
  venueTitle: z.string().trim().max(200),
  tags: z.array(AssetTagSchema).optional().default([]),
});
export type SaveVenue3DSnapshotInput = z.input<typeof SaveVenue3DSnapshotInputSchema>;

export interface SaveVenue3DSnapshotResult {
  scope: 'global' | 'project';
  sha256: string;
  relPath: string;
  fileName: string;
  title: string;
  category: string;
  deduplicated: boolean;
  assetId?: string;
}

export interface Venue3DPresetDescriptor {
  id: Venue3DPresetType;
  zh: string;
  en: string;
  defaultStyleMode: Venue3DStyleMode;
  defaultTitleZh: string;
  defaultTitleEn: string;
  samplePromptZh: string;
  samplePromptEn: string;
}

export const VENUE_3D_PRESETS: readonly Venue3DPresetDescriptor[] = [
  {
    id: 'apartment',
    zh: '精装公寓',
    en: 'Apartment',
    defaultStyleMode: 'cutaway',
    defaultTitleZh: '现代原木风精装公寓',
    defaultTitleEn: 'Modern Oak Apartment',
    samplePromptZh:
      '三室一厅现代原木风公寓剖面模型，含客厅（浅蓝三人沙发、绿单人椅、木茶几、电视柜、绿植）、开放式餐厨（鼠尾草绿橱柜、抽油烟机、灶台、冰箱、洗衣区）、卫生间、主卧（双人床、原木衣柜、书桌）与书房。',
    samplePromptEn:
      'Modern cutaway 3-room apartment with warm oak floors, living room (blue sofa, sage armchair, coffee table, TV, plants), kitchen (sage cabinetry, hood, stove, fridge, laundry), bathroom, bedroom, and study.',
  },
  {
    id: 'office',
    zh: '现代办公室',
    en: 'Office',
    defaultStyleMode: 'cutaway',
    defaultTitleZh: '现代创意办公室',
    defaultTitleEn: 'Modern Creative Office',
    samplePromptZh:
      '开放式科技创意办公室，含玻璃隔断会议室（长会议桌与座椅、大屏）、6人协作工位区（双屏显示器与人体工学椅）、前台接待区、咖啡茶水吧台与落地窗休闲沙发角。',
    samplePromptEn:
      'Open-plan creative office with glass-walled conference room, 6-desk workstation pods with dual monitors, reception counter, coffee pantry bar, and window lounge corner.',
  },
  {
    id: 'villa',
    zh: '独栋别墅',
    en: 'Villa',
    defaultStyleMode: 'cutaway',
    defaultTitleZh: '现代庭院独栋别墅',
    defaultTitleEn: 'Modern Courtyard Villa',
    samplePromptZh:
      '现代极简双层庭院别墅，挑空落地窗客厅、开放式岛台厨房、木质露台与蓝绿色户外泳池、躺椅遮阳伞、二层悬挑露台与景观绿植围墙。',
    samplePromptEn:
      'Modern two-level courtyard villa with open living hall, kitchen island, timber terrace deck, turquoise swimming pool with loungers, cantilevered upper loft, and landscaped garden.',
  },
  {
    id: 'street',
    zh: '城市街道',
    en: 'City Street',
    defaultStyleMode: 'exterior',
    defaultTitleZh: '影视实景城市街区',
    defaultTitleEn: 'Cinematic Urban Street',
    samplePromptZh:
      '都市商业步行街区，双向沥青路面与斑马线、石材人行道、两侧错落多层商铺建筑（咖啡遮阳棚、橱窗、阳台上层、竖招灯箱、屋顶设备）、路灯、长椅、行道树与路边停放车辆。',
    samplePromptEn:
      'Cinematic urban street block with asphalt road, crosswalk, stone sidewalks, multi-story storefronts with awnings and signage, streetlamps, benches, trees, and parked cars.',
  },
  {
    id: 'cafe',
    zh: '文艺咖啡馆',
    en: 'Cafe',
    defaultStyleMode: 'cutaway',
    defaultTitleZh: '转角精品咖啡馆',
    defaultTitleEn: 'Boutique Corner Cafe',
    samplePromptZh:
      '温暖复古转角咖啡馆，人字拼木地板、水磨石与胡桃木意式咖啡吧台（咖啡机、甜品玻璃柜、黑板菜单、吊灯）、大面积临街格子窗与户外遮阳篷外摆桌椅、皮质卡座与满墙书架。',
    samplePromptEn:
      'Warm corner boutique cafe with oak floors, espresso bar counter, pastry showcase, hanging menu board, pendant lights, large street-facing windows, leather booths, bookshelf wall, and sidewalk seating.',
  },
  {
    id: 'custom',
    zh: '自定义场地',
    en: 'Custom Set',
    defaultStyleMode: 'cutaway',
    defaultTitleZh: '自定义 3D 拍摄场地',
    defaultTitleEn: 'Custom 3D Production Set',
    samplePromptZh:
      '自由描述任意拍摄空间（如复古书店、病房、法院、拳击馆、实验室、古风庭院等），AI 将结合 Blender 定制完整空间布局、陈设与多机位。',
    samplePromptEn:
      'Describe any filming location (bookstore, hospital room, courtroom, boxing gym, lab, courtyard, etc.) and AI + Blender will construct the 3D set and camera rig.',
  },
] as const;

export function buildVenue3DAgentPrompt(options: {
  preset: Venue3DPresetType;
  styleMode: Venue3DStyleMode;
  title?: string;
  prompt: string;
  cameraCount: number;
  hasReferenceImages?: boolean;
  isZh?: boolean;
}): string {
  const presetInfo = VENUE_3D_PRESETS.find((p) => p.id === options.preset) ?? VENUE_3D_PRESETS[5];
  const styleDesc =
    options.styleMode === 'cutaway'
      ? '剖面鸟瞰写实建筑模型（无顶板，外墙与隔断墙高度约 2.75–2.95m、带木踢脚线与真实窗框窗帘，俯视即可纵览全局，同时室内 1.55m 平拍视角宽敞真实）'
      : options.styleMode === 'enclosed'
        ? '封闭室内实景影视棚（完整墙体 + 顶板与吊顶造型，层高 3.5–3.8m，空间开阔便于室内广角与摇臂布机位）'
        : '户外开放街区/建筑实景（含道路、建筑立面、门头橱窗、景观绿植与宽阔拍摄通道）';
  const camCount = Math.max(3, Math.min(12, Math.floor(options.cameraCount || 6)));
  const userDesc = options.prompt.trim() || presetInfo.samplePromptZh;

  return [
    options.isZh !== false
      ? `你是一位精通影视美术置景与建筑写实建模的 Blender Python (bpy) 资深技术美术师。请为场地「${options.title?.trim() || presetInfo.defaultTitleZh}」（类型：${presetInfo.zh}）编写一段高写实度、大尺度影视棚级 3D 场地建模脚本。`
      : `You are a senior architectural & film-set Blender Python (bpy) technical artist. Write a photorealistic, spacious film-set 3D venue script for "${options.title?.trim() || presetInfo.defaultTitleEn}" (${presetInfo.en}).`,
    '',
    `【空间形态】${styleDesc}`,
    `【用户场地需求】${userDesc}`,
    options.hasReferenceImages
      ? '【参考图对齐】用户已附加参考图片，请仔细分析参考图中的空间布局、房间关系、家具造型、配色材质与光影质感，忠实还原并按影视拍摄尺度适度放大空间。'
      : '',
    '',
    '【影视仿真造型、纯色单色材质与大空间机位铁律】',
    '1. 【室内空间放大 1.5 倍，给摄像机留出充足空间】：严禁做成逼仄狭窄的小格子！多房间室内总尺度至少 15m × 12m（单空间/咖啡馆/客厅至少 13m × 10m，别墅/街道至少 18m × 14m）；主通道与家具周围必须留出 ≥ 2.2m–2.8m 的开阔机位退距，确保 24mm/35mm/50mm/85mm 摄像机在室内任意角度架设都不穿墙、不贴脸、有前中后景纵深。',
    '2. 【纯单色高级材质（不要纹理贴图），靠仿真造型与粗糙度/金属度实现写实感】：严格使用纯净的建筑级单色 PBR 材质（禁止生成任何杂乱的噪点/木纹/砖纹/花纹图片贴图！仅通过干净克制的低饱和单色配色 + 真实 Roughness/Metallic 质感区分哑光墙面、温润木器、绒布沙发、亮面陶瓷、拉丝金属与半透明玻璃；墙面明度不超过 0.87 以保留柔和的阴影和体块层次）。',
    '3. 【仿真家具与建筑造型：必须调用内置 `ad_arch_kit` 曲面仿真组件，禁止用僵硬直棱方块糊弄】：运行环境已内置 `ad_arch_kit.py`，脚本开头必须写：',
    '   `import bpy, math`',
    '   `from ad_arch_kit import *`',
    '   `reset_scene("' + options.styleMode + '")`',
    '   内置仿真建模与单色材质 API（请优先复用，组合搭建高仿真空间）：',
    '   - 纯单色材质：`mat_solid(rgba, roughness=0.72, metallic=0.0)`, `mat_plaster(rgba=(0.86,0.85,0.83,1.0))`, `mat_wood_oak(tint=(0.82,0.71,0.57))`, `mat_wood_walnut()`, `mat_fabric(rgba)`, `mat_leather(rgba)`, `mat_marble()`, `mat_tile()`, `mat_ceramic()`, `mat_concrete()`, `mat_metal(rgba, roughness)`, `mat_brass()`, `mat_chrome()`, `mat_glass()`, `mat_emissive(rgba, strength)`',
    '   - 建筑与曲面仿真家具组件（全部带 Subdivision 平滑曲面 / 外撇细圆锥腿 / 门缝拉手 / 波浪褶皱窗帘 / 仿真阔叶植物）：',
    '     * `add_plank_floor(name, loc, size, base_mat, accent_mat, accent_count=10)`（纯色原木地板 + 少量同色系深浅拼板）',
    '     * `add_wall_with_baseboard(name, p1, p2, height=2.85, thickness=0.22, wall_mat, baseboard_mat)`（带木踢脚线墙体）',
    '     * `add_window_frame(prefix, loc, size, frame_mat, glass_mat, curtain_mat)`（推拉窗框+窗台+波浪褶皱窗帘）',
    '     * `add_door_frame(prefix, loc, width=0.92, height=2.15, depth=0.22, rot_z_deg=0, open_angle_deg=32, wood_mat)`（半开带把手木门框）',
    '     * `add_sofa(prefix, loc, length=2.6, depth=1.0, rot_z=0, fabric_mat, wood_mat, pillow_mats)`（Subsurf 饱满软包沙发+圆润抱枕+外撇木腿）',
    '     * `add_armchair(prefix, loc, rot_z=0, fabric_mat, wood_mat, pillow_mat)`（饱满软包单人沙发）',
    '     * `add_chair(prefix, loc, rot_z=0, seat_mat, wood_mat)`（微曲靠背+外撇细腿北欧餐椅/书椅）',
    '     * `add_coffee_table(prefix, loc, width=1.4, depth=0.8, height=0.42, rot_z=0, top_mat, leg_mat)`',
    '     * `add_dining_set(prefix, loc, seats=4, rot_z=0, wood_mat, chair_mat)`（餐桌+多把餐椅+花瓶）',
    '     * `add_bed(prefix, loc, width=1.85, length=2.15, rot_z=0, wood_mat, sheet_mat, duvet_mat)`（软包床头+圆润床垫被褥+双枕+双床头柜台灯）',
    '     * `add_wardrobe(prefix, loc, width=2.1, depth=0.62, height=2.25, rot_z=0, wood_mat)`（多扇独立门缝+细长黄铜拉手衣柜）',
    '     * `add_kitchen_run(prefix, loc, length=3.2, rot_z=0, cab_mat, top_mat)`（独立门缝橱柜+灶台+弯管天鹅颈龙头水槽+锥形烟机+吊柜）',
    '     * `add_desk_setup(prefix, loc, width=1.55, rot_z=0, wood_mat, chair_mat)`（书桌+显示器+键盘+台灯+书椅）',
    '     * `add_tv_console(prefix, loc, width=2.1, rot_z=0, wood_mat)`（电视柜+超薄液晶电视）',
    '     * `add_rug(name, loc, w, d, fabric_mat, rot_z=0)`、`add_plant(prefix, loc, height=1.6)`（真实弯曲阔叶绿植）、`add_floor_lamp(prefix, loc)`、`add_pendant_lamp(prefix, loc)`、`add_bookshelf(prefix, loc)`、`add_wall_art(prefix, loc)`',
    '   - 自行扩展特殊道具时，请使用 `add_cushion(...)`（软包曲面）、`add_tapered_leg(...)`（外撇细腿）、`add_tube_path(...)`（弯管）、`add_cone(...)`、`add_cyl(...)`、`add_slab(..., bevel=0.01)` 保持统一高仿真工艺，避免无倒角死板方盒。',
    `4. 【机位布置规范】：使用 \`add_cinema_camera(cam_id, name, role, loc, target, lens_mm, note)\` 布置 ${camCount} 台机位（第 1 台必须为 \`CAM_01_OVERVIEW\`，放在高处 3/4 远处如 \`(0, -18, 14)\` 完整收纳整座场地；其余机位布置在宽敞通道或房间对角，高度 \`1.48–1.65m\`，离墙至少 \`0.9m\`，确保视线完全无遮挡）。\`role\` 仅限 \`overview / wide / medium / closeup / ots / reverse / custom\`。`,
    '5. 【标准收尾导出】：脚本末尾只需调用 `finalize_venue(dimensions_meters=(宽, 深, 高))`，它会自动保存 `venue.blend`、导出无过曝灯光的 `venue.glb`、渲染 `preview.png` 并写入 glTF Y-up 坐标的 `venue_meta.json`。切勿再手动调用 `export_scene.gltf(..., export_lights=True)`！',
    '',
    '【执行安全与输出格式（仅输出一个 ```python ... ``` 代码块，不要任何解释文字）】',
    '- 【直接输出代码，禁止调用终端或自行执行 Blender】：除读取用户附带的参考图外，不要搜索/读取工作区代码、不要创建或写入任何本地文件、不要自行运行 Blender 命令；AirDirector 会在收到代码后自动调用本机 Blender 执行。',
    '- 严禁使用 `subprocess`、`os.system`、`os.remove`、`shutil.rmtree`、`urllib`、`requests`、`socket`、`eval`、`exec`。',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildVenue3DRepairPrompt(options: {
  previousCode: string;
  blenderError: string;
  isZh?: boolean;
}): string {
  return [
    options.isZh !== false
      ? '你刚才编写的 Blender Python (bpy) 3D 场地脚本在无头 Blender 4.x/5.x 中运行报错，请直接修复并输出完整可运行的 ```python ... ``` 代码块（保留全部建模细节与 venue.glb / venue.blend / preview.png / venue_meta.json 输出契约；不要调用终端/文件工具或自行运行 Blender，不要解释废话）。'
      : 'Your previous Blender Python (bpy) venue script failed in headless Blender. Fix it and output the complete runnable ```python ... ``` block preserving venue.glb / venue.blend / preview.png / venue_meta.json exports (do not run shell/file tools or execute Blender yourself).',
    '',
    '【Blender 报错信息】',
    options.blenderError.slice(0, 1800),
    '',
    '【原脚本】',
    '```python',
    options.previousCode.slice(0, 18000),
    '```',
  ].join('\n');
}
