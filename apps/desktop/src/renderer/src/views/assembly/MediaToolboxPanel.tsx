import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Captions,
  Cpu,
  Download,
  Film,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Mic,
  Music,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  AsrSegmentRecord,
  AudioTrackKind,
  BrollGapItem,
  ShotRecord,
  TimelineSubtitleCue,
  VideoTransitionType,
} from '@airdirector/shared';
import { SidebarCollapseButton } from '../../components/SidebarToggle';
import {
  buildAudioMediaUrl,
  formatTimecode,
  type LeftDockTab,
  type PoolFilter,
  type PoolView,
  type RenderedVideoClip,
} from './types';

export interface AudioBinItem {
  id: string;
  title: string;
  relPath: string;
  sha256: string | null;
  source: 'project' | 'library';
  fileSizeBytes: number;
}

export interface LocalMediaBinItem {
  id: string;
  title: string;
  relPath: string;
  sha256: string;
  mimeType: string;
  fileSizeBytes: number;
  isVideo: boolean;
}

interface MediaToolboxPanelProps {
  isZh: boolean;
  fps: number;
  projectId: string | null;
  widthPx: number;
  activeTab: LeftDockTab;
  onTabChange: (tab: LeftDockTab) => void;
  onCollapse: () => void;
  shots: ShotRecord[];
  clips: RenderedVideoClip[];
  selectedShotId: string | null;
  scrollToShotSeq: number;
  subtitleCues: TimelineSubtitleCue[];
  selectedSubtitleId: string | null;
  selectedTransitionClipId: string | null;
  activeClip: RenderedVideoClip | null;
  chapterCodeById: Map<string, string>;
  onSelectShot: (shotId: string, jumpToStartSec?: number) => void;
  onAppendShotToTimeline: (shot: ShotRecord) => void;
  onAddLocalMediaToV1?: (item: LocalMediaBinItem) => void;
  onAddLocalMediaToV2?: (item: LocalMediaBinItem) => void;
  onAddAudioAssetToTimeline: (item: AudioBinItem, track: AudioTrackKind, durationMs: number) => void;
  onAddSubtitleAtPlayhead: () => void;
  onSelectSubtitle: (cueId: string, jumpToSec?: number) => void;
  onDeleteSubtitle: (cueId: string) => void;
  onSyncSubtitlesFromDialogue: () => void;
  onImportSrtText: (srtText: string) => void;
  onApplyAsrSegmentsToSubtitles?: (segments: AsrSegmentRecord[]) => void;
  onSeekToSec?: (sec: number) => void;
  onExportSrt: () => void;
  onApplyTransitionToSeam: (type: VideoTransitionType, durationMs: number) => void;
  onShootShot: (shot: ShotRecord) => void;
}

const AUDIO_EXT_REGEX = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const LOCAL_MEDIA_EXT_REGEX = /\.(mp4|mov|webm|mkv|m4v|png|jpg|jpeg|webp)$/i;
const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|mkv|m4v)$/i;

const VIDEO_TRANSITIONS: Array<{
  id: VideoTransitionType;
  zh: string;
  en: string;
  durationMs: number;
}> = [
  { id: 'cross-dissolve', zh: '交叉叠化', en: 'Cross Dissolve', durationMs: 500 },
  { id: 'dip-black', zh: '黑场过渡', en: 'Dip to Black', durationMs: 800 },
  { id: 'smooth-cut', zh: '平滑硬切', en: 'Smooth Cut', durationMs: 250 },
  { id: 'none', zh: '清除转场', en: 'Remove Transition', durationMs: 0 },
];

function probeAudioDurationMs(url: string | null, fallbackMs = 10_000): Promise<number> {
  if (!url) return Promise.resolve(fallbackMs);
  return new Promise((resolve) => {
    const audio = new Audio();
    const done = (ms: number): void => {
      audio.src = '';
      resolve(Math.max(500, Math.round(ms)));
    };
    const timer = setTimeout(() => done(fallbackMs), 2500);
    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        done(audio.duration * 1000);
      } else {
        done(fallbackMs);
      }
    };
    audio.onerror = () => {
      clearTimeout(timer);
      done(fallbackMs);
    };
    audio.src = url;
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaToolboxPanel({
  isZh,
  fps,
  projectId,
  widthPx,
  activeTab,
  onTabChange,
  onCollapse,
  shots,
  clips,
  selectedShotId,
  scrollToShotSeq,
  subtitleCues,
  selectedSubtitleId,
  selectedTransitionClipId,
  activeClip,
  chapterCodeById,
  onSelectShot,
  onAppendShotToTimeline,
  onAddLocalMediaToV1,
  onAddLocalMediaToV2,
  onAddAudioAssetToTimeline,
  onAddSubtitleAtPlayhead,
  onSelectSubtitle,
  onDeleteSubtitle,
  onSyncSubtitlesFromDialogue,
  onImportSrtText,
  onApplyAsrSegmentsToSubtitles,
  onSeekToSec,
  onExportSrt,
  onApplyTransitionToSeam,
  onShootShot,
}: MediaToolboxPanelProps): React.JSX.Element {
  const [poolQuery, setPoolQuery] = useState('');
  const [poolView, setPoolView] = useState<PoolView>('list');
  const [poolFilter, setPoolFilter] = useState<PoolFilter>('all');
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const shotItemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Local imported B-Roll / Screen Recording / Packshot media bin (Vlog / Tutorial / Ad / Podcast)
  const [localMediaItems, setLocalMediaItems] = useState<LocalMediaBinItem[]>([]);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyStatusMsg, setProxyStatusMsg] = useState<string | null>(null);

  // Podcast / Vlog Local Whisper ASR & B-Roll Gap state
  const [asrSegments, setAsrSegments] = useState<AsrSegmentRecord[]>([]);
  const [brollGaps, setBrollGaps] = useState<BrollGapItem[]>([]);
  const [asrBinaryInfo, setAsrBinaryInfo] = useState<{ available: boolean; executable?: string } | null>(null);
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrMessage, setAsrMessage] = useState<string | null>(null);
  const [asrTargetRelPath, setAsrTargetRelPath] = useState('');

  // Audio Bin state
  const [audioSourceTab, setAudioSourceTab] = useState<'project' | 'library'>('project');
  const [targetAudioTrack, setTargetAudioTrack] = useState<AudioTrackKind>('a1');
  const [audioItems, setAudioItems] = useState<AudioBinItem[]>([]);
  const [audioLoading, setAudioLoading] = useState(false);
  const [auditioningId, setAuditioningId] = useState<string | null>(null);
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);

  // A21 Character Voice Clone inline state
  const [voiceCloneOpen, setVoiceCloneOpen] = useState(false);
  const [voiceCloneRefKey, setVoiceCloneRefKey] = useState('');
  const [voiceCloneText, setVoiceCloneText] = useState('');
  const [voiceCloneInstruct, setVoiceCloneInstruct] = useState('');
  const [voiceCloneBusy, setVoiceCloneBusy] = useState(false);
  const [voiceCloneError, setVoiceCloneError] = useState<string | null>(null);

  const compact = widthPx < 245;

  const loadAudioBin = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setAudioLoading(true);
    try {
      if (audioSourceTab === 'project') {
        const res = await bridge.queryProjectAssets({ format: 'audio' });
        setAudioItems(
          res.assets.map((item) => ({
            id: item.id,
            title: item.title || item.fileName,
            relPath: item.relPath,
            sha256: item.sha256,
            source: item.source === 'global_link' ? 'library' : 'project',
            fileSizeBytes: item.fileSizeBytes,
          }))
        );
      } else {
        const res = await bridge.queryGlobalAssets({ category: 'audio' });
        setAudioItems(
          res.assets.map((item) => ({
            id: item.sha256,
            title: item.title || item.fileName,
            relPath: item.relPath,
            sha256: item.sha256,
            source: 'library',
            fileSizeBytes: item.fileSizeBytes,
          }))
        );
      }
    } catch {
      setAudioItems([]);
    } finally {
      setAudioLoading(false);
    }
  }, [audioSourceTab]);

  useEffect(() => {
    if (activeTab === 'audio' || activeTab === 'subtitles') {
      void loadAudioBin();
    }
  }, [activeTab, loadAudioBin]);

  const loadLocalMediaBin = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      const [vRes, iRes] = await Promise.all([
        bridge.queryProjectAssets({ format: 'video' }),
        bridge.queryProjectAssets({ format: 'image' }),
      ]);
      const combined = [...vRes.assets, ...iRes.assets].filter(
        (a) => a.source !== 'global_link' && LOCAL_MEDIA_EXT_REGEX.test(a.relPath)
      );
      const seen = new Set<string>();
      const deduped: LocalMediaBinItem[] = [];
      for (const a of combined) {
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        deduped.push({
          id: a.id,
          title: a.title || a.fileName,
          relPath: a.relPath,
          sha256: a.sha256,
          mimeType: a.mimeType,
          fileSizeBytes: a.fileSizeBytes,
          isVideo: VIDEO_EXT_REGEX.test(a.relPath) || a.mimeType.startsWith('video/'),
        });
      }
      setLocalMediaItems(deduped);
    } catch {
      setLocalMediaItems([]);
    }
  }, []);

  const loadAsrState = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      const [probe, listed] = await Promise.all([
        bridge.probeLocalAsr(),
        bridge.listAsrSegments(),
      ]);
      setAsrBinaryInfo(probe);
      setAsrSegments(listed.segments);
      setBrollGaps(listed.brollGaps);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'media') {
      void loadLocalMediaBin();
    } else if (activeTab === 'subtitles') {
      void loadAsrState();
    }
  }, [activeTab, loadLocalMediaBin, loadAsrState]);

  const handleImportLocalMedia = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const files = await bridge.selectFiles();
    const mediaFiles = files.filter((f) => LOCAL_MEDIA_EXT_REGEX.test(f));
    if (mediaFiles.length === 0) return;
    await bridge.importProjectAssets({
      filePaths: mediaFiles,
      category: 'other',
      tags: ['broll'],
    });
    await loadLocalMediaBin();
  };

  const handleBuildProxies = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || proxyBusy) return;
    setProxyBusy(true);
    setProxyStatusMsg(null);
    try {
      const res = await bridge.buildMediaProxies({});
      setProxyStatusMsg(
        isZh
          ? `720p 代理完成：新建 ${res.built} / 复用 ${res.skipped} / 失败 ${res.failed}`
          : `720p proxies: ${res.built} built, ${res.skipped} reused, ${res.failed} failed`
      );
    } catch (err) {
      setProxyStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProxyBusy(false);
    }
  };

  const handleRunLocalAsr = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || asrBusy) return;
    const targetRel = asrTargetRelPath || audioItems[0]?.relPath;
    if (!targetRel) {
      setAsrMessage(isZh ? '请先在音频箱导入人声/播客音频' : 'Import an audio file first');
      return;
    }
    const matched = audioItems.find((a) => a.relPath === targetRel);
    setAsrBusy(true);
    setAsrMessage(null);
    try {
      const res = await bridge.transcribeAudioAsr({
        relPath: targetRel,
        source: matched?.source ?? 'project',
        language: isZh ? 'zh' : 'en',
      });
      setAsrSegments(res.segments);
      setBrollGaps(res.brollGaps);
      onApplyAsrSegmentsToSubtitles?.(res.segments);
      setAsrMessage(
        isZh
          ? `转写完成 (${res.engine})：${res.segments.length} 段字幕，检出 ${res.brollGaps.length} 处 B-Roll 空窗`
          : `Transcribed (${res.engine}): ${res.segments.length} cues, ${res.brollGaps.length} B-Roll gaps`
      );
    } catch (err) {
      setAsrMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setAsrBusy(false);
    }
  };

  // Cleanup audition audio on unmount or tab change
  useEffect(() => {
    return () => {
      auditionAudioRef.current?.pause();
      auditionAudioRef.current = null;
    };
  }, []);

  const handleToggleAudition = (item: AudioBinItem): void => {
    if (auditioningId === item.id) {
      auditionAudioRef.current?.pause();
      setAuditioningId(null);
      return;
    }
    auditionAudioRef.current?.pause();
    const url = buildAudioMediaUrl(projectId, item.source, item.relPath);
    if (!url) return;
    const audio = new Audio(url);
    audio.onended = () => setAuditioningId(null);
    auditionAudioRef.current = audio;
    setAuditioningId(item.id);
    void audio.play().catch(() => setAuditioningId(null));
  };

  const handleImportLocalAudio = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const files = await bridge.selectFiles();
    const audioFiles = files.filter((f) => AUDIO_EXT_REGEX.test(f));
    if (audioFiles.length === 0) return;
    await bridge.importProjectAssets({
      filePaths: audioFiles,
      category: 'audio_inputs',
      tags: [targetAudioTrack === 'a1' ? 'voiceover' : targetAudioTrack === 'a2' ? 'bgm' : 'sfx'],
    });
    setAudioSourceTab('project');
    await loadAudioBin();
  };

  const handlePlaceAudioOnTrack = async (item: AudioBinItem): Promise<void> => {
    const bridge = window.airDirector;
    // Zero-copy SHA-256 logical link when referencing a Global Audio Library asset
    if (item.source === 'library' && item.sha256 && bridge?.linkGlobalAssetToProject) {
      void bridge.linkGlobalAssetToProject({ sha256: item.sha256 }).catch(() => undefined);
    }
    const url = buildAudioMediaUrl(projectId, item.source, item.relPath);
    const durationMs = await probeAudioDurationMs(url, targetAudioTrack === 'a2' ? 20_000 : 8_000);
    onAddAudioAssetToTimeline(item, targetAudioTrack, durationMs);
  };

  const poolShots = useMemo(() => {
    const q = poolQuery.trim().toLowerCase();
    return shots.filter((s) => {
      if (poolFilter === 'approved' && s.status !== 'approved') return false;
      if (poolFilter === 'pending' && s.status === 'approved') return false;
      if (!q) return true;
      const chCode = chapterCodeById.get(s.chapterId) ?? '';
      return (
        (s.title ?? '').toLowerCase().includes(q) ||
        chCode.toLowerCase().includes(q) ||
        String(s.shotNo).includes(q)
      );
    });
  }, [shots, poolQuery, poolFilter, chapterCodeById]);

  // When a clip is selected on V1, scroll the corresponding shot into view in the Media Pool
  useEffect(() => {
    if (scrollToShotSeq === 0 || !selectedShotId || activeTab !== 'media') return;
    const isVisible = poolShots.some((s) => s.id === selectedShotId);
    if (!isVisible) {
      if (poolFilter !== 'all') setPoolFilter('all');
      if (poolQuery !== '') setPoolQuery('');
      return;
    }
    const raf = requestAnimationFrame(() => {
      const el = shotItemRefs.current.get(selectedShotId);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(raf);
  }, [scrollToShotSeq, selectedShotId, activeTab, poolShots, poolFilter, poolQuery]);

  const tabs: Array<{ id: LeftDockTab; icon: typeof Film; zh: string; en: string }> = [
    { id: 'media', icon: Film, zh: '媒体', en: 'Media' },
    { id: 'audio', icon: Music, zh: '音频', en: 'Audio' },
    { id: 'subtitles', icon: Captions, zh: '字幕', en: 'Subs' },
    { id: 'effects', icon: Wand2, zh: '效果', en: 'FX' },
  ];

  return (
    <aside
      className="flex h-full min-h-0 min-w-0 shrink-0 flex-col border-r select-none"
      style={{
        width: `${widthPx}px`,
        background: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Top Tab Strip */}
      <div
        className="flex h-9 shrink-0 items-center justify-between gap-1 border-b px-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          {tabs.map(({ id, icon: Icon, zh, en }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onTabChange(id)}
                title={isZh ? zh : en}
                className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-1.5 py-1 text-[10px] font-medium transition ${
                  active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                    : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                {!compact && <span className="truncate">{isZh ? zh : en}</span>}
              </button>
            );
          })}
        </div>
        <SidebarCollapseButton onCollapse={onCollapse} isZh={isZh} />
      </div>

      {/* Tab 1: Media Pool (Takes) */}
      {activeTab === 'media' && (
        <>
          <div className="space-y-2 border-b p-2.5 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={poolQuery}
                  onChange={(e) => setPoolQuery(e.target.value)}
                  placeholder={isZh ? '搜索镜号 / 标题...' : 'Search takes...'}
                  className="w-full rounded-md border border-white/10 bg-[#11141b] py-1 pl-6 pr-2 text-[11px] text-slate-200 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={() => setPoolView('list')}
                className={`rounded p-1 ${poolView === 'list' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-500 hover:text-slate-200'}`}
                title={isZh ? '列表视图' : 'List'}
              >
                <List className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setPoolView('grid')}
                className={`rounded p-1 ${poolView === 'grid' ? 'bg-blue-500/20 text-blue-300' : 'text-slate-500 hover:text-slate-200'}`}
                title={isZh ? '网格视图' : 'Grid'}
              >
                <LayoutGrid className="h-3 w-3" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              {(
                [
                  ['all', isZh ? '全部' : 'All'],
                  ['approved', isZh ? '已锁定' : 'Locked'],
                  ['pending', isZh ? '待锁定' : 'Pending'],
                ] as Array<[PoolFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPoolFilter(id)}
                  className={`rounded py-1 font-medium transition ${
                    poolFilter === id
                      ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                      : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {poolShots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {shots.length === 0
                  ? isZh
                    ? '暂无可剪辑的镜头，请先导入分镜并完成拍摄。'
                    : 'No takes available yet.'
                  : isZh
                    ? '无匹配片段'
                    : 'No matches'}
              </div>
            ) : poolView === 'list' ? (
              <div className="space-y-1">
                {poolShots.map((shot) => {
                  const active = selectedShotId === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <div
                      key={shot.id}
                      ref={(el) => {
                        if (el) shotItemRefs.current.set(shot.id, el);
                        else shotItemRefs.current.delete(shot.id);
                      }}
                      className={`group flex w-full items-center justify-between gap-1.5 rounded-md border px-2 py-1.5 transition ${
                        active
                          ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                          : 'border-transparent text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const match = clips.find((c) => c.clip.shotId === shot.id);
                          onSelectShot(shot.id, match?.startSec);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      >
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            shot.status === 'approved' ? 'bg-emerald-400' : 'bg-amber-400'
                          }`}
                        />
                        <span className="mono shrink-0 text-[10px] opacity-70">
                          {chapterCodeById.get(shot.chapterId)
                            ? `${chapterCodeById.get(shot.chapterId)}-`
                            : ''}
                          S{String(shot.shotNo).padStart(2, '0')}
                        </span>
                        <span className="truncate text-[11px] font-medium">
                          {shot.title ?? `Shot ${shot.shotNo}`}
                        </span>
                      </button>

                      <span className="mono shrink-0 text-[10px] text-slate-500 group-hover:hidden">
                        {formatTimecode(dur, fps).slice(3)}
                      </span>
                      <div className="hidden shrink-0 items-center gap-1 group-hover:flex">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onShootShot(shot);
                          }}
                          title={isZh ? '去拍摄该镜头' : 'Shoot this shot'}
                          className="flex items-center justify-center rounded bg-amber-500/20 p-0.5 text-amber-300 hover:bg-amber-500/35"
                        >
                          <Video className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAppendShotToTimeline(shot);
                          }}
                          title={isZh ? '追加到当前选中片段之后' : 'Insert after selected clip'}
                          className="flex items-center justify-center rounded bg-blue-500/20 p-0.5 text-blue-300 hover:bg-blue-500/35"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {poolShots.map((shot) => {
                  const active = selectedShotId === shot.id;
                  const dur = shot.brief?.durationSec ?? 5;
                  return (
                    <div
                      key={shot.id}
                      ref={(el) => {
                        if (el) shotItemRefs.current.set(shot.id, el);
                        else shotItemRefs.current.delete(shot.id);
                      }}
                      className={`group relative flex flex-col overflow-hidden rounded-lg border transition ${
                        active
                          ? 'border-blue-500 bg-blue-500/15'
                          : 'border-white/10 bg-[#11141b] hover:border-white/25'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const match = clips.find((c) => c.clip.shotId === shot.id);
                          onSelectShot(shot.id, match?.startSec);
                        }}
                        className="text-left"
                      >
                        <div className="flex h-11 items-center justify-center bg-black/30 mono text-[10px] text-slate-500">
                          S{String(shot.shotNo).padStart(2, '0')}
                        </div>
                        <div className="p-1.5">
                          <div className="truncate text-[10px] font-medium text-slate-200">
                            {shot.title ?? `Shot ${shot.shotNo}`}
                          </div>
                          <div className="mono mt-0.5 text-[9px] text-slate-500">{dur}s</div>
                        </div>
                      </button>
                      <div className="absolute right-1 top-1 hidden items-center gap-1 group-hover:flex">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onShootShot(shot);
                          }}
                          title={isZh ? '去拍摄该镜头' : 'Shoot this shot'}
                          className="flex h-5 w-5 items-center justify-center rounded bg-amber-600/90 text-white shadow hover:bg-amber-500"
                        >
                          <Video className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAppendShotToTimeline(shot);
                          }}
                          title={isZh ? '追加到当前选中片段之后' : 'Insert after selected clip'}
                          className="flex h-5 w-5 items-center justify-center rounded bg-blue-600/90 text-white shadow hover:bg-blue-500"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Local Imported B-Roll / Screen Recordings / Slides / Packshots */}
            {localMediaItems.length > 0 && (
              <div className="mt-3 border-t border-white/10 pt-2.5">
                <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <span className="flex items-center gap-1">
                    <Layers className="h-3 w-3 text-cyan-400" />
                    {isZh ? `本地 B-Roll / 录屏 / 图片 (${localMediaItems.length})` : `Local Media (${localMediaItems.length})`}
                  </span>
                </div>
                <div className="space-y-1">
                  {localMediaItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-1.5 rounded-md border border-white/8 bg-[#11141b] px-2 py-1.5 text-[10px]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {item.isVideo ? (
                          <Film className="h-3 w-3 shrink-0 text-cyan-400" />
                        ) : (
                          <ImageIcon className="h-3 w-3 shrink-0 text-amber-300" />
                        )}
                        <span className="truncate text-slate-200">{item.title}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.isVideo && onAddLocalMediaToV1 && (
                          <button
                            type="button"
                            onClick={() => onAddLocalMediaToV1(item)}
                            title={isZh ? '追加至 V1 主视频轨' : 'Append to V1'}
                            className="rounded bg-blue-500/20 px-1.5 py-0.5 mono text-[9px] text-blue-300 hover:bg-blue-500/35"
                          >
                            +V1
                          </button>
                        )}
                        {onAddLocalMediaToV2 && (
                          <button
                            type="button"
                            onClick={() => onAddLocalMediaToV2(item)}
                            title={isZh ? '在播放头处叠加至 V2 画中画/录屏轨' : 'Add to V2 Overlay at Playhead'}
                            className="rounded bg-cyan-500/20 px-1.5 py-0.5 mono text-[9px] text-cyan-200 hover:bg-cyan-500/35"
                          >
                            +V2
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div
            className="shrink-0 space-y-1.5 border-t p-2"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => void handleImportLocalMedia()}
                className="flex items-center justify-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/12 py-1.5 text-[10px] font-medium text-cyan-200 transition hover:bg-cyan-500/20"
              >
                <FolderPlus className="h-3 w-3" />
                <span className="truncate">{isZh ? '导入 B-Roll/录屏' : 'Import Media'}</span>
              </button>
              <button
                type="button"
                disabled={proxyBusy}
                onClick={() => void handleBuildProxies()}
                className="flex items-center justify-center gap-1 rounded-md border border-white/10 bg-[#181d28] py-1.5 text-[10px] font-medium text-slate-300 transition hover:bg-[#222836] disabled:opacity-50"
              >
                {proxyBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin text-blue-400" />
                ) : (
                  <Cpu className="h-3 w-3 text-blue-400" />
                )}
                <span className="truncate">{isZh ? '720p 代理' : '720p Proxy'}</span>
              </button>
            </div>
            {proxyStatusMsg && (
              <div className="text-[9px] leading-snug text-slate-400">{proxyStatusMsg}</div>
            )}
          </div>
        </>
      )}

      {/* Tab 2: Interactive Audio Bin (Voiceover / BGM / SFX) */}
      {activeTab === 'audio' && (
        <>
          <div className="space-y-2 border-b p-2.5 shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
            {/* Source Switch: Project Audio vs Global Library */}
            <div className="flex items-center gap-1">
              <div className="grid flex-1 grid-cols-2 gap-1 text-[10px]">
                <button
                  type="button"
                  onClick={() => setAudioSourceTab('project')}
                  className={`rounded py-1 font-medium transition ${
                    audioSourceTab === 'project'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                      : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                  }`}
                >
                  {isZh ? '项目音频' : 'Project'}
                </button>
                <button
                  type="button"
                  onClick={() => setAudioSourceTab('library')}
                  className={`rounded py-1 font-medium transition ${
                    audioSourceTab === 'library'
                      ? 'bg-teal-500/20 text-teal-300 border border-teal-500/35'
                      : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                  }`}
                >
                  {isZh ? '公共音频库' : 'Library'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void loadAudioBin()}
                title={isZh ? '刷新音频列表' : 'Refresh Audio'}
                className="rounded border border-white/10 bg-[#11141b] p-1 text-slate-400 hover:text-slate-200"
              >
                <RefreshCw className={`h-3 w-3 ${audioLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Target Track Selector */}
            <div className="space-y-1">
              <div className="text-[9px] text-slate-500">
                {isZh ? '添加至目标音轨（插入当前播放头）' : 'Target Track (at Playhead)'}
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10px]">
                {(
                  [
                    ['a1', isZh ? 'A1 旁白' : 'A1 VO', 'emerald'],
                    ['a2', isZh ? 'A2 配乐' : 'A2 BGM', 'teal'],
                    ['a3', isZh ? 'A3 音效' : 'A3 SFX', 'sky'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTargetAudioTrack(id)}
                    className={`rounded py-1 font-medium transition ${
                      targetAudioTrack === id
                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                        : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* A21 Character Voice Clone Toggle & Panel */}
            <div className="pt-1 border-t border-white/8">
              <button
                type="button"
                onClick={() => setVoiceCloneOpen((v) => !v)}
                className="flex w-full items-center justify-between rounded-md border border-violet-500/35 bg-violet-500/12 px-2 py-1 text-[10px] font-medium text-violet-200 hover:bg-violet-500/20"
              >
                <span className="inline-flex items-center gap-1">
                  <Sparkles className="h-3 w-3 text-violet-300" />
                  <span>{isZh ? 'A21 角色音色克隆配音 (Qwen3-TTS)' : 'A21 Voice Clone TTS'}</span>
                </span>
                <span>{voiceCloneOpen ? '−' : '+'}</span>
              </button>
              {voiceCloneOpen && (
                <div className="mt-1.5 space-y-1.5 rounded-md border border-white/10 bg-[#0f131b] p-2 text-[10px]">
                  <select
                    value={voiceCloneRefKey}
                    onChange={(e) => setVoiceCloneRefKey(e.target.value)}
                    className="w-full rounded border border-white/10 bg-[#151924] px-1.5 py-1 text-[10px] text-slate-200"
                  >
                    <option value="">
                      {isZh ? '选择参考音色样本（≥3秒人声）...' : 'Select reference voice (≥3s)...'}
                    </option>
                    {audioItems.map((it) => (
                      <option key={`${it.source}:${it.relPath}`} value={`${it.source}:${it.relPath}`}>
                        {it.title}
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={2}
                    value={voiceCloneText}
                    onChange={(e) => setVoiceCloneText(e.target.value)}
                    placeholder={isZh ? '输入要合成的角色对白台词...' : 'Enter dialogue line to synthesize...'}
                    className="w-full rounded border border-white/10 bg-[#151924] px-1.5 py-1 text-[10px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={voiceCloneInstruct}
                    onChange={(e) => setVoiceCloneInstruct(e.target.value)}
                    placeholder={isZh ? '情绪/语气提示（可选，如：低沉冷静）' : 'Tone/emotion cue (optional)'}
                    className="w-full rounded border border-white/10 bg-[#151924] px-1.5 py-1 text-[10px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  />
                  {voiceCloneError && (
                    <div className="text-[9px] text-rose-300">{voiceCloneError}</div>
                  )}
                  <button
                    type="button"
                    disabled={voiceCloneBusy || !voiceCloneRefKey || !voiceCloneText.trim()}
                    onClick={async () => {
                      const bridge = window.airDirector;
                      if (!bridge?.generateVoiceClone) return;
                      const [src, ...rest] = voiceCloneRefKey.split(':');
                      setVoiceCloneBusy(true);
                      setVoiceCloneError(null);
                      try {
                        const res = await bridge.generateVoiceClone({
                          refAudioSource: src === 'library' ? 'library' : 'project',
                          refAudioRelPath: rest.join(':'),
                          targetText: voiceCloneText.trim(),
                          instruct: voiceCloneInstruct.trim() || undefined,
                        });
                        await loadAudioBin();
                        onAddAudioAssetToTimeline(
                          {
                            id: res.assetId,
                            sha256: res.sha256,
                            title: res.title,
                            relPath: res.relPath,
                            source: 'project',
                            fileSizeBytes: 0,
                          },
                          'a1',
                          res.durationMs
                        );
                        setVoiceCloneText('');
                      } catch (err) {
                        setVoiceCloneError(err instanceof Error ? err.message : String(err));
                      } finally {
                        setVoiceCloneBusy(false);
                      }
                    }}
                    className="flex w-full items-center justify-center gap-1 rounded bg-violet-600 py-1 font-medium text-white hover:bg-violet-500 disabled:opacity-45"
                  >
                    {voiceCloneBusy ? (
                      <RefreshCw className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>
                      {voiceCloneBusy
                        ? isZh
                          ? '5090 合成中...'
                          : 'Synthesizing...'
                        : isZh
                          ? '生成克隆配音并排入 A1'
                          : 'Synthesize & Add to A1'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1.5">
            {audioItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[10px] text-slate-500">
                <Volume2 className="mx-auto mb-1.5 h-4 w-4 opacity-60" />
                {audioSourceTab === 'project'
                  ? isZh
                    ? '项目暂无音频素材，点击下方导入配音/BGM/音效文件（MP3 / WAV / M4A）。'
                    : 'No project audio yet. Import MP3 / WAV / M4A below.'
                  : isZh
                    ? '全局公共音频库暂无素材，可在「公共素材库」入库后零拷贝挂接。'
                    : 'No global audio assets yet.'}
              </div>
            ) : (
              audioItems.map((item) => {
                const playingThis = auditioningId === item.id;
                return (
                  <div
                    key={item.id}
                    className="group flex items-center justify-between gap-1.5 rounded-md border border-white/8 bg-[#11141b] px-2 py-1.5 transition hover:border-emerald-500/35"
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleAudition(item)}
                      title={playingThis ? (isZh ? '停止试听' : 'Stop') : isZh ? '试听' : 'Audition'}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                        playingThis
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-300'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:border-emerald-400/50 hover:text-emerald-300'
                      }`}
                    >
                      {playingThis ? (
                        <Square className="h-2.5 w-2.5 fill-current" />
                      ) : (
                        <Play className="h-2.5 w-2.5 translate-x-[0.5px]" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-medium text-slate-200">
                        {item.title}
                      </div>
                      <div className="mono text-[9px] text-slate-500">
                        {formatSize(item.fileSizeBytes)}
                        {item.source === 'library' ? ' · Link' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePlaceAudioOnTrack(item)}
                      title={
                        isZh
                          ? `添加到 ${targetAudioTrack.toUpperCase()} 轨道`
                          : `Add to ${targetAudioTrack.toUpperCase()}`
                      }
                      className="flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/20 px-1.5 py-1 mono text-[9px] font-medium text-emerald-300 transition hover:bg-emerald-500/35"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      <span>{targetAudioTrack.toUpperCase()}</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="shrink-0 border-t p-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => void handleImportLocalAudio()}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/12 py-1.5 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-500/20"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span className="truncate">{isZh ? '导入本地配音 / 配乐' : 'Import Audio Files'}</span>
            </button>
          </div>
        </>
      )}

      {/* Tab 3: Interactive Subtitles Bin (Add / Sync Dialogue / Import & Export SRT) */}
      {activeTab === 'subtitles' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className="space-y-2 border-b p-2.5 shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>
                {isZh
                  ? `S1 字幕条目 (${subtitleCues.length})`
                  : `S1 Subtitles (${subtitleCues.length})`}
              </span>
              <div className="flex items-center gap-1">
                <input
                  ref={srtInputRef}
                  type="file"
                  accept=".srt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void file.text().then(async (txt) => {
                      onImportSrtText(txt);
                      try {
                        const res = await window.airDirector?.importSrtAsr({ srtText: txt });
                        if (res) {
                          setAsrSegments(res.segments);
                          setBrollGaps(res.brollGaps);
                        }
                      } catch {
                        // non-fatal
                      }
                    });
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => srtInputRef.current?.click()}
                  title={isZh ? '导入 SRT 字幕文件' : 'Import SRT'}
                  className="flex items-center gap-0.5 rounded border border-white/10 bg-[#11141b] px-1.5 py-0.5 text-[9px] text-slate-300 hover:border-amber-400/40 hover:text-amber-300"
                >
                  <Upload className="h-2.5 w-2.5" />
                  <span>SRT</span>
                </button>
                <button
                  type="button"
                  disabled={subtitleCues.length === 0}
                  onClick={onExportSrt}
                  title={isZh ? '导出 SRT 字幕文件' : 'Export SRT'}
                  className="flex items-center gap-0.5 rounded border border-white/10 bg-[#11141b] px-1.5 py-0.5 text-[9px] text-slate-300 hover:border-amber-400/40 hover:text-amber-300 disabled:opacity-40"
                >
                  <Download className="h-2.5 w-2.5" />
                  <span>SRT</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={onAddSubtitleAtPlayhead}
                className="flex items-center justify-center gap-1 rounded border border-amber-500/35 bg-amber-500/15 py-1 text-[10px] font-medium text-amber-200 transition hover:bg-amber-500/25"
              >
                <Plus className="h-3 w-3" />
                <span>{isZh ? '新建字幕' : 'Add Cue'}</span>
              </button>
              <button
                type="button"
                onClick={onSyncSubtitlesFromDialogue}
                className="flex items-center justify-center gap-1 rounded border border-white/10 bg-[#1d222e] py-1 text-[10px] font-medium text-slate-300 transition hover:bg-[#242a38]"
              >
                <RefreshCw className="h-3 w-3 text-amber-300" />
                <span>{isZh ? '同步台词' : 'Sync Script'}</span>
              </button>
            </div>

            {/* Podcast / Vlog Local Whisper ASR & B-Roll Gap Analyzer */}
            <div className="space-y-1.5 rounded-md border border-amber-500/20 bg-[#10141c] p-2">
              <div className="flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1 font-medium text-amber-200">
                  <Mic className="h-3 w-3" />
                  {isZh ? '播客/口播 ASR 转写' : 'Local Whisper ASR'}
                </span>
                <span className="mono text-[9px] text-slate-500">
                  {asrBinaryInfo?.available
                    ? asrBinaryInfo.executable
                    : isZh
                      ? '可导入SRT'
                      : 'SRT Ready'}
                </span>
              </div>
              {audioItems.length > 0 && (
                <select
                  value={asrTargetRelPath || audioItems[0]?.relPath || ''}
                  onChange={(e) => setAsrTargetRelPath(e.target.value)}
                  className="w-full rounded border border-white/10 bg-[#0b0e14] px-1.5 py-1 text-[10px] text-slate-200"
                >
                  {audioItems.map((a) => (
                    <option key={a.id} value={a.relPath}>
                      {a.title}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={asrBusy}
                onClick={() => void handleRunLocalAsr()}
                className="flex w-full items-center justify-center gap-1 rounded border border-amber-400/35 bg-amber-500/15 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-45"
              >
                {asrBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mic className="h-3 w-3" />}
                <span>
                  {asrBusy
                    ? isZh
                      ? 'Whisper 转写中...'
                      : 'Transcribing...'
                    : isZh
                      ? '本地语音转字幕 + 检出 B-Roll 空窗'
                      : 'Transcribe & Detect B-Roll Gaps'}
                </span>
              </button>
              {asrMessage && <div className="text-[9px] leading-snug text-amber-200/85">{asrMessage}</div>}
              {brollGaps.length > 0 && (
                <div className="space-y-1 border-t border-white/10 pt-1.5">
                  <div className="flex items-center gap-1 text-[9px] font-semibold text-rose-300">
                    <AlertCircle className="h-2.5 w-2.5" />
                    <span>
                      {isZh
                        ? `检出 ${brollGaps.length} 处 B-Roll 画面空窗 (${asrSegments.length} 段 ASR)`
                        : `${brollGaps.length} B-Roll Gaps Detected`}
                    </span>
                  </div>
                  <div className="max-h-24 space-y-1 overflow-y-auto">
                    {brollGaps.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => onSeekToSec?.(g.startMs / 1000)}
                        className="w-full rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-1 text-left text-[9px] text-rose-100 hover:bg-rose-500/20"
                      >
                        <div className="mono flex items-center justify-between text-[8px] text-rose-300">
                          <span>
                            {formatTimecode(g.startMs / 1000, fps).slice(3)} →{' '}
                            {formatTimecode(g.endMs / 1000, fps).slice(3)}
                          </span>
                          <span>{(g.durationMs / 1000).toFixed(1)}s</span>
                        </div>
                        <div className="truncate text-slate-200">{g.excerpt}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1.5">
            {subtitleCues.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
                {isZh
                  ? '暂无字幕条目。可点击上方「新建字幕」、「同步台词」或导入 SRT 文件。'
                  : 'No subtitle cues yet. Add a cue, sync dialogue, or import SRT.'}
              </div>
            ) : (
              [...subtitleCues]
                .sort((a, b) => a.startMs - b.startMs)
                .map((cue, idx) => {
                  const isActive = selectedSubtitleId === cue.id;
                  return (
                    <div
                      key={cue.id}
                      className={`group flex items-start justify-between gap-1.5 rounded-md border p-2 transition ${
                        isActive
                          ? 'border-amber-400/55 bg-amber-500/15'
                          : 'border-white/8 bg-[#11141b] hover:border-white/20'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectSubtitle(cue.id, cue.startMs / 1000)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center justify-between gap-2 mono text-[9px] text-amber-300/90">
                          <span>#{idx + 1}</span>
                          <span className="text-slate-500">
                            {formatTimecode(cue.startMs / 1000, fps).slice(3)} →{' '}
                            {formatTimecode(cue.endMs / 1000, fps).slice(3)}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-200">
                          {cue.text || (isZh ? '（空字幕）' : '(Empty)')}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSubtitle(cue.id)}
                        title={isZh ? '删除字幕' : 'Delete Cue'}
                        className="hidden shrink-0 rounded p-1 text-slate-500 hover:bg-red-500/15 hover:text-red-400 group-hover:block"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Cut-Seam Transitions (Click or Drag onto any V1 cut seam) */}
      {activeTab === 'effects' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <Sparkles className="h-3 w-3 text-indigo-400" />
            <span>{isZh ? '剪辑点转场（单次生效）' : 'Cut-Point Transitions'}</span>
          </div>

          <div className="rounded-md border border-indigo-500/20 bg-indigo-500/8 p-2 text-[10px] leading-relaxed text-slate-400">
            {isZh
              ? '悬停 V1 两段接缝点击「+」或直接将下方转场拖到接缝处；也可选中接缝后一键切换，无需设置两次。'
              : 'Click + on any V1 cut seam or drag a transition below onto a seam. Drag transition edges to adjust duration.'}
          </div>

          {(() => {
            const targetClip =
              (selectedTransitionClipId
                ? clips.find((c) => c.clip.id === selectedTransitionClipId)
                : undefined) ??
              (activeClip && activeClip.index < clips.length - 1 ? activeClip : clips[0] ?? null);
            const hasSeam = Boolean(targetClip && targetClip.index < clips.length - 1);

            return VIDEO_TRANSITIONS.map((fx) => {
              const applied = hasSeam && targetClip?.clip.transitionOut.type === fx.id;
              return (
                <button
                  key={fx.id}
                  type="button"
                  draggable={fx.id !== 'none'}
                  onDragStart={(e) => {
                    if (fx.id === 'none') return;
                    e.dataTransfer.setData(
                      'application/x-airdirector-transition',
                      JSON.stringify({ type: fx.id, durationMs: fx.durationMs })
                    );
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  disabled={!hasSeam}
                  onClick={() => onApplyTransitionToSeam(fx.id, fx.durationMs)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-left text-[11px] transition disabled:opacity-45 ${
                    applied
                      ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-200'
                      : 'border-white/8 bg-[#11141b] text-slate-200 hover:border-indigo-400/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{isZh ? fx.zh : fx.en}</div>
                    <div className="text-[9px] text-slate-500">
                      {fx.id === 'none'
                        ? isZh
                          ? '清除当前接缝转场'
                          : 'Clear selected seam transition'
                        : isZh
                          ? '居中横跨前后两段接缝'
                          : 'Centered across cut seam'}
                    </div>
                  </div>
                  <span className="mono shrink-0 rounded bg-white/6 px-1.5 py-0.5 text-[9px] text-slate-400">
                    {fx.durationMs > 0 ? `${(fx.durationMs / 1000).toFixed(2)}s` : '—'}
                  </span>
                </button>
              );
            });
          })()}
        </div>
      )}
    </aside>
  );
}
