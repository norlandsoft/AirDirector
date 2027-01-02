import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpFromLine,
  CheckCircle2,
  Cpu,
  Film,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import {
  EXPORT_PROFILES,
  type DeliverBatchAspectExportResult,
  type DeliverExportProgress,
  type DeliverExportResult,
  type DeliverPreflightSummary,
  type DeliverUpscaleTakesResult,
  type ExportProfileId,
  type SmartArchiveExecuteResult,
  type SmartArchiveOptions,
  type SmartArchivePlanResult,
  type TimelineAspectRatio,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { useAppStore } from '../../stores/useAppStore';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

const ORDERED_PROFILES: ExportProfileId[] = [
  '1080p24_high_master',
  '4k60_nature_master',
  '720p24_review_copy',
  '1080p60_high_fps',
  '4k30_standard_master',
  '1080p30_standard_master',
  '720p30_review_copy',
];

export function DeliverView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveProject = useAppStore((s) => s.setActiveProject);
  const refreshActiveProject = useCallback(async () => {
    const fresh = await window.airDirector?.getActiveProject();
    if (fresh) setActiveProject(fresh);
  }, [setActiveProject]);
  const isZh = language === 'zh';

  const defaultProfileId: ExportProfileId =
    activeProject?.defaultExportProfile && activeProject.defaultExportProfile in EXPORT_PROFILES
      ? activeProject.defaultExportProfile
      : activeProject?.preset === 'nature'
        ? '4k60_nature_master'
        : '1080p24_high_master';

  const [selectedProfile, setSelectedProfile] = useState<ExportProfileId>(defaultProfileId);
  const [outputFileName, setOutputFileName] = useState('');
  const [letterbox239, setLetterbox239] = useState(activeProject?.preset === 'film');
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [normalizeLoudness, setNormalizeLoudness] = useState(true);
  const [forceReencodeAll, setForceReencodeAll] = useState(false);
  const [interpolateFps, setInterpolateFps] = useState(
    defaultProfileId === '4k60_nature_master'
  );
  const [showMoreExportSettings, setShowMoreExportSettings] = useState(false);
  const [showMoreArchiveSettings, setShowMoreArchiveSettings] = useState(false);

  // Ad / multi-channel batch aspect export
  const [batchAspects, setBatchAspects] = useState<TimelineAspectRatio[]>(['16:9', '9:16', '1:1']);
  const [lastBatchResult, setLastBatchResult] = useState<DeliverBatchAspectExportResult | null>(null);

  // Nature / Cinema 5090 batch 4K upscale
  const [upscaleEngine, setUpscaleEngine] = useState<'a12_vovr' | 'a11_relayvsr' | 'tela'>('a12_vovr');
  const [upscaling4k, setUpscaling4k] = useState(false);
  const [lastUpscaleResult, setLastUpscaleResult] = useState<DeliverUpscaleTakesResult | null>(null);
  const [upscaleError, setUpscaleError] = useState<string | null>(null);

  // One-click promote exported master to Global Library
  const [promotingRelPath, setPromotingRelPath] = useState<string | null>(null);
  const [promotedRelPaths, setPromotedRelPaths] = useState<Record<string, string>>({});

  const [preflight, setPreflight] = useState<DeliverPreflightSummary | null>(null);
  const [loadingPreflight, setLoadingPreflight] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<DeliverExportProgress | null>(null);
  const [lastExportResult, setLastExportResult] = useState<DeliverExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [archiveOptions, setArchiveOptions] = useState<SmartArchiveOptions>({
    pruneUnapprovedTakes: true,
    cleanProxiesAndCache: true,
    walCheckpoint: true,
    packRefsSnapshot: true,
  });
  const [archivePlan, setArchivePlan] = useState<SmartArchivePlanResult | null>(null);
  const [loadingArchivePlan, setLoadingArchivePlan] = useState(false);
  const [showArchivePreview, setShowArchivePreview] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [lastArchiveResult, setLastArchiveResult] = useState<SmartArchiveExecuteResult | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedProfile(defaultProfileId);
    setLetterbox239(activeProject?.preset === 'film');
    setInterpolateFps(defaultProfileId === '4k60_nature_master');
  }, [activeProject?.projectId, activeProject?.preset, defaultProfileId]);

  const loadPreflight = useCallback(
    async (profileId: ExportProfileId) => {
      if (!activeProject) return;
      setLoadingPreflight(true);
      try {
        const res = await window.airDirector.getDeliverPreflight(profileId);
        setPreflight(res);
      } catch (err) {
        setExportError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingPreflight(false);
      }
    },
    [activeProject]
  );

  const loadArchivePlan = useCallback(
    async (opts: SmartArchiveOptions) => {
      if (!activeProject) return;
      setLoadingArchivePlan(true);
      try {
        const plan = await window.airDirector.planSmartArchive(opts);
        setArchivePlan(plan);
      } catch (err) {
        setArchiveError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingArchivePlan(false);
      }
    },
    [activeProject]
  );

  useEffect(() => {
    void loadPreflight(selectedProfile);
  }, [loadPreflight, selectedProfile]);

  useEffect(() => {
    void loadArchivePlan(archiveOptions);
  }, [loadArchivePlan, archiveOptions]);

  useEffect(() => {
    const off = window.airDirector.onDeliverExportProgress((progress) => {
      setExportProgress(progress);
      if (progress.phase === 'done' || progress.phase === 'error' || progress.phase === 'cancelled') {
        setExporting(false);
      }
    });
    return off;
  }, []);

  const selectedProfileMeta = EXPORT_PROFILES[selectedProfile];

  const handleStartExport = useCallback(async () => {
    if (!activeProject || exporting) return;
    setExporting(true);
    setExportError(null);
    setLastExportResult(null);
    setExportProgress({
      jobId: '',
      phase: 'preparing',
      percent: 1,
      message: isZh ? '正在初始化本地 FFmpeg 渲染管线...' : 'Initializing local FFmpeg pipeline...',
      reusedChapters: 0,
      reencodedChapters: 0,
      totalChapters: preflight?.chapters.length ?? 0,
    });
    try {
      const res = await window.airDirector.startDeliverExport({
        profileId: selectedProfile,
        ...(outputFileName.trim() ? { outputFileName: outputFileName.trim() } : {}),
        letterbox239,
        burnSubtitles,
        normalizeLoudness,
        forceReencodeAll,
        interpolateFps: selectedProfileMeta.fps >= 50 ? interpolateFps : false,
      });
      setLastExportResult(res);
      setLastBatchResult(null);
      await loadPreflight(selectedProfile);
      await loadArchivePlan(archiveOptions);
      await refreshActiveProject();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  }, [
    activeProject,
    archiveOptions,
    burnSubtitles,
    exporting,
    forceReencodeAll,
    interpolateFps,
    isZh,
    letterbox239,
    loadArchivePlan,
    loadPreflight,
    normalizeLoudness,
    outputFileName,
    preflight?.chapters.length,
    refreshActiveProject,
    selectedProfile,
    selectedProfileMeta.fps,
  ]);

  const handleBatchAspectExport = useCallback(async () => {
    if (!activeProject || exporting || batchAspects.length === 0) return;
    setExporting(true);
    setExportError(null);
    setLastExportResult(null);
    setLastBatchResult(null);
    setExportProgress({
      jobId: '',
      phase: 'preparing',
      percent: 1,
      message: isZh
        ? `准备多画幅批量导出 (${batchAspects.join(' / ')})...`
        : `Preparing batch aspect export (${batchAspects.join(' / ')})...`,
      reusedChapters: 0,
      reencodedChapters: 0,
      totalChapters: preflight?.chapters.length ?? 0,
    });
    try {
      const res = await window.airDirector.startBatchAspectExport({
        profileId: selectedProfile,
        aspectRatios: batchAspects,
        ...(outputFileName.trim() ? { baseFileName: outputFileName.trim() } : {}),
        letterbox239,
        burnSubtitles,
        normalizeLoudness,
        forceReencodeAll,
        interpolateFps: selectedProfileMeta.fps >= 50 ? interpolateFps : false,
      });
      setLastBatchResult(res);
      await loadPreflight(selectedProfile);
      await loadArchivePlan(archiveOptions);
      await refreshActiveProject();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  }, [
    activeProject,
    archiveOptions,
    batchAspects,
    burnSubtitles,
    exporting,
    forceReencodeAll,
    interpolateFps,
    isZh,
    letterbox239,
    loadArchivePlan,
    loadPreflight,
    normalizeLoudness,
    outputFileName,
    preflight?.chapters.length,
    refreshActiveProject,
    selectedProfile,
    selectedProfileMeta.fps,
  ]);

  const handleUpscaleTakes4k = useCallback(async () => {
    if (!activeProject || upscaling4k) return;
    setUpscaling4k(true);
    setUpscaleError(null);
    setLastUpscaleResult(null);
    try {
      const res = await window.airDirector.upscaleApprovedTakes4k({
        engine: upscaleEngine,
        skipAlready4k: true,
      });
      setLastUpscaleResult(res);
      await loadPreflight(selectedProfile);
      await refreshActiveProject();
    } catch (err) {
      setUpscaleError(err instanceof Error ? err.message : String(err));
    } finally {
      setUpscaling4k(false);
    }
  }, [activeProject, loadPreflight, refreshActiveProject, selectedProfile, upscaleEngine, upscaling4k]);

  const handlePromoteMaster = useCallback(
    async (relPath: string, fileName?: string) => {
      if (promotingRelPath) return;
      setPromotingRelPath(relPath);
      try {
        const res = await window.airDirector.promoteMasterToLibrary({
          relPath,
          title: fileName?.replace(/\.mp4$/i, ''),
          category: 'broll_archive',
        });
        setPromotedRelPaths((prev) => ({
          ...prev,
          [relPath]: res.deduplicated
            ? isZh
              ? '已在公共素材库中（去重命中）'
              : 'Already in Library (dedup)'
            : isZh
              ? `已入库：${res.libraryRelPath}`
              : `Promoted: ${res.libraryRelPath}`,
        }));
      } catch (err) {
        setExportError(err instanceof Error ? err.message : String(err));
      } finally {
        setPromotingRelPath(null);
      }
    },
    [isZh, promotingRelPath]
  );

  const handleCancelExport = useCallback(async () => {
    if (!exportProgress?.jobId) return;
    await window.airDirector.cancelDeliverExport(exportProgress.jobId);
  }, [exportProgress?.jobId]);

  const handleExecuteArchive = useCallback(async () => {
    if (!activeProject || archiving) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      const res = await window.airDirector.executeSmartArchive(archiveOptions);
      setLastArchiveResult(res);
      setShowArchivePreview(false);
      await loadArchivePlan(archiveOptions);
      await loadPreflight(selectedProfile);
      await refreshActiveProject();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : String(err));
    } finally {
      setArchiving(false);
    }
  }, [
    activeProject,
    archiveOptions,
    archiving,
    loadArchivePlan,
    loadPreflight,
    refreshActiveProject,
    selectedProfile,
  ]);

  const savingsPercent = useMemo(() => {
    if (!archivePlan || archivePlan.workingSizeBytes <= 0) return 0;
    return Math.round((archivePlan.estimatedReclaimedBytes / archivePlan.workingSizeBytes) * 100);
  }, [archivePlan]);

  const archiveSwitchDefs: Array<{
    key: keyof SmartArchiveOptions;
    zh: string;
    en: string;
  }> = [
    {
      key: 'pruneUnapprovedTakes',
      zh: '清理未采用废片文件（保留 SQLite 配方与 Seed）',
      en: 'Prune unapproved takes (keep SQLite recipes & seeds)',
    },
    {
      key: 'cleanProxiesAndCache',
      zh: '清理 720p Proxy 代理与章节分段缓存',
      en: 'Clean 720p proxies & chapter segment cache',
    },
    {
      key: 'walCheckpoint',
      zh: '执行 SQLite WAL Checkpoint (TRUNCATE)',
      en: 'Run SQLite WAL Checkpoint (TRUNCATE)',
    },
    {
      key: 'packRefsSnapshot',
      zh: '固化 archive/refs_snapshot/ 并生成 checksums.sha256',
      en: 'Pack archive/refs_snapshot/ & checksums.sha256',
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeroHeader
        themeKey="deliver"
        icon={<Send className="h-4.5 w-4.5" />}
        title={isZh ? '交付与归档' : 'Deliver & Archive'}
        subtitle={
          selectedProfileMeta
            ? `${selectedProfileMeta.label} · ${selectedProfileMeta.width}×${selectedProfileMeta.height} ${selectedProfileMeta.fps}fps`
            : isZh
              ? '本地母版渲染导出与智能归档'
              : 'Local Master Render & Smart Archive'
        }
        actions={
          <div className="flex items-center gap-2">
            <HeroActionButton
              variant="secondary"
              onClick={() => {
                void loadPreflight(selectedProfile);
                void loadArchivePlan(archiveOptions);
              }}
              disabled={loadingPreflight || exporting}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingPreflight ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新检查' : 'Refresh'}</span>
            </HeroActionButton>
            {exporting ? (
              <HeroActionButton variant="secondary" onClick={() => void handleCancelExport()}>
                <Square className="h-3.5 w-3.5 text-rose-400" />
                <span>{isZh ? '停止导出' : 'Cancel Export'}</span>
              </HeroActionButton>
            ) : (
              <HeroActionButton
                variant="primary"
                onClick={() => void handleStartExport()}
                disabled={!preflight?.ffmpegAvailable || (preflight?.readyClips ?? 0) === 0}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isZh ? '开始增量导出成片' : 'Start Incremental Export'}</span>
              </HeroActionButton>
            )}
          </div>
        }
      />

      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[1fr_380px]">
        {/* Left: Local FFmpeg Engine Status, Export Presets, Finishing Options & Chapter Cache */}
        <section
          className="flex flex-col gap-4 overflow-y-auto border-r p-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Engine & Timeline Readiness Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#131722] px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
                <Cpu className="h-3.5 w-3.5 text-blue-400" />
                {preflight?.ffmpegAvailable
                  ? preflight.videoToolbox
                    ? isZh
                      ? 'FFmpeg · Apple VideoToolbox 硬件加速就绪'
                      : 'FFmpeg · Apple VideoToolbox Ready'
                    : isZh
                      ? 'FFmpeg 软件编码就绪'
                      : 'FFmpeg Software Ready'
                  : isZh
                    ? '未检测到 FFmpeg'
                    : 'FFmpeg Unavailable'}
              </span>
              {preflight && (
                <span className="mono text-[11px] text-slate-400">
                  {isZh
                    ? `可渲染镜头 ${preflight.readyClips}/${preflight.totalClips} · 预计成片 ${formatDurationMs(preflight.estimatedDurationMs)}`
                    : `Ready clips ${preflight.readyClips}/${preflight.totalClips} · Est ${formatDurationMs(preflight.estimatedDurationMs)}`}
                </span>
              )}
            </div>
            {preflight && preflight.missingMediaClips > 0 && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
                <AlertTriangle className="h-3 w-3" />
                {isZh
                  ? `${preflight.missingMediaClips} 个片段暂无拍摄视频（导出时自动跳过）`
                  : `${preflight.missingMediaClips} clips missing media`}
              </span>
            )}
          </div>

          {/* Export Presets Grid */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {isZh ? '导出规格预设' : 'Export Profiles'}
              </h3>
              <span className="text-[11px] text-slate-500">
                {activeProject?.preset === 'nature'
                  ? isZh
                    ? '风光影像推荐：4K 60fps HEVC 母版'
                    : 'Nature preset: 4K60 HEVC Master'
                  : isZh
                    ? '主力电影规格：1080p 24fps 高码率母版'
                    : 'Standard cinema spec: 1080p24 High-Bitrate'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {ORDERED_PROFILES.map((id) => {
                const p = EXPORT_PROFILES[id];
                const isSelected = selectedProfile === id;
                const isDefault = defaultProfileId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSelectedProfile(id)}
                    className={`rounded-lg border p-3 text-left transition ${
                      isSelected
                        ? 'border-blue-500 bg-blue-500/15 ring-1 ring-blue-500/40'
                        : 'border-white/10 bg-[#151820] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Film className={`h-4 w-4 shrink-0 ${isSelected ? 'text-blue-400' : 'text-slate-400'}`} />
                        <span className="truncate text-xs font-semibold text-slate-100">{p.label}</span>
                      </div>
                      {isDefault && (
                        <span className="shrink-0 rounded-full bg-blue-600/25 px-2 py-0.5 text-[10px] font-medium text-blue-300">
                          {isZh ? '推荐' : 'Default'}
                        </span>
                      )}
                    </div>
                    <div className="mono mt-1.5 text-[11px] text-slate-300">
                      {p.width}×{p.height} · {p.fps}fps · {p.videoBitrateMbps} Mbps · AAC {p.audioBitrateKbps}k
                    </div>
                    <div className="mt-1 text-[10px] text-slate-500">{p.note}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Local Mastering Options (Smart Defaults + "更多设置...") */}
          <div className="rounded-lg border border-white/10 bg-[#141821] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {isZh ? '全本地后期母版选项' : 'Local Mastering Options'}
              </h3>
              <button
                type="button"
                onClick={() => setShowMoreExportSettings((v) => !v)}
                className="text-[11px] font-medium text-blue-300 hover:text-blue-200"
              >
                {showMoreExportSettings
                  ? isZh
                    ? '收起设置'
                    : 'Less'
                  : isZh
                    ? '更多设置...'
                    : 'More settings...'}
              </button>
            </div>
            {!showMoreExportSettings ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                <span className="rounded bg-white/5 px-2 py-0.5 text-slate-300">
                  {burnSubtitles
                    ? isZh
                      ? '压制 S1 字幕'
                      : 'Burn S1 Subs'
                    : isZh
                      ? '不压制字幕'
                      : 'No Subs'}
                </span>
                <span className="rounded bg-white/5 px-2 py-0.5 text-slate-300">
                  {normalizeLoudness ? '-14 LUFS 响度' : isZh ? '原始响度' : 'Raw Loudness'}
                </span>
                {letterbox239 && (
                  <span className="rounded bg-white/5 px-2 py-0.5 text-slate-300">
                    2.39:1 遮幅
                  </span>
                )}
                {selectedProfileMeta.fps >= 50 && interpolateFps && (
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                    24→{selectedProfileMeta.fps}fps 光流插帧
                  </span>
                )}
                <span className="rounded bg-white/5 px-2 py-0.5 text-slate-400">
                  {forceReencodeAll
                    ? isZh
                      ? '强制全片重编'
                      : 'Full Re-encode'
                    : isZh
                      ? '章节增量缓存'
                      : 'Chapter Cache'}
                </span>
              </div>
            ) : (
            <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] text-slate-300 md:col-span-2">
                <span>{isZh ? '自定义输出文件名（可选，默认自动按规格与时间戳命名）' : 'Output filename (optional)'}</span>
                <input
                  type="text"
                  value={outputFileName}
                  onChange={(e) => setOutputFileName(e.target.value)}
                  placeholder={`${activeProject?.rootName ?? 'project'}_${selectedProfile}.mp4`}
                  className="mono rounded-md border border-white/10 bg-[#0e1117] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500/60 focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={burnSubtitles}
                  onChange={(e) => setBurnSubtitles(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>{isZh ? '压制 S1 字幕轨（按剪辑台样式）' : 'Burn-in S1 subtitles'}</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={normalizeLoudness}
                  onChange={(e) => setNormalizeLoudness(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>{isZh ? '流媒体响度标准化 (-14 LUFS)' : 'Loudness normalize (-14 LUFS)'}</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={letterbox239}
                  onChange={(e) => setLetterbox239(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>{isZh ? '2.39:1 宽银幕电影遮幅' : '2.39:1 cinema letterbox'}</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceReencodeAll}
                  onChange={(e) => setForceReencodeAll(e.target.checked)}
                  className="accent-blue-500"
                />
                <span>{isZh ? '忽略章节缓存，强制全片重编码' : 'Force re-encode all chapters'}</span>
              </label>

              {selectedProfileMeta.fps >= 50 && (
                <label className="flex items-center gap-2 text-xs text-emerald-300 cursor-pointer md:col-span-2">
                  <input
                    type="checkbox"
                    checked={interpolateFps}
                    onChange={(e) => setInterpolateFps(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>
                    {isZh
                      ? `启用 24→${selectedProfileMeta.fps}fps 光流运动插帧（minterpolate，适合风光丝滑慢镜，耗时较长）`
                      : `Enable 24→${selectedProfileMeta.fps}fps optical-flow interpolation (minterpolate)`}
                  </span>
                </label>
              )}
            </div>
            )}
          </div>

          {/* Dedicated Genre Finishing Strip: Nature 4K Upscale + Ad Multi-Aspect Batch Delivery */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* 5090 Batch 4K Upscale (Nature / Master Finishing) */}
            <div className="rounded-lg border border-emerald-500/20 bg-[#12191e] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>{isZh ? '5090 集群 4K 超分母版升级' : '5090 Cluster 4K Upscale'}</span>
                </div>
                {activeProject?.preset === 'nature' && (
                  <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                    {isZh ? '风光 4K60 推荐' : 'Nature 4K60'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {isZh
                  ? '将时间线中所有已锁定的 1080p 镜头送至 AutoDL 5090 批量超分至 4K 并自动设为锁定版本。'
                  : 'Batch-upscale locked 1080p takes to 4K on your 5090 cluster and promote them as approved takes.'}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <select
                  value={upscaleEngine}
                  onChange={(e) =>
                    setUpscaleEngine(e.target.value as 'a12_vovr' | 'a11_relayvsr' | 'tela')
                  }
                  className="rounded border border-white/10 bg-[#0d1118] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                >
                  <option value="a12_vovr">A12 VOVR 2× (ComfyUI)</option>
                  <option value="a11_relayvsr">A11 RelayVSR 2× (ComfyUI)</option>
                  <option value="tela">Tela Native RelayVSR</option>
                </select>
                <button
                  type="button"
                  disabled={upscaling4k || exporting || (preflight?.readyClips ?? 0) === 0}
                  onClick={() => void handleUpscaleTakes4k()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-45"
                >
                  {upscaling4k ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{upscaling4k ? (isZh ? '超分中...' : 'Upscaling...') : (isZh ? '一键 4K 超分锁定镜头' : 'Upscale Locked Shots')}</span>
                </button>
              </div>
              {upscaleError && (
                <div className="mt-2 text-[10px] text-rose-300">{upscaleError}</div>
              )}
              {lastUpscaleResult && (
                <div className="mono mt-2 text-[10px] text-emerald-300/90">
                  {isZh
                    ? `完成：升级 ${lastUpscaleResult.succeeded} · 已 4K 跳过 ${lastUpscaleResult.skipped} · 失败 ${lastUpscaleResult.failed} (${(lastUpscaleResult.elapsedMs / 1000).toFixed(1)}s)`
                    : `Done: ${lastUpscaleResult.succeeded} upscaled · ${lastUpscaleResult.skipped} skipped · ${lastUpscaleResult.failed} failed`}
                </div>
              )}
            </div>

            {/* Ad / Social Multi-Aspect Batch Delivery */}
            <div className="rounded-lg border border-indigo-500/20 bg-[#141624] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                  <Layers className="h-3.5 w-3.5" />
                  <span>{isZh ? '广告 / 社媒多画幅一键批量导出' : 'Multi-Aspect Batch Delivery'}</span>
                </div>
                {activeProject?.preset === 'ad' && (
                  <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-300">
                    {isZh ? '广告多渠道' : 'Ad Multi-Channel'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {isZh
                  ? '基于剪辑台各镜头的 Pan X/Y 构图重框，一次性输出横屏、竖屏与方屏投放母版。'
                  : 'Render 16:9, 9:16, and 1:1 masters in one click using per-clip Pan X/Y reframing.'}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {(['16:9', '9:16', '1:1'] as const).map((ar) => {
                  const checked = batchAspects.includes(ar);
                  return (
                    <label
                      key={ar}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-[11px] ${
                        checked
                          ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-100'
                          : 'border-white/10 bg-black/20 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setBatchAspects((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, ar]))
                              : prev.filter((x) => x !== ar)
                          )
                        }
                        className="accent-indigo-400"
                      />
                      <span className="mono">{ar}</span>
                    </label>
                  );
                })}
                <button
                  type="button"
                  disabled={
                    exporting ||
                    batchAspects.length === 0 ||
                    !preflight?.ffmpegAvailable ||
                    (preflight?.readyClips ?? 0) === 0
                  }
                  onClick={() => void handleBatchAspectExport()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-1.5 text-[11px] font-medium text-indigo-100 hover:bg-indigo-500/30 disabled:opacity-45"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>{isZh ? `批量导出 (${batchAspects.length})` : `Batch (${batchAspects.length})`}</span>
                </button>
              </div>
              {lastBatchResult && (
                <div className="mono mt-2 space-y-0.5 text-[10px] text-indigo-200/90">
                  {lastBatchResult.items.map((it) => (
                    <div key={it.aspectRatio} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        [{it.aspectRatio}] {it.result.outputRelPath}
                      </span>
                      <button
                        type="button"
                        onClick={() => void window.airDirector.revealDeliverExport(it.result.outputRelPath)}
                        className="shrink-0 text-indigo-300 underline hover:text-white"
                      >
                        {isZh ? '定位' : 'Reveal'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Chapter Segment Cache Status */}
          {preflight && preflight.chapters.length > 0 && (
            <div className="rounded-lg border border-white/10 bg-[#141821] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {isZh ? '章节增量缓存状态（FFmpeg Concat -c copy）' : 'Chapter Incremental Cache'}
                </h3>
                <span className="mono text-[11px] text-slate-400">
                  {preflight.chapters.filter((c) => c.cacheStatus === 'cached').length} / {preflight.chapters.length}{' '}
                  {isZh ? '已缓存' : 'cached'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {preflight.chapters.map((ch) => (
                  <div
                    key={`${ch.chapterId}-${ch.code}`}
                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] ${
                      ch.cacheStatus === 'cached'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    <span className="mono font-semibold">{ch.code}</span>
                    <span className="text-slate-300">{ch.title}</span>
                    <span className="text-[10px] opacity-80">
                      ({ch.clipCount} {isZh ? '镜' : 'clips'} · {ch.cacheStatus === 'cached' ? 'Cached ✓' : 'Re-encode ↻'})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Export Live Progress / Error / Result Banner */}
          {exportProgress && (exporting || exportProgress.phase === 'done') && (
            <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3.5">
              <div className="flex items-center justify-between text-xs text-blue-200">
                <span className="flex items-center gap-2 font-medium">
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  {exportProgress.message}
                </span>
                <span className="mono font-semibold">{exportProgress.percent}%</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full rounded-full bg-blue-500 transition-all duration-300"
                  style={{ width: `${exportProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {exportError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {exportError}
            </div>
          )}

          {lastExportResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <div>
                <div className="font-semibold">
                  {isZh ? '成片导出成功' : 'Export Completed'}:{' '}
                  <span className="mono">{lastExportResult.outputRelPath}</span>
                </div>
                <div className="mono mt-0.5 text-[11px] text-emerald-300/80">
                  {formatBytes(lastExportResult.fileSizeBytes)} · {formatDurationMs(lastExportResult.durationMs)} ·{' '}
                  {isZh
                    ? `复用 ${lastExportResult.reusedChapters}/${lastExportResult.totalChapters} 章 · 耗时 ${(lastExportResult.elapsedMs / 1000).toFixed(1)}s`
                    : `Reused ${lastExportResult.reusedChapters}/${lastExportResult.totalChapters} ch · ${(lastExportResult.elapsedMs / 1000).toFixed(1)}s`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={promotingRelPath === lastExportResult.outputRelPath}
                  onClick={() =>
                    void handlePromoteMaster(
                      lastExportResult.outputRelPath,
                      lastExportResult.outputRelPath.split('/').pop()
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-400/40 bg-blue-500/20 px-2.5 py-1.5 text-xs font-medium text-blue-100 hover:bg-blue-500/30 disabled:opacity-50"
                >
                  {promotingRelPath === lastExportResult.outputRelPath ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArrowUpFromLine className="h-3.5 w-3.5" />
                  )}
                  <span>{isZh ? '沉淀至公共库' : 'Promote to Library'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void window.airDirector.revealDeliverExport(lastExportResult.outputRelPath)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/30"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '在访达中显示' : 'Reveal in Finder'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Existing Exports List (04_out/) */}
          {preflight && preflight.existingExports.length > 0 && (
            <div className="rounded-lg border border-white/10 bg-[#141821] p-3.5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                {isZh ? '已导出成片（04_out/）' : 'Exported Masters (04_out/)'}
              </h3>
              <div className="space-y-1.5">
                {preflight.existingExports.map((item) => (
                  <div
                    key={item.relPath}
                    className="flex items-center justify-between gap-2 rounded-md border border-white/5 bg-[#0f131b] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="mono truncate text-slate-200">{item.fileName}</div>
                      <div className="mono text-[10px] text-slate-500">
                        {formatBytes(item.sizeBytes)} · {new Date(item.mtimeMs).toLocaleString()}
                        {promotedRelPaths[item.relPath] ? ` · ${promotedRelPaths[item.relPath]}` : ''}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={promotingRelPath === item.relPath}
                        onClick={() => void handlePromoteMaster(item.relPath, item.fileName)}
                        className="inline-flex items-center gap-1 rounded border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-[11px] text-blue-200 hover:bg-blue-500/20 disabled:opacity-50"
                      >
                        {promotingRelPath === item.relPath ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ArrowUpFromLine className="h-3 w-3" />
                        )}
                        <span>{isZh ? '入库' : 'Library'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void window.airDirector.revealDeliverExport(item.relPath)}
                        className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>{isZh ? '打开位置' : 'Reveal'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Smart Archive & Slimming */}
        <aside
          className="flex flex-col gap-3.5 overflow-y-auto p-4"
          style={{ background: 'var(--bg-surface)' }}
        >
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              {isZh ? '智能归档与瘦身' : 'Smart Archive & Slimming'}
            </h2>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-400">
            {isZh
              ? '项目杀青后可安全清理废片与临时代理，仅保留锁定母版、SQLite 配方账本与引用快照，确保跨盘零断链迁移。'
              : 'Safely prune unapproved takes and caches while preserving masters, recipes, and snapshots.'}
          </p>

          {/* Storage Savings Live Card */}
          <div className="rounded-lg border border-white/10 bg-[#10141c] p-3">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                {isZh ? '预计瘦身空间对比' : 'Estimated Storage Savings'}
              </span>
              {loadingArchivePlan && <Loader2 className="h-3 w-3 animate-spin" />}
            </div>
            {archivePlan ? (
              <div className="mt-2 space-y-1.5">
                <div className="mono flex items-baseline justify-between text-xs">
                  <span className="text-slate-400">{isZh ? '当前体积' : 'Working'}</span>
                  <span className="font-semibold text-slate-200">{formatBytes(archivePlan.workingSizeBytes)}</span>
                </div>
                <div className="mono flex items-baseline justify-between text-xs">
                  <span className="text-slate-400">{isZh ? '归档后体积' : 'Archived'}</span>
                  <span className="font-semibold text-emerald-300">
                    {formatBytes(archivePlan.estimatedArchivedBytes)}
                  </span>
                </div>
                <div className="mono flex items-baseline justify-between border-t border-white/10 pt-1.5 text-xs">
                  <span className="text-emerald-400">{isZh ? '预计节省' : 'Reclaimed'}</span>
                  <span className="font-semibold text-emerald-300">
                    {formatBytes(archivePlan.estimatedReclaimedBytes)} ({savingsPercent}%)
                  </span>
                </div>
                <div className="text-[10px] text-slate-500">
                  {isZh
                    ? `待清理文件 ${archivePlan.filesToDelete.length} 个 · 待固化公共引用 ${archivePlan.linksToSnapshotCount} 项`
                    : `${archivePlan.filesToDelete.length} files to delete · ${archivePlan.linksToSnapshotCount} links to snapshot`}
                </div>
              </div>
            ) : null}
          </div>

          {/* 4 Archive Switches (Default All Safe ON + "更多设置...") */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">
                {isZh
                  ? `归档策略（已启用 ${Object.values(archiveOptions).filter(Boolean).length}/4 项默认保护）`
                  : `Archive Policy (${Object.values(archiveOptions).filter(Boolean).length}/4 defaults)`}
              </span>
              <button
                type="button"
                onClick={() => setShowMoreArchiveSettings((v) => !v)}
                className="font-medium text-blue-300 hover:text-blue-200"
              >
                {showMoreArchiveSettings
                  ? isZh
                    ? '收起设置'
                    : 'Less'
                  : isZh
                    ? '更多设置...'
                    : 'More settings...'}
              </button>
            </div>
            {showMoreArchiveSettings &&
              archiveSwitchDefs.map((sw) => (
                <label
                  key={sw.key}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/10 bg-[#11141b] px-3 py-2.5 text-[11px] text-slate-300 hover:border-white/20"
                >
                  <input
                    type="checkbox"
                    checked={archiveOptions[sw.key]}
                    onChange={(e) =>
                      setArchiveOptions((prev) => ({
                        ...prev,
                        [sw.key]: e.target.checked,
                      }))
                    }
                    className="accent-blue-500"
                  />
                  <span>{isZh ? sw.zh : sw.en}</span>
                </label>
              ))}
          </div>

          {/* Preview Deletion List Confirmation Drawer */}
          {showArchivePreview && archivePlan && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[11px]">
              <div className="mb-1.5 flex items-center justify-between font-semibold text-amber-200">
                <span className="flex items-center gap-1.5">
                  <Trash2 className="h-3.5 w-3.5" />
                  {isZh
                    ? `清理前确认（${archivePlan.filesToDelete.length} 个文件）`
                    : `Confirm Deletion (${archivePlan.filesToDelete.length} files)`}
                </span>
              </div>
              {archivePlan.filesToDelete.length === 0 ? (
                <div className="text-amber-100/80">
                  {isZh
                    ? '当前无需删除物理废片/缓存，仍将执行所选快照与 WAL Checkpoint。'
                    : 'No files to delete; snapshot and WAL checkpoint will still run.'}
                </div>
              ) : (
                <div className="mono max-h-36 space-y-1 overflow-y-auto rounded bg-black/30 p-2 text-[10px] text-slate-300">
                  {archivePlan.filesToDelete.map((f) => (
                    <div key={f.relPath} className="flex items-center justify-between gap-2">
                      <span className="truncate">{f.relPath}</span>
                      <span className="shrink-0 text-slate-500">{formatBytes(f.sizeBytes)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-2.5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowArchivePreview(false)}
                  className="rounded border border-white/15 px-2.5 py-1 text-slate-300 hover:bg-white/10"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={archiving}
                  onClick={() => void handleExecuteArchive()}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {archiving && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>{isZh ? '确认执行归档' : 'Confirm Archive'}</span>
                </button>
              </div>
            </div>
          )}

          {archiveError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
              {archiveError}
            </div>
          )}

          {lastArchiveResult && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-[11px] text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                <span>{isZh ? '智能归档已完成' : 'Smart Archive Completed'}</span>
              </div>
              <div className="mono mt-1 space-y-0.5 text-[10px] text-emerald-300/85">
                <div>
                  {isZh
                    ? `清理文件：${lastArchiveResult.deletedFilesCount} 个（释放 ${formatBytes(lastArchiveResult.reclaimedBytes)}）`
                    : `Deleted: ${lastArchiveResult.deletedFilesCount} (${formatBytes(lastArchiveResult.reclaimedBytes)})`}
                </div>
                <div>
                  {isZh
                    ? `快照引用：${lastArchiveResult.snapshottedLinksCount} 项 · WAL：${lastArchiveResult.walCheckpointed ? '已 TRUNCATE ✓' : '跳过'}`
                    : `Snapshots: ${lastArchiveResult.snapshottedLinksCount} · WAL: ${lastArchiveResult.walCheckpointed ? 'TRUNCATED ✓' : 'Skipped'}`}
                </div>
                {lastArchiveResult.checksumFileRelPath && (
                  <div>SHA-256: {lastArchiveResult.checksumFileRelPath}</div>
                )}
              </div>
            </div>
          )}

          <div className="mt-auto space-y-2 pt-2">
            <button
              type="button"
              onClick={() => setShowArchivePreview((v) => !v)}
              disabled={archiving || !activeProject}
              className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              {showArchivePreview
                ? isZh
                  ? '收起清理清单'
                  : 'Hide Preview'
                : isZh
                  ? '预览清理清单并执行归档'
                  : 'Preview & Execute Archive'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
