import { z } from 'zod';
import { PosixRelPathSchema } from './project.js';

export const VideoTransitionTypeSchema = z.enum([
  'none',
  'cross-dissolve',
  'dip-black',
  'smooth-cut',
]);
export type VideoTransitionType = z.infer<typeof VideoTransitionTypeSchema>;

export const VideoTransitionSchema = z.object({
  type: VideoTransitionTypeSchema.default('none'),
  durationMs: z.number().int().min(0).max(5000).default(500),
});
export type VideoTransition = z.infer<typeof VideoTransitionSchema>;

export const ClipColorGradeSchema = z.object({
  /** Brightness / exposure offset in [-1, 1] (0 = neutral) */
  exposure: z.number().min(-1).max(1).default(0),
  /** Contrast multiplier in [0.5, 1.8] (1 = neutral) */
  contrast: z.number().min(0.5).max(1.8).default(1),
  /** Saturation multiplier in [0, 2] (1 = neutral) */
  saturation: z.number().min(0).max(2).default(1),
  /** Color temperature in [-1, 1] (negative = cool/blue, positive = warm/amber) */
  temperature: z.number().min(-1).max(1).default(0),
  /** Tint in [-1, 1] (negative = green, positive = magenta) */
  tint: z.number().min(-1).max(1).default(0),
  /** Midtone gamma in [0.5, 2] (1 = neutral) */
  gamma: z.number().min(0.5).max(2).default(1),
  /** Optional relative path to a `.cube` 3D LUT */
  lutRelPath: PosixRelPathSchema.nullable().default(null),
  lutSource: z.enum(['project', 'library']).default('library'),
  lutIntensity: z.number().min(0).max(1).default(1),
});
export type ClipColorGrade = z.infer<typeof ClipColorGradeSchema>;

export const DEFAULT_CLIP_COLOR_GRADE: ClipColorGrade = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  gamma: 1,
  lutRelPath: null,
  lutSource: 'library',
  lutIntensity: 1,
};

export const ClipReframeSchema = z.object({
  /** Horizontal pan offset in [-1, 1] (0 = center) */
  panX: z.number().min(-1).max(1).default(0),
  /** Vertical pan offset in [-1, 1] (0 = center) */
  panY: z.number().min(-1).max(1).default(0),
});
export type ClipReframe = z.infer<typeof ClipReframeSchema>;

export const TimelineVideoClipSchema = z
  .object({
    id: z.string().min(1).max(128),
    shotId: z.string().min(1).max(128).nullable().default(null),
    chapterId: z.string().min(1).max(128).nullable().default(null),
    title: z.string().min(1).max(200),
    mediaRelPath: PosixRelPathSchema.nullable().default(null),
    sourceDurationMs: z.number().int().min(200).max(3_600_000),
    trimInMs: z.number().int().min(0),
    trimOutMs: z.number().int().min(200),
    speed: z.number().min(0.25).max(4).default(1),
    zoom: z.number().min(0.5).max(3).default(1),
    opacity: z.number().min(0).max(1).default(1),
    volume: z.number().min(0).max(2).default(1),
    transitionIn: VideoTransitionSchema.default({ type: 'none', durationMs: 500 }),
    transitionOut: VideoTransitionSchema.default({ type: 'none', durationMs: 500 }),
    colorGrade: ClipColorGradeSchema.optional(),
    reframe: ClipReframeSchema.optional(),
  })
  .refine((c) => c.trimOutMs > c.trimInMs, {
    message: 'trimOutMs must be greater than trimInMs',
  })
  .refine((c) => c.trimOutMs <= c.sourceDurationMs, {
    message: 'trimOutMs must not exceed sourceDurationMs',
  });

export type TimelineVideoClip = z.infer<typeof TimelineVideoClipSchema>;

export const TimelineOverlayClipSchema = z.object({
  id: z.string().min(1).max(128),
  kind: z.enum(['media', 'title']).default('media'),
  title: z.string().min(1).max(200),
  relPath: PosixRelPathSchema.nullable().default(null),
  source: z.enum(['project', 'library']).default('project'),
  startMs: z.number().int().min(0),
  durationMs: z.number().int().min(200).max(3_600_000),
  /** Normalized center X (0..1, 0.5 = center) */
  x: z.number().min(0).max(1).default(0.5),
  /** Normalized center Y (0..1, 0.5 = center) */
  y: z.number().min(0).max(1).default(0.5),
  /** Width fraction of frame (0.1..1.0) */
  scale: z.number().min(0.1).max(1).default(0.35),
  opacity: z.number().min(0).max(1).default(1),
  titleText: z.string().max(500).optional(),
  fontSize: z.number().int().min(16).max(140).optional(),
  textColor: z.string().max(32).optional(),
  bgOpacity: z.number().min(0).max(1).optional(),
});
export type TimelineOverlayClip = z.infer<typeof TimelineOverlayClipSchema>;

export const AudioTrackKindSchema = z.enum(['a1', 'a2', 'a3', 'a4']);
export type AudioTrackKind = z.infer<typeof AudioTrackKindSchema>;

export const TimelineAudioClipSchema = z
  .object({
    id: z.string().min(1).max(128),
    track: AudioTrackKindSchema,
    title: z.string().min(1).max(200),
    assetSha256: z.string().min(16).max(128).nullable().default(null),
    source: z.enum(['project', 'library']).default('project'),
    relPath: PosixRelPathSchema,
    startMs: z.number().int().min(0),
    sourceDurationMs: z.number().int().min(100).max(7_200_000),
    trimInMs: z.number().int().min(0),
    trimOutMs: z.number().int().min(100),
    gain: z.number().min(0).max(2).default(1),
    fadeInMs: z.number().int().min(0).max(10_000).default(0),
    fadeOutMs: z.number().int().min(0).max(10_000).default(0),
    autoDuck: z.boolean().default(false),
  })
  .refine((c) => c.trimOutMs > c.trimInMs, {
    message: 'audio trimOutMs must be greater than trimInMs',
  });

export type TimelineAudioClip = z.infer<typeof TimelineAudioClipSchema>;

export const SubtitleStyleSchema = z.object({
  fontSize: z.number().int().min(12).max(96).default(36),
  positionY: z.enum(['bottom', 'middle', 'top']).default('bottom'),
  bgOpacity: z.number().min(0).max(1).default(0.72),
  textColor: z.string().max(32).default('#ffffff'),
});
export type SubtitleStyle = z.infer<typeof SubtitleStyleSchema>;

export const TimelineSubtitleCueSchema = z
  .object({
    id: z.string().min(1).max(128),
    shotId: z.string().min(1).max(128).nullable().default(null),
    startMs: z.number().int().min(0),
    endMs: z.number().int().min(100),
    text: z.string().max(2000),
  })
  .refine((c) => c.endMs > c.startMs, {
    message: 'subtitle endMs must be greater than startMs',
  });
export type TimelineSubtitleCue = z.infer<typeof TimelineSubtitleCueSchema>;

export const TrackControlStateSchema = z.object({
  muted: z.boolean().default(false),
  solo: z.boolean().default(false),
  locked: z.boolean().default(false),
  volume: z.number().min(0).max(2).default(1),
});
export type TrackControlState = z.infer<typeof TrackControlStateSchema>;

export const TimelineAspectRatioSchema = z.enum(['16:9', '9:16', '1:1']);
export type TimelineAspectRatio = z.infer<typeof TimelineAspectRatioSchema>;

export const EditTimelineDocSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  fps: z.number().positive().max(120).default(24),
  aspectRatio: TimelineAspectRatioSchema.default('16:9'),
  videoClips: z.array(TimelineVideoClipSchema).default([]),
  overlayClips: z.array(TimelineOverlayClipSchema).default([]),
  audioClips: z.array(TimelineAudioClipSchema).default([]),
  subtitles: z.array(TimelineSubtitleCueSchema).default([]),
  subtitleStyle: SubtitleStyleSchema.default({
    fontSize: 36,
    positionY: 'bottom',
    bgOpacity: 0.72,
    textColor: '#ffffff',
  }),
  tracks: z
    .object({
      v1: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
      v2: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
      a1: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
      a2: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 0.65 }),
      a3: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 0.85 }),
      a4: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 0.55 }),
      s1: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
    })
    .default({
      v1: { muted: false, solo: false, locked: false, volume: 1 },
      v2: { muted: false, solo: false, locked: false, volume: 1 },
      a1: { muted: false, solo: false, locked: false, volume: 1 },
      a2: { muted: false, solo: false, locked: false, volume: 0.65 },
      a3: { muted: false, solo: false, locked: false, volume: 0.85 },
      a4: { muted: false, solo: false, locked: false, volume: 0.55 },
      s1: { muted: false, solo: false, locked: false, volume: 1 },
    }),
  updatedAt: z.string().default(''),
});

export type EditTimelineDoc = z.infer<typeof EditTimelineDocSchema>;
export type EditTimelineDocInput = z.input<typeof EditTimelineDocSchema>;

export const VoiceCloneGenerateInputSchema = z.object({
  refAudioRelPath: PosixRelPathSchema,
  refAudioSource: z.enum(['project', 'library']).default('project'),
  targetText: z.string().trim().min(1).max(2000),
  refText: z.string().max(1000).optional(),
  language: z.string().trim().min(1).max(40).default('Chinese'),
  instruct: z.string().max(500).optional(),
  title: z.string().trim().min(1).max(160).optional(),
  seed: z.number().int().min(0).max(2_147_483_647).optional(),
  workstationId: z.string().trim().min(1).max(128).optional(),
});
export type VoiceCloneGenerateInput = z.input<typeof VoiceCloneGenerateInputSchema>;

export interface VoiceCloneGenerateResult {
  assetId: string;
  title: string;
  relPath: string;
  sha256: string;
  durationMs: number;
  workstationId: string;
  elapsedMs: number;
}
