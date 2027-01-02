import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioWaveform,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FileText,
  FolderOpen,
  ImagePlus,
  Info,
  Save,
  Search,
  Sliders,
  Sparkles,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  analyzeShotReferences,
  resolveShotShootMode,
  type ChapterRecord,
  type GenerateShotFrameResult,
  type ProjectAssetRecord,
  type ShootMode,
  type ShotBriefMeta,
  type ShotFrameRecord,
  type ShotFrameSlot,
  type ShotReferenceAsset,
  type ShotReferenceRole,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { PromptAssetEditor } from '../../components/PromptAssetEditor';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
  isShotFrameRelPath,
} from '../../utils/mediaUrl';
import { ShotStagingSidebar, type ShotStagingIntent } from './ShotStagingSidebar';

type PickerTarget = 'reference' | null;
type ShotFramePickerSlot = ShotFrameSlot | null;

function buildAssetMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  return buildResourceAssetMediaUrl(projectId, relPath, source ?? 'local');
}

export function ShotEditorView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setChapters = useAppStore((s) => s.setChapters);
  const setShots = useAppStore((s) => s.setShots);

  const shot = useMemo(
    () => shots.find((s) => s.id === selectedShotId) ?? shots[0] ?? null,
    [shots, selectedShotId]
  );

  const chapterIndex = useMemo(
    () => (shot ? chapters.findIndex((c) => c.id === shot.chapterId) : -1),
    [chapters, shot]
  );
  const chapterShots = useMemo(
    () => (shot ? shots.filter((s) => s.chapterId === shot.chapterId) : []),
    [shots, shot]
  );
  const shotIndexInChapter = useMemo(
    () => (shot ? chapterShots.findIndex((s) => s.id === shot.id) : -1),
    [chapterShots, shot]
  );

  const preset = activeProject?.preset ?? 'film';
  const scenePrefix = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const sceneCode =
    chapterIndex >= 0 ? `${scenePrefix}${String(chapterIndex + 1).padStart(2, '0')}` : '';

  // Editable form state
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [durationSec, setDurationSec] = useState(5);
  const [shootMode, setShootMode] = useState<ShootMode>('ingredients');
  const [sceneRefRelPath, setSceneRefRelPath] = useState<string | null>(null);
  const [startFrameRelPath, setStartFrameRelPath] = useState<string | null>(null);
  const [startFrameSource, setStartFrameSource] = useState<'local' | 'global_link'>('local');
  const [endFrameRelPath, setEndFrameRelPath] = useState<string | null>(null);
  const [endFrameSource, setEndFrameSource] = useState<'local' | 'global_link'>('local');
  const [referenceAssets, setReferenceAssets] = useState<ShotReferenceAsset[]>([]);
  const [allProjectAssets, setAllProjectAssets] = useState<ProjectAssetRecord[]>([]);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Legacy hand-written prompt backup (for shots previously optimized manually)
  const [originalPrompt, setOriginalPrompt] = useState<string | null>(null);

  // Asset picker modal state (strictly for Ingredients mode resource references, NEVER start/end frames)
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const [pickerAssets, setPickerAssets] = useState<ProjectAssetRecord[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  // Isolated shot-frame library for THIS shot (02_frames/<scene>/<shot>/)
  const [shotFrames, setShotFrames] = useState<ShotFrameRecord[]>([]);
  const [shotFramePickerSlot, setShotFramePickerSlot] = useState<ShotFramePickerSlot>(null);

  // Slide-out right sidebar for generating/editing Reference Scene + Start/End Frames
  const [stagingSidebar, setStagingSidebar] = useState<{
    slot: ShotFrameSlot;
    intent: ShotStagingIntent;
    nonce: number;
  } | null>(null);

  const openStagingSidebar = useCallback(
    (slot: ShotFrameSlot, intent: ShotStagingIntent = 'create') => {
      setStagingSidebar((prev) => ({
        slot,
        intent,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    },
    []
  );

  const refreshShotFrames = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge || !shot) {
      setShotFrames([]);
      return;
    }
    try {
      const list = await bridge.listShotFramesByShot(shot.chapterId, shot.id);
      setShotFrames(list);
    } catch {
      setShotFrames([]);
    }
  }, [shot?.chapterId, shot?.id]);

  const handleStagingChapterUpdated = useCallback(
    (updated: ChapterRecord) => {
      const cur = useAppStore.getState().chapters;
      setChapters(cur.map((c) => (c.id === updated.id ? updated : c)));
    },
    [setChapters]
  );

  const handleStagingShotUpdated = useCallback(
    async (result?: GenerateShotFrameResult) => {
      const bridge = window.airDirector;
      if (!bridge || !shot) return;
      const allShots = await bridge.listAllShots();
      setShots(allShots);
      const latest = allShots.find((s) => s.id === shot.id);
      if (latest) {
        const b = latest.brief ?? {};
        setSceneRefRelPath(b.sceneRefRelPath ?? null);
        setStartFrameRelPath(b.startFrameRelPath ?? null);
        setStartFrameSource(b.startFrameSource ?? 'local');
        setEndFrameRelPath(b.endFrameRelPath ?? null);
        setEndFrameSource(b.endFrameSource ?? 'local');
        setShootMode(resolveShotShootMode(b));
      }
      await refreshShotFrames();
      if (result) {
        const label =
          result.slot === 'scene_ref'
            ? isZh
              ? '参考场景图'
              : 'reference scene'
            : result.slot === 'start'
              ? isZh
                ? '首帧'
                : 'start frame'
              : isZh
                ? '尾帧'
                : 'end frame';
        setSaveNotice({
          tone: 'ok',
          text: isZh
            ? `已生成并绑定本镜${label}（独立存入 02_frames/）`
            : `Generated & bound ${label} (stored in 02_frames/)`,
        });
      }
    },
    [isZh, refreshShotFrames, setShots, shot]
  );

  // Preload all project assets for @mention and hover previews
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge || !activeProject?.projectId) return;
    void bridge
      .queryProjectAssets()
      .then((res) => setAllProjectAssets(res.assets))
      .catch(() => setAllProjectAssets([]));
  }, [activeProject?.projectId]);

  // Sync form state whenever selected shot changes
  useEffect(() => {
    if (!shot) return;
    const b = shot.brief ?? {};
    setTitle(shot.title ?? `Shot ${String(shot.shotNo).padStart(3, '0')}`);
    setPrompt(b.prompt ?? '');
    const clampedDuration = Math.min(15, Math.max(3, Math.round(b.durationSec ?? 5)));
    setDurationSec(clampedDuration);
    setShootMode(resolveShotShootMode(b));
    setSceneRefRelPath(b.sceneRefRelPath ?? null);
    setStartFrameRelPath(b.startFrameRelPath ?? null);
    setStartFrameSource(b.startFrameSource ?? 'local');
    setEndFrameRelPath(b.endFrameRelPath ?? null);
    setEndFrameSource(b.endFrameSource ?? 'local');
    setReferenceAssets(b.referenceAssets ?? []);
    setOriginalPrompt(typeof b.originalPrompt === 'string' ? b.originalPrompt : null);
    setDirty(false);
    setSaveNotice(null);
    void refreshShotFrames();
  }, [shot?.id, refreshShotFrames]);

  const openAssetPicker = async (target: PickerTarget): Promise<void> => {
    if (target !== 'reference') return;
    setPickerTarget(target);
    setPickerSearch('');
    const bridge = window.airDirector;
    if (!bridge) return;
    setPickerLoading(true);
    try {
      const res = await bridge.queryProjectAssets();
      setPickerAssets(res.assets);
      setAllProjectAssets(res.assets);
    } catch {
      setPickerAssets([]);
    } finally {
      setPickerLoading(false);
    }
  };

  const filteredPickerAssets = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return pickerAssets;
    return pickerAssets.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.fileName.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [pickerAssets, pickerSearch]);

  const handleSelectPickerAsset = (asset: ProjectAssetRecord): void => {
    if (pickerTarget === 'reference') {
      const defaultRole: ShotReferenceRole =
        asset.category === 'makeup'
          ? 'character'
          : asset.category === 'blank_scenes'
            ? 'scene'
            : asset.category === 'camera_designs'
              ? 'camera'
              : asset.category === 'props_wardrobe'
                ? 'prop'
                : 'style';
      setReferenceAssets((prev) => {
        if (prev.some((item) => item.sha256 === asset.sha256 && item.relPath === asset.relPath)) {
          return prev;
        }
        return [
          ...prev,
          {
            assetId: asset.id,
            source: asset.source,
            sha256: asset.sha256,
            title: asset.title,
            relPath: asset.relPath,
            role: defaultRole,
          },
        ];
      });
      setDirty(true);
    }
    setPickerTarget(null);
  };

  const handleSelectShotFrame = (frame: ShotFrameRecord): void => {
    if (shotFramePickerSlot === 'scene_ref') {
      setSceneRefRelPath(frame.relPath);
      setShootMode('ingredients');
      setDirty(true);
    } else if (shotFramePickerSlot === 'start') {
      setStartFrameRelPath(frame.relPath);
      setStartFrameSource('local');
      setShootMode('frames');
      setDirty(true);
    } else if (shotFramePickerSlot === 'end') {
      setEndFrameRelPath(frame.relPath);
      setEndFrameSource('local');
      setShootMode('frames');
      setDirty(true);
    }
    setShotFramePickerSlot(null);
  };

  const persistShotBrief = useCallback(
    async (overrides?: {
      targetShotId?: string;
      prompt?: string;
      originalPrompt?: string | null;
      successNotice?: string;
      skipGuard?: boolean;
    }): Promise<boolean> => {
      const bridge = window.airDirector;
      const targetShotId = overrides?.targetShotId ?? shot?.id;
      if (!bridge || !shot || !targetShotId || (!overrides?.skipGuard && saving)) return false;

      const cleanDuration = Math.min(15, Math.max(3, Math.round(durationSec)));
      const effectivePrompt = overrides?.prompt !== undefined ? overrides.prompt : prompt;
      const effectiveOriginalPrompt =
        overrides?.originalPrompt !== undefined ? overrides.originalPrompt : originalPrompt;

      const hadSceneRef = Boolean(shot.brief?.sceneRefRelPath);
      const hadStartFrame = Boolean(shot.brief?.startFrameRelPath);
      const hadEndFrame = Boolean(shot.brief?.endFrameRelPath);
      const hadOriginalPrompt = typeof shot.brief?.originalPrompt === 'string';

      const patch: Partial<ShotBriefMeta> & { title?: string } = {
        title: title.trim() || `Shot ${String(shot.shotNo).padStart(3, '0')}`,
        prompt: effectivePrompt.trim(),
        durationSec: cleanDuration,
        shootMode,
        engine: shot.brief?.engine ?? 'comfyui',
        ...(effectiveOriginalPrompt !== null
          ? { originalPrompt: effectiveOriginalPrompt }
          : hadOriginalPrompt
            ? { originalPrompt: null }
            : {}),
        ...(sceneRefRelPath && isShotFrameRelPath(sceneRefRelPath)
          ? { sceneRefRelPath }
          : !sceneRefRelPath && hadSceneRef
            ? { sceneRefRelPath: null }
            : {}),
        ...(startFrameRelPath && isShotFrameRelPath(startFrameRelPath)
          ? { startFrameRelPath, startFrameSource: 'local' as const }
          : !startFrameRelPath && hadStartFrame
            ? { startFrameRelPath: null }
            : {}),
        ...(endFrameRelPath && isShotFrameRelPath(endFrameRelPath)
          ? { endFrameRelPath, endFrameSource: 'local' as const }
          : !endFrameRelPath && hadEndFrame
            ? { endFrameRelPath: null }
            : {}),
        referenceAssets,
      };

      const isCurrentShot = (): boolean => {
        const st = useAppStore.getState();
        const activeId = st.selectedShotId ?? st.shots[0]?.id ?? null;
        return activeId === targetShotId;
      };

      if (isCurrentShot()) {
        setSaving(true);
        setSaveNotice(null);
      }
      try {
        await bridge.updateShotBrief(targetShotId, patch);
        if (isCurrentShot()) {
          setDirty(false);
          setSaveNotice({
            tone: 'ok',
            text:
              overrides?.successNotice ??
              (isZh ? '镜头参数已保存' : 'Shot parameters saved'),
          });
        }
        return true;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const cleanMsg = rawMsg.replace(
          /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
          ''
        );
        if (isCurrentShot()) {
          setSaveNotice({
            tone: 'error',
            text: cleanMsg || rawMsg,
          });
        }
        return false;
      } finally {
        if (isCurrentShot()) {
          setSaving(false);
        }
      }
    },
    [
      durationSec,
      endFrameRelPath,
      endFrameSource,
      isZh,
      originalPrompt,
      prompt,
      referenceAssets,
      saving,
      sceneRefRelPath,
      shootMode,
      shot,
      startFrameRelPath,
      startFrameSource,
      title,
    ]
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    return persistShotBrief();
  }, [persistShotBrief]);

  // Keyboard shortcut Cmd/Ctrl + S
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  if (!shot) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-slate-400">
        <p className="text-xs">{isZh ? '未找到选中的镜头。' : 'No shot selected.'}</p>
        <button
          type="button"
          onClick={() => setActiveRoute('workbench')}
          className="rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
        >
          {isZh ? '返回分镜' : 'Back to Storyboard'}
        </button>
      </div>
    );
  }

  const activeChapter = chapterIndex >= 0 ? chapters[chapterIndex] : null;
  const prevShot = shotIndexInChapter > 0 ? chapterShots[shotIndexInChapter - 1] : null;
  const nextShot =
    shotIndexInChapter >= 0 && shotIndexInChapter < chapterShots.length - 1
      ? chapterShots[shotIndexInChapter + 1]
      : null;

  const handleRestoreOriginalPrompt = (): void => {
    if (originalPrompt === null) return;
    setPrompt(originalPrompt);
    setOriginalPrompt(null);
    setSaveNotice({
      tone: 'ok',
      text: isZh
        ? '已恢复原始手输提示词，点击「保存」即可生效。'
        : 'Restored original prompt. Click Save to persist.',
    });
    setDirty(true);
  };

  const referenceDiagnostics = analyzeShotReferences({
    shootMode,
    referenceAssets,
    projectAssets: allProjectAssets,
    chapterContinuityNote: activeChapter?.continuityNote,
    shotLightingNote: shot?.brief?.lighting,
  });

  const sceneRefPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    sceneRefRelPath
  );
  const startPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    startFrameRelPath
  );
  const endPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    endFrameRelPath
  );
  const shotSceneRefFrames = useMemo(
    () => shotFrames.filter((f) => f.slot === 'scene_ref'),
    [shotFrames]
  );
  const shotStartFrames = useMemo(
    () => shotFrames.filter((f) => f.slot === 'start'),
    [shotFrames]
  );
  const shotEndFrames = useMemo(
    () => shotFrames.filter((f) => f.slot === 'end'),
    [shotFrames]
  );

  const handleGoToShoot = async (): Promise<void> => {
    if (dirty) {
      await handleSave();
    }
    setSelectedChapterId(shot.chapterId);
    setSelectedShotId(shot.id);
    setActiveRoute('shoot');
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Action Bar */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-3 py-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveRoute('workbench')}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回分镜' : 'Storyboard'}</span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!prevShot}
              onClick={() => prevShot && setSelectedShotId(prevShot.id)}
              title={isZh ? '上一镜' : 'Previous Shot'}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 text-slate-300 transition hover:bg-white/5 disabled:opacity-30"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!nextShot}
              onClick={() => nextShot && setSelectedShotId(nextShot.id)}
              title={isZh ? '下一镜' : 'Next Shot'}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 text-slate-300 transition hover:bg-white/5 disabled:opacity-30"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="mono shrink-0 rounded-md bg-blue-500/15 px-2 py-1 text-[11px] font-semibold text-blue-300">
            {sceneCode ? `${sceneCode} · ` : ''}Shot{' '}
            {String(shotIndexInChapter >= 0 ? shotIndexInChapter + 1 : shot.shotNo).padStart(3, '0')}
          </span>

          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
            placeholder={isZh ? '镜头标题...' : 'Shot title...'}
            className="min-w-0 max-w-md flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-slate-100 transition hover:border-white/10 focus:border-blue-500/60 focus:bg-[#11141b] focus:outline-none"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {saveNotice && (
            <span
              title={saveNotice.text}
              className={`max-w-xs truncate text-[11px] ${
                saveNotice.tone === 'ok' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {saveNotice.text}
            </span>
          )}
          {dirty && !saveNotice && (
            <span className="text-[11px] text-amber-400">
              {isZh ? '有未保存更改' : 'Unsaved changes'}
            </span>
          )}
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-[#242a38] disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5 text-blue-400" />
            <span>{saving ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存' : 'Save'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleGoToShoot()}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500"
          >
            <Clapperboard className="h-3.5 w-3.5" />
            <span>{isZh ? '送到拍摄 →' : 'Shoot →'}</span>
          </button>
        </div>
      </header>

      {/* Main Editor Body + Slide-Out Right Staging Sidebar */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: Visual Inputs (Reference Scene / Start-End Frames + Reference Assets) & Script/Prompt */}
        <div className="min-w-0 flex-1 overflow-y-auto p-3 space-y-3">
          {/* Card 1: Unified Generation Input (Reference Scene + Assets OR Start/End Frames) + Prompt Editor Below */}
          <PromptAssetEditor
            mode={shootMode}
            onChangeMode={(nextMode) => {
              setShootMode(nextMode);
              setDirty(true);
            }}
            value={prompt}
            onChange={(next) => {
              setPrompt(next);
              setDirty(true);
            }}
            referenceAssets={referenceAssets}
            onChangeReferenceAssets={(next) => {
              setReferenceAssets(next);
              setDirty(true);
            }}
            projectAssets={allProjectAssets}
            projectId={activeProject?.projectId ?? null}
            onOpenAssetPicker={() => void openAssetPicker('reference')}
            isZh={isZh}
            ingredientsHeaderContent={
              <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    <Sparkles className="h-3.5 w-3.5 text-blue-400" />
                    <span className="font-medium text-slate-200">
                      {isZh ? '镜头参考场景图（布景）' : 'Shot Reference Scene (Staging)'}
                    </span>
                    <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {isZh ? '独立存于 02_frames/' : 'Isolated in 02_frames/'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        openStagingSidebar('scene_ref', sceneRefRelPath ? 'edit' : 'create')
                      }
                      className="flex items-center gap-1 rounded-md bg-blue-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-blue-500"
                    >
                      <Wand2 className="h-3 w-3" />
                      <span>
                        {sceneRefRelPath
                          ? isZh
                            ? '改图 / 重绘'
                            : 'Edit / Redraw'
                          : isZh
                            ? '生成参考图'
                            : 'Generate Reference'}
                      </span>
                    </button>
                    {shotSceneRefFrames.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShotFramePickerSlot('scene_ref')}
                        className="rounded-md border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
                      >
                        {isZh
                          ? `切换 (${shotSceneRefFrames.length})`
                          : `Switch (${shotSceneRefFrames.length})`}
                      </button>
                    )}
                    {sceneRefRelPath && (
                      <button
                        type="button"
                        onClick={() => {
                          setSceneRefRelPath(null);
                          setDirty(true);
                        }}
                        className="rounded-md px-1.5 py-1 text-[11px] text-rose-400 transition hover:bg-rose-500/10"
                      >
                        {isZh ? '清除' : 'Clear'}
                      </button>
                    )}
                  </div>
                </div>
                {sceneRefPreviewUrl ? (
                  <div className="mt-2.5 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      onClick={() => openStagingSidebar('scene_ref', 'edit')}
                      className="group relative aspect-video w-full max-w-[240px] shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#0d1017] text-left"
                    >
                      <img
                        src={sceneRefPreviewUrl}
                        alt="Shot Reference Scene"
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      />
                    </button>
                    <div className="min-w-0 flex-1 space-y-1 text-[11px] text-slate-400">
                      <div className="mono truncate text-slate-200">
                        {sceneRefRelPath?.split('/').pop()}
                      </div>
                      <p className="leading-relaxed">
                        {isZh
                          ? '本镜专属参考场景图，拍摄参考图模式（V78）时将自动作为主场景参考图注入，与下方角色/道具/空白场地资产相互独立。'
                          : 'Dedicated shot reference scene injected automatically into Reference-mode (V78) video generation, isolated from resource assets below.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-slate-400">
                    {isZh
                      ? '尚未为本镜生成参考场景图。点击右上角「生成参考图」在右侧边栏结合故事素描/白模与角色定妆照直接绘制。'
                      : 'No shot reference scene yet. Click "Generate Reference" to open the staging sidebar and draw from story sketch/clay & character refs.'}
                  </p>
                )}
              </div>
            }
            promptHeaderActions={
              originalPrompt !== null ? (
                <button
                  type="button"
                  onClick={handleRestoreOriginalPrompt}
                  title={
                    isZh
                      ? `恢复原始手输提示词：${originalPrompt.replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '[$1]').slice(0, 120)}`
                      : `Restore original hand-written prompt: ${originalPrompt.slice(0, 120)}`
                  }
                  className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-amber-500/40 hover:bg-[#242a38] hover:text-amber-200"
                >
                  <Undo2 className="h-3 w-3" />
                  <span>{isZh ? '恢复原始提示词' : 'Restore Original'}</span>
                </button>
              ) : undefined
            }
            framesContent={
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Start Frame */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-300">
                      {isZh ? '首帧参考图 (Start Frame)' : 'Start Frame'}
                    </span>
                    {startFrameRelPath && (
                      <button
                        type="button"
                        onClick={() => {
                          setStartFrameRelPath(null);
                          setDirty(true);
                        }}
                        className="text-rose-400 hover:underline"
                      >
                        {isZh ? '清除' : 'Clear'}
                      </button>
                    )}
                  </div>
                  {startPreviewUrl ? (
                    <div className="group relative aspect-video overflow-hidden rounded-lg border border-white/10 bg-[#0d1017]">
                      <img
                        src={startPreviewUrl}
                        alt="Start Frame"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                        <span className="mono truncate text-[10px] text-slate-200">
                          {startFrameRelPath?.split('/').pop()}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openStagingSidebar('start', 'edit')}
                            className="rounded bg-blue-500/80 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur hover:bg-blue-500"
                          >
                            {isZh ? '改图' : 'Edit'}
                          </button>
                          {shotStartFrames.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShotFramePickerSlot('start')}
                              className="rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                            >
                              {isZh ? `切换 (${shotStartFrames.length})` : `Switch (${shotStartFrames.length})`}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-black/15 p-3 text-slate-400">
                      <ImagePlus className="h-5 w-5 text-slate-500" />
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openStagingSidebar('start', 'create')}
                          className="flex items-center gap-1 rounded-lg bg-blue-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-blue-500"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>{isZh ? '生成首帧' : 'Generate Start Frame'}</span>
                        </button>
                        {shotStartFrames.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShotFramePickerSlot('start')}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
                          >
                            {isZh ? `本镜首帧库 (${shotStartFrames.length})` : `Shot Frames (${shotStartFrames.length})`}
                          </button>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {isZh ? '首尾帧独立存储于 02_frames/，与资产库空白场地分离' : 'Stored strictly in 02_frames/ (isolated from asset library)'}
                      </span>
                    </div>
                  )}
                </div>

                {/* End Frame */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-300">
                      {isZh ? '尾帧参考图 (End Frame)' : 'End Frame'}
                    </span>
                    {endFrameRelPath && (
                      <button
                        type="button"
                        onClick={() => {
                          setEndFrameRelPath(null);
                          setDirty(true);
                        }}
                        className="text-rose-400 hover:underline"
                      >
                        {isZh ? '清除' : 'Clear'}
                      </button>
                    )}
                  </div>
                  {endPreviewUrl ? (
                    <div className="group relative aspect-video overflow-hidden rounded-lg border border-white/10 bg-[#0d1017]">
                      <img
                        src={endPreviewUrl}
                        alt="End Frame"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                        <span className="mono truncate text-[10px] text-slate-200">
                          {endFrameRelPath?.split('/').pop()}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openStagingSidebar('end', 'edit')}
                            className="rounded bg-blue-500/80 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur hover:bg-blue-500"
                          >
                            {isZh ? '改图' : 'Edit'}
                          </button>
                          {shotEndFrames.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShotFramePickerSlot('end')}
                              className="rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                            >
                              {isZh ? `切换 (${shotEndFrames.length})` : `Switch (${shotEndFrames.length})`}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-black/15 p-3 text-slate-400">
                      <ImagePlus className="h-5 w-5 text-slate-500" />
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            openStagingSidebar(
                              'end',
                              startFrameRelPath && isShotFrameRelPath(startFrameRelPath)
                                ? 'derive_end'
                                : 'create'
                            )
                          }
                          className="flex items-center gap-1 rounded-lg bg-blue-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-blue-500"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>
                            {startFrameRelPath && isShotFrameRelPath(startFrameRelPath)
                              ? isZh
                                ? '由首帧改出尾帧'
                                : 'Derive End Frame'
                              : isZh
                                ? '生成尾帧'
                                : 'Generate End Frame'}
                          </span>
                        </button>
                        {shotEndFrames.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShotFramePickerSlot('end')}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
                          >
                            {isZh ? `本镜尾帧库 (${shotEndFrames.length})` : `Shot Frames (${shotEndFrames.length})`}
                          </button>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500">
                        {isZh ? '可选 · 仅限本镜首尾帧目录（不可选用资源图片）' : 'Optional · Strictly isolated to this shot’s 02_frames/ folder'}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            }
          />
        </div>

        {/* Right: Slide-out Shot Staging Sidebar OR Generation Parameters Inspector */}
        {stagingSidebar ? (
          <ShotStagingSidebar
            projectId={activeProject?.projectId ?? null}
            chapter={activeChapter}
            displayCode={sceneCode}
            shot={shot}
            prevShot={prevShot}
            initialSlot={stagingSidebar.slot}
            initialIntent={stagingSidebar.intent}
            triggerNonce={stagingSidebar.nonce}
            isZh={isZh}
            onClose={() => setStagingSidebar(null)}
            onChapterUpdated={handleStagingChapterUpdated}
            onShotUpdated={handleStagingShotUpdated}
          />
        ) : (
          <aside
            className="hidden w-[340px] shrink-0 overflow-y-auto border-l p-3 space-y-3.5 lg:block"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
          {/* Generation Controls (ComfyUI: V78 for Ingredients / V80 for Frames) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold tracking-wider text-slate-400">
              <div className="flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-blue-400" />
                <span>{isZh ? '生成控制参数' : 'GENERATION CONTROLS'}</span>
              </div>
              <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">
                {shootMode === 'ingredients'
                  ? isZh
                    ? '参考图模式'
                    : 'Reference'
                  : isZh
                    ? '首尾帧模式'
                    : 'Frames'}
              </span>
            </div>

            <div className="space-y-4 rounded-lg border p-3.5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">{isZh ? '镜头时长' : 'Duration'}</span>
                  <span className="mono font-medium text-blue-300">{durationSec}s</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={15}
                  step={1}
                  value={durationSec}
                  onChange={(e) => {
                    setDurationSec(Number(e.target.value));
                    setDirty(true);
                  }}
                  className="w-full accent-blue-500"
                />
                <div className="flex justify-between text-[10px] text-slate-500 mono">
                  <span>3s</span>
                  <span>15s</span>
                </div>
              </div>
            </div>
          </div>

          {/* Reference Image Pre-flight Diagnostics */}
          {referenceDiagnostics.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                <Info className="h-3.5 w-3.5 text-sky-400" />
                <span>{isZh ? '参考图质量提示' : 'REFERENCE PRE-FLIGHT'}</span>
              </div>
              <div className="space-y-2">
                {referenceDiagnostics.map((item) => (
                  <div
                    key={item.code}
                    className={`rounded-lg border p-3 text-[11px] leading-relaxed ${
                      item.severity === 'warn'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : 'border-sky-500/25 bg-sky-500/8 text-slate-200'
                    }`}
                  >
                    <div className="mb-1 flex items-center gap-1.5 font-medium">
                      {item.severity === 'warn' ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      ) : (
                        <Info className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                      )}
                      <span>{isZh ? item.titleZh : item.titleEn}</span>
                    </div>
                    <p className="text-[10px] opacity-85">
                      {isZh ? item.detailZh : item.detailEn}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
        )}
      </div>

      {/* Project Asset Picker Modal (Strictly for Reference/Ingredients Mode) */}
      <ModalDialog
        open={Boolean(pickerTarget)}
        onClose={() => setPickerTarget(null)}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="flex max-h-[82vh] max-w-3xl flex-col"
        title={
          isZh
            ? '选择参考素材（图片 / 视频 / 音频）'
            : 'Select Reference Asset (Image / Video / Audio)'
        }
        subtitle={
          isZh
            ? '从当前项目资产库（含全局逻辑引用）直接挑选，零文件复制。'
            : 'Pick directly from Project Assets (including linked global assets).'
        }
      >

            <div className="flex items-center gap-2 border-b border-white/8 px-3.5 py-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  autoFocus
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={isZh ? '搜索图片名称、文件名或标签...' : 'Search image title or tag...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setPickerTarget(null);
                  setActiveRoute('project-assets');
                }}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-400" />
                <span>{isZh ? '去资产库导入' : 'Go to Assets'}</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5">
              {pickerLoading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {isZh ? '加载项目图片资产...' : 'Loading project images...'}
                </div>
              ) : filteredPickerAssets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/10 py-12 text-center">
                  <ImagePlus className="h-6 w-6 text-slate-500" />
                  <div className="text-xs text-slate-300">
                    {isZh ? '项目资产库中暂无可选图片' : 'No images in Project Assets yet'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {isZh
                      ? '请先前往「资产库」导入定妆照、空白场景或从全局素材库引用图片。'
                      : 'Import or link images in Project Assets first.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {filteredPickerAssets.map((asset) => {
                    const url = buildAssetMediaUrl(
                      asset.relPath,
                      asset.source,
                      activeProject?.projectId ?? null
                    );
                    const isAlreadySelected =
                      pickerTarget === 'reference' &&
                      referenceAssets.some((r) => r.sha256 === asset.sha256);
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => handleSelectPickerAsset(asset)}
                        className={`group flex flex-col overflow-hidden rounded-lg border text-left transition ${
                          isAlreadySelected
                            ? 'border-blue-500 ring-1 ring-blue-500/60'
                            : 'border-white/10 hover:border-blue-500/50'
                        }`}
                        style={{ background: 'var(--bg-card)' }}
                      >
                        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-black/30">
                          {url &&
                          (asset.mimeType.startsWith('image/') ||
                            asset.mimeType.startsWith('video/')) ? (
                            <img
                              src={url}
                              alt={asset.title}
                              loading="lazy"
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                            />
                          ) : asset.mimeType.startsWith('audio/') ? (
                            <AudioWaveform className="h-7 w-7 text-emerald-400" />
                          ) : (
                            <FileText className="h-7 w-7 text-slate-400" />
                          )}
                          {isAlreadySelected && (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="p-2">
                          <div className="truncate text-[11px] font-medium text-slate-100">
                            {asset.title}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-slate-500">
                            {asset.fileName}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
      </ModalDialog>
      {/* Isolated Shot Frame Picker Modal (Strictly THIS shot's 02_frames/ records) */}
      <ModalDialog
        open={Boolean(shotFramePickerSlot)}
        onClose={() => setShotFramePickerSlot(null)}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="flex max-h-[78vh] max-w-3xl flex-col"
        title={
          shotFramePickerSlot === 'scene_ref'
            ? isZh
              ? '选择本镜参考场景图（独立布景库）'
              : 'Select Shot Reference Scene (Isolated)'
            : shotFramePickerSlot === 'start'
              ? isZh
                ? '选择本镜首帧（独立布景库）'
                : 'Select Shot Start Frame (Isolated)'
              : isZh
                ? '选择本镜尾帧（独立布景库）'
                : 'Select Shot End Frame (Isolated)'
        }
        subtitle={
          isZh
            ? '仅显示当前场景与当前镜头下已生成的参考场景/首尾帧（02_frames/），与资源图片库完全隔离。'
            : 'Shows only reference scenes & start/end frames staged for this exact scene & shot (02_frames/).'
        }
      >
        <div className="flex-1 overflow-y-auto p-5">
          {(() => {
            const items =
              shotFramePickerSlot === 'scene_ref'
                ? shotSceneRefFrames
                : shotFramePickerSlot === 'end'
                  ? shotEndFrames
                  : shotStartFrames;
            if (items.length === 0) {
              return (
                <div className="rounded-lg border border-dashed border-white/10 py-10 text-center text-xs text-slate-400">
                  {isZh ? '本镜尚无已生成的布景图，请点击生成在右侧边栏绘制。' : 'No staged frames for this shot yet.'}
                </div>
              );
            }
            return (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {items.map((frame) => {
                  const url = buildShotFrameMediaUrl(
                    activeProject?.projectId ?? null,
                    frame.relPath,
                    frame.sha256
                  );
                  const active =
                    (shotFramePickerSlot === 'scene_ref' && sceneRefRelPath === frame.relPath) ||
                    (shotFramePickerSlot === 'start' && startFrameRelPath === frame.relPath) ||
                    (shotFramePickerSlot === 'end' && endFrameRelPath === frame.relPath);
                  return (
                    <button
                      key={frame.id}
                      type="button"
                      onClick={() => handleSelectShotFrame(frame)}
                      className={`group overflow-hidden rounded-lg border text-left transition ${
                        active
                          ? 'border-emerald-500 ring-1 ring-emerald-500/60'
                          : 'border-white/10 hover:border-blue-500/50'
                      }`}
                      style={{ background: 'var(--bg-card)' }}
                    >
                      <div className="relative aspect-video w-full bg-black/40">
                        {url && (
                          <img
                            src={url}
                            alt={`Seed ${frame.seed}`}
                            className="h-full w-full object-cover"
                          />
                        )}
                        {active && (
                          <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                      </div>
                      <div className="mono flex items-center justify-between px-2 py-1.5 text-[10px] text-slate-400">
                        <span>Seed {frame.seed}</span>
                        {frame.width && frame.height && (
                          <span>
                            {frame.width}×{frame.height}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </ModalDialog>
    </div>
  );
}
