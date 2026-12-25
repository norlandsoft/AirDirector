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
  })
  .refine((c) => c.trimOutMs > c.trimInMs, {
    message: 'trimOutMs must be greater than trimInMs',
  })
  .refine((c) => c.trimOutMs <= c.sourceDurationMs, {
    message: 'trimOutMs must not exceed sourceDurationMs',
  });

export type TimelineVideoClip = z.infer<typeof TimelineVideoClipSchema>;

export const AudioTrackKindSchema = z.enum(['a1', 'a2', 'a3']);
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

export const EditTimelineDocSchema = z.object({
  schemaVersion: z.literal('1.0').default('1.0'),
  fps: z.number().positive().max(120).default(30),
  videoClips: z.array(TimelineVideoClipSchema).default([]),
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
      a1: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
      a2: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 0.65 }),
      a3: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 0.85 }),
      s1: TrackControlStateSchema.default({ muted: false, solo: false, locked: false, volume: 1 }),
    })
    .default({
      v1: { muted: false, solo: false, locked: false, volume: 1 },
      a1: { muted: false, solo: false, locked: false, volume: 1 },
      a2: { muted: false, solo: false, locked: false, volume: 0.65 },
      a3: { muted: false, solo: false, locked: false, volume: 0.85 },
      s1: { muted: false, solo: false, locked: false, volume: 1 },
    }),
  updatedAt: z.string().default(''),
});

export type EditTimelineDoc = z.infer<typeof EditTimelineDocSchema>;
export type EditTimelineDocInput = z.input<typeof EditTimelineDocSchema>;
