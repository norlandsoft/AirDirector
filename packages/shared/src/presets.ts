import { z } from 'zod';

export const PresetIdSchema = z.enum([
  'film',
  'nature',
  'podcast',
  'vlog',
  'tutorial',
  'ad',
]);

export type PresetId = z.infer<typeof PresetIdSchema>;

export const ExportProfileIdSchema = z.enum([
  '4k30_standard_master',
  '4k60_nature_master',
  '1080p30_standard_master',
  '1080p60_high_fps',
  '720p30_review_copy',
]);

export type ExportProfileId = z.infer<typeof ExportProfileIdSchema>;

export interface PresetDefinition {
  id: PresetId;
  label: string;
  subtitle: string;
  aspectRatio: string;
  letterbox?: string;
  width: number;
  height: number;
  fps: number;
  typicalDurationLabel: string;
  defaultExportProfile: ExportProfileId;
  description: string;
}

export const GENRE_PRESETS: Record<PresetId, PresetDefinition> = {
  film: {
    id: 'film',
    label: '影视短剧',
    subtitle: '场次编排，电影级分镜创作',
    aspectRatio: '16:9',
    letterbox: '2.39:1',
    width: 3840,
    height: 2160,
    fps: 30,
    typicalDurationLabel: '20–40 min',
    defaultExportProfile: '4k30_standard_master',
    description: '按场次-章节组织；Godot 锁机位 + Gemini 定首尾帧 + H3 补镜',
  },
  nature: {
    id: 'nature',
    label: '风光影像',
    subtitle: '4K 60fps 高码率自然纪实',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    fps: 60,
    typicalDurationLabel: '10 min',
    defaultExportProfile: '4k60_nature_master',
    description: '高码率原画与 60fps 流畅动态；重地点/光比标签与跨项目入库',
  },
  podcast: {
    id: 'podcast',
    label: '播客访谈',
    subtitle: '人声驱动，自动切分章节字幕',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    fps: 30,
    typicalDurationLabel: '20–40 min',
    defaultExportProfile: '4k30_standard_master',
    description: '人声主轨驱动 + 本地 ASR 自动切分章节与字幕',
  },
  vlog: {
    id: 'vlog',
    label: '视频记录',
    subtitle: '轻量代理，极速挑片与粗剪',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    fps: 30,
    typicalDurationLabel: '20–40 min',
    defaultExportProfile: '4k30_standard_master',
    description: '边拍边丢 02_takes/，720p 硬件 Proxy 极速挑镜头',
  },
  tutorial: {
    id: 'tutorial',
    label: '知识教程',
    subtitle: '讲稿录屏驱动，局部精准重录',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    fps: 30,
    typicalDurationLabel: '20–40 min',
    defaultExportProfile: '4k30_standard_master',
    description: '讲稿/录屏主轨驱动 + 局部重录替换，拒绝整段返工',
  },
  ad: {
    id: 'ad',
    label: '广告创意',
    subtitle: '主视觉样片，多比例套版输出',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    fps: 30,
    typicalDurationLabel: '1–5 min',
    defaultExportProfile: '4k30_standard_master',
    description: '先出主视觉样片，再由 dsh 批量套版导出多比例',
  },
};

export interface ExportProfileDefinition {
  id: ExportProfileId;
  label: string;
  width: number;
  height: number;
  fps: number;
  videoCodec: 'h264_videotoolbox' | 'hevc_videotoolbox';
  videoBitrateMbps: number;
  audioSampleRateHz: number;
  audioBitrateKbps: number;
  note: string;
}

export const EXPORT_PROFILES: Record<ExportProfileId, ExportProfileDefinition> = {
  '4k30_standard_master': {
    id: '4k30_standard_master',
    label: '4K30 Standard Master',
    width: 3840,
    height: 2160,
    fps: 30,
    videoCodec: 'hevc_videotoolbox',
    videoBitrateMbps: 35,
    audioSampleRateHz: 48000,
    audioBitrateKbps: 320,
    note: '默认主力 4K 交付母版（16:9，3840×2160，HEVC）',
  },
  '4k60_nature_master': {
    id: '4k60_nature_master',
    label: '4K60 Nature Master',
    width: 3840,
    height: 2160,
    fps: 60,
    videoCodec: 'hevc_videotoolbox',
    videoBitrateMbps: 50,
    audioSampleRateHz: 48000,
    audioBitrateKbps: 320,
    note: '风光高帧率母版（3840×2160，60fps，HEVC 50 Mbps）',
  },
  '1080p30_standard_master': {
    id: '1080p30_standard_master',
    label: '1080p30 Standard Master',
    width: 1920,
    height: 1080,
    fps: 30,
    videoCodec: 'h264_videotoolbox',
    videoBitrateMbps: 15,
    audioSampleRateHz: 48000,
    audioBitrateKbps: 256,
    note: '1080p 标准交付版（16:9，AAC 立体声）',
  },
  '1080p60_high_fps': {
    id: '1080p60_high_fps',
    label: '1080p60 High-FPS',
    width: 1920,
    height: 1080,
    fps: 60,
    videoCodec: 'h264_videotoolbox',
    videoBitrateMbps: 25,
    audioSampleRateHz: 48000,
    audioBitrateKbps: 256,
    note: '高帧率流畅版',
  },
  '720p30_review_copy': {
    id: '720p30_review_copy',
    label: '720p30 Review Copy',
    width: 1280,
    height: 720,
    fps: 30,
    videoCodec: 'h264_videotoolbox',
    videoBitrateMbps: 4,
    audioSampleRateHz: 48000,
    audioBitrateKbps: 128,
    note: '轻量审片版，20 分钟约 600 MB',
  },
};
