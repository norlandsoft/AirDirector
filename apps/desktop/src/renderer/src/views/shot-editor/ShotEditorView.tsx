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
  Loader2,
  Save,
  Search,
  Sliders,
  Sparkles,
  Square,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  resolveShotShootMode,
  type GenerateShotFrameResult,
  type ProjectAssetRecord,
  type ShootMode,
  type ShotBriefMeta,
  type ShotFrameRecord,
  type ShotReferenceAsset,
  type ShotReferenceRole,
} from '@airdirector/shared';
import { FloatingToast } from '../../components/FloatingToast';
import { ModalDialog } from '../../components/ModalDialog';
import { PromptAssetEditor } from '../../components/PromptAssetEditor';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildResourceAssetMediaUrl,
  buildShotFrameMediaUrl,
  isShotFrameRelPath,
} from '../../utils/mediaUrl';
import {
  FrameStudioModal,
  type FrameStudioIntent,
  type FrameStudioTarget,
} from './FrameStudioModal';
import {
  analyzeShotReferences,
  buildH3OptimizationInstruction,
  cleanH3OptimizerOutput,
  collectOptimizationReferenceFiles,
  hydrateH3PromptChips,
  validateH3PromptStructure,
} from './h3PromptOptimizer';

type PickerTarget = 'reference' | null;
type ShotFramePickerSlot = 'start' | 'end' | null;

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
  const setStoryboardRightTab = useAppStore((s) => s.setStoryboardRightTab);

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
  const [startFrameRelPath, setStartFrameRelPath] = useState<string | null>(null);
  const [startFrameSource, setStartFrameSource] = useState<'local' | 'global_link'>('local');
  const [endFrameRelPath, setEndFrameRelPath] = useState<string | null>(null);
  const [endFrameSource, setEndFrameSource] = useState<'local' | 'global_link'>('local');
  const [referenceAssets, setReferenceAssets] = useState<ShotReferenceAsset[]>([]);
  const [allProjectAssets, setAllProjectAssets] = useState<ProjectAssetRecord[]>([]);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // AI H3 prompt optimization state
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeRunId, setOptimizeRunId] = useState<string | null>(null);
  const [originalPrompt, setOriginalPrompt] = useState<string | null>(null);
  const [extraDirection, setExtraDirection] = useState('');
  const [optimizeFeedback, setOptimizeFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Asset picker modal state (strictly for Ingredients mode resource references, NEVER start/end frames)
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const [pickerAssets, setPickerAssets] = useState<ProjectAssetRecord[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  // Isolated shot-frame library for THIS shot (02_frames/<scene>/<shot>/)
  const [shotFrames, setShotFrames] = useState<ShotFrameRecord[]>([]);
  const [shotFramePickerSlot, setShotFramePickerSlot] = useState<ShotFramePickerSlot>(null);

  // Tela H3-Image Start/End Frame staging modal
  const [frameStudio, setFrameStudio] = useState<{
    open: boolean;
    target: FrameStudioTarget;
    intent: FrameStudioIntent;
  }>({ open: false, target: 'start', intent: 'create' });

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

  const handleApplyGeneratedFrame = async (
    result: GenerateShotFrameResult,
    target: FrameStudioTarget
  ): Promise<void> => {
    if (target === 'start') {
      setStartFrameRelPath(result.relPath);
      setStartFrameSource('local');
    } else {
      setEndFrameRelPath(result.relPath);
      setEndFrameSource('local');
    }
    setShootMode('frames');
    const bridge = window.airDirector;
    if (bridge && shot) {
      await bridge.updateShotBrief(shot.id, {
        shootMode: 'frames',
        ...(target === 'start'
          ? { startFrameRelPath: result.relPath, startFrameSource: 'local' }
          : { endFrameRelPath: result.relPath, endFrameSource: 'local' }),
      });
      await refreshShotFrames();
    }
    setSaveNotice({
      tone: 'ok',
      text:
        target === 'start'
          ? isZh
            ? '已绑定本镜新布景首帧（独立存入 02_frames/）'
            : 'Start frame bound (stored in 02_frames/)'
          : isZh
            ? '已绑定本镜新布景尾帧（独立存入 02_frames/）'
            : 'End frame bound (stored in 02_frames/)',
    });
  };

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
    setStartFrameRelPath(b.startFrameRelPath ?? null);
    setStartFrameSource(b.startFrameSource ?? 'local');
    setEndFrameRelPath(b.endFrameRelPath ?? null);
    setEndFrameSource(b.endFrameSource ?? 'local');
    setReferenceAssets(b.referenceAssets ?? []);
    setOriginalPrompt(typeof b.originalPrompt === 'string' ? b.originalPrompt : null);
    setExtraDirection('');
    setDirty(false);
    setSaveNotice(null);
    setOptimizeFeedback(null);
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
    if (shotFramePickerSlot === 'start') {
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

  const handleGoToStoryboardStaging = (): void => {
    if (!shot) return;
    setSelectedChapterId(shot.chapterId);
    setSelectedShotId(shot.id);
    setStoryboardRightTab('staging');
    setActiveRoute('workbench');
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

  const loadScriptExcerptForChapter = useCallback(async (): Promise<string> => {
    const bridge = window.airDirector;
    if (!bridge) return '';
    try {
      const idx = await bridge.getScriptIndex();
      if (idx && idx.units.length > 0) {
        const chTitle = (activeChapter?.title ?? '').trim().toLowerCase();
        const chCode = (activeChapter?.code ?? '').trim().toLowerCase();
        const matched =
          idx.units.find(
            (u) =>
              (chCode && u.code.toLowerCase() === chCode) ||
              (chTitle && u.title.toLowerCase().includes(chTitle))
          ) ??
          (chapterIndex >= 0 ? idx.units[Math.min(chapterIndex, idx.units.length - 1)] : idx.units[0]);

        const parts: string[] = [];
        if (idx.bible?.logline?.trim()) parts.push(`Logline: ${idx.bible.logline.trim()}`);
        if (idx.bible?.styleNotes?.trim()) parts.push(`Style Notes: ${idx.bible.styleNotes.trim()}`);
        if (idx.bible?.charactersNote?.trim()) {
          parts.push(`Characters:\n${idx.bible.charactersNote.trim().slice(0, 600)}`);
        } else if (idx.bible?.document?.trim()) {
          parts.push(`Global Brief:\n${idx.bible.document.trim().slice(0, 600)}`);
        }
        if (matched) {
          const unitContent = await bridge.readScriptUnit(matched.id).catch(() => null);
          const body =
            unitContent?.scriptText?.trim() ||
            unitContent?.expandedText?.trim() ||
            unitContent?.sourceText?.trim() ||
            '';
          if (body) {
            parts.push(`[${matched.code} ${matched.title}]\n${body.slice(0, 2000)}`);
          }
        }
        return parts.join('\n\n');
      }
      const legacy = await bridge.getProjectScript();
      if (legacy) {
        const parts: string[] = [];
        if (legacy.logline?.trim()) parts.push(`Logline: ${legacy.logline.trim()}`);
        if (legacy.styleNotes?.trim()) parts.push(`Style Notes: ${legacy.styleNotes.trim()}`);
        const body = legacy.scriptMarkdown?.trim() || legacy.storyOutline?.trim() || '';
        if (body) parts.push(body.slice(0, 2200));
        return parts.join('\n\n');
      }
    } catch {
      // Non-fatal: continue optimization with shot/chapter context
    }
    return '';
  }, [activeChapter?.code, activeChapter?.title, chapterIndex]);

  const handleOptimizePrompt = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !shot) return;

    if (optimizing && optimizeRunId) {
      await bridge.cancelAgentCliRun(optimizeRunId);
      setOptimizing(false);
      setOptimizeRunId(null);
      setOptimizeFeedback({
        tone: 'warn',
        text: isZh ? '已取消提示词优化。' : 'Prompt optimization cancelled.',
      });
      return;
    }

    const runId = `h3-opt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setOptimizing(true);
    setOptimizeRunId(runId);
    setOptimizeFeedback(null);

    try {
      const scriptExcerpt = await loadScriptExcerptForChapter();
      const referenceFiles = collectOptimizationReferenceFiles({
        shootMode,
        referenceAssets,
        startFrameRelPath,
        startFrameSource,
        endFrameRelPath,
        endFrameSource,
      });
      const { promptSettings, defaultAgentId } = useAppStore.getState();
      const instruction = buildH3OptimizationInstruction({
        project: activeProject,
        chapter: activeChapter,
        shot,
        prevShot,
        nextShot,
        scriptExcerpt,
        title,
        draftPrompt: prompt,
        durationSec,
        shootMode,
        referenceAssets,
        projectAssets: allProjectAssets,
        startFrameRelPath,
        startFrameSource,
        endFrameRelPath,
        endFrameSource,
        extraDirection: extraDirection.trim() || undefined,
        isZh,
        promptSettings,
        agentId: defaultAgentId,
      });

      const res = await bridge.runAgentCliTask({
        runId,
        agentId: defaultAgentId,
        prompt: instruction,
        timeoutSec: 120,
        ...(referenceFiles.length > 0 ? { referenceFiles } : {}),
      });

      if (res.cancelled) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? '智能体优化失败，请检查「设置 → Agent」中的默认智能体配置。'
              : 'Agent optimization failed. Check default Agent settings.')
        );
      }

      const cleaned = cleanH3OptimizerOutput(res.stdout);
      if (!cleaned) {
        throw new Error(isZh ? '智能体未返回有效提示词内容。' : 'Agent returned empty output.');
      }

      const validation = validateH3PromptStructure(cleaned, shootMode, {
        boundImageCount: referenceFiles.length,
      });
      const hydrated = hydrateH3PromptChips(cleaned, shootMode, referenceAssets, isZh);

      // Preserve the very first hand-written prompt across repeated AI optimizations & saves
      const nextOriginalPrompt = originalPrompt !== null ? originalPrompt : prompt;
      const targetShotId = shot.id;
      const st = useAppStore.getState();
      const stillOnShot = (st.selectedShotId ?? st.shots[0]?.id ?? null) === targetShotId;
      if (stillOnShot) {
        setOriginalPrompt(nextOriginalPrompt);
        setPrompt(hydrated);
        setDirty(true);
      }

      // Auto-save the optimized prompt immediately so changes are persisted without extra clicks
      const autoSaved = await persistShotBrief({
        targetShotId,
        prompt: hydrated,
        originalPrompt: nextOriginalPrompt,
        successNotice: isZh ? '优化后的提示词已自动保存' : 'Optimized prompt auto-saved',
        skipGuard: true,
      });

      if (!stillOnShot) return;

      if (validation.ok && validation.hasTimeline) {
        setOptimizeFeedback({
          tone: autoSaved ? 'ok' : 'warn',
          text: autoSaved
            ? isZh
              ? `已结合 ${referenceFiles.length} 张参考图视觉内容按影视级规范优化（含 ${durationSec}s 逐秒时间轴与防穿帮约束），并已自动保存。`
              : `Optimized with ${referenceFiles.length} visual reference(s) and ${durationSec}s timeline, and auto-saved.`
            : isZh
              ? `已结合 ${referenceFiles.length} 张参考图优化完成，但自动保存失败，请点击「保存」重试。`
              : `Optimized with ${referenceFiles.length} visual reference(s), but auto-save failed. Please click Save.`,
        });
      } else {
        const notes: string[] = [];
        if (validation.missingSections.length > 0) {
          notes.push(
            isZh
              ? `缺少段：${validation.missingSections.join(', ')}`
              : `Missing: ${validation.missingSections.join(', ')}`
          );
        }
        if (validation.outOfRangePictureTags.length > 0) {
          notes.push(
            isZh
              ? `存在未绑定的图片引用：${validation.outOfRangePictureTags.map((n) => `图片${n}`).join('、')}`
              : `Unbound picture refs: ${validation.outOfRangePictureTags.map((n) => `Picture ${n}`).join(', ')}`
          );
        }
        if (!validation.hasTimeline) {
          notes.push(isZh ? '未检测到逐秒时间轴标记' : 'No per-second timeline detected');
        }
        setOptimizeFeedback({
          tone: 'warn',
          text: autoSaved
            ? isZh
              ? `已生成优化提示词并自动保存（${notes.join('；')}），可补充要求后重新优化或手动微调。`
              : `Optimized & auto-saved with notes (${notes.join('; ')}).`
            : isZh
              ? `已生成优化提示词但自动保存失败（${notes.join('；')}），请检查后点击「保存」。`
              : `Optimized with notes (${notes.join('; ')}), but auto-save failed.`,
        });
      }
    } catch (err) {
      setOptimizeFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setOptimizing(false);
      setOptimizeRunId(null);
    }
  };

  const handleRestoreOriginalPrompt = (): void => {
    if (originalPrompt === null) return;
    setPrompt(originalPrompt);
    setOriginalPrompt(null);
    setOptimizeFeedback({
      tone: 'ok',
      text: isZh ? '已恢复原始手输提示词，点击「保存」即可生效。' : 'Restored original prompt. Click Save to persist.',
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

  const startPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    startFrameRelPath
  );
  const endPreviewUrl = buildShotFrameMediaUrl(
    activeProject?.projectId ?? null,
    endFrameRelPath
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
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5"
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

      {/* Main Two-Column Editor Body */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[1fr_340px]">
        {/* Left: Visual Inputs (Start/End Frames + Reference Images) & Script/Prompt */}
        <div className="overflow-y-auto p-5 space-y-5">
          {/* Card 1: Unified Generation Input (Frames OR Reference Assets) + Prompt Editor Below */}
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
            promptHeaderActions={
              <>
                {originalPrompt !== null && !optimizing && (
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
                )}
                <button
                  type="button"
                  onClick={() => void handleOptimizePrompt()}
                  title={
                    optimizing
                      ? isZh
                        ? '点击取消 AI 优化'
                        : 'Click to cancel AI optimization'
                      : isZh
                        ? '结合剧情、相邻镜头与参考素材，按 MiniMax-H3 影视级规范生成逐秒时间轴提示词'
                        : 'Optimize prompt into MiniMax-H3 cinematic timeline format using full story context'
                  }
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                    optimizing
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      : 'border-indigo-500/45 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25'
                  }`}
                >
                  {optimizing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{isZh ? 'AI 优化中…' : 'Optimizing…'}</span>
                      <Square className="h-2.5 w-2.5 fill-current text-rose-500" />
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>{isZh ? 'AI 优化提示词' : 'AI Optimize Prompt'}</span>
                    </>
                  )}
                </button>
              </>
            }
            promptFooterBanner={
              <FloatingToast
                message={
                  optimizeFeedback
                    ? {
                        tone: optimizeFeedback.tone === 'error' ? 'err' : optimizeFeedback.tone,
                        text: optimizeFeedback.text,
                      }
                    : null
                }
                onDismiss={() => setOptimizeFeedback(null)}
              />
            }
            framesContent={
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Start Frame */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-300">
                      {isZh ? '首帧参考图 (Start Frame)' : 'Start Frame'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setFrameStudio({ open: true, target: 'start', intent: 'create' })
                        }
                        className="flex items-center gap-1 text-blue-400 hover:text-blue-300"
                      >
                        <Wand2 className="h-3 w-3" />
                        <span>{isZh ? 'H3-Image 绘制' : 'Draw'}</span>
                      </button>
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
                  </div>
                  {startPreviewUrl ? (
                    <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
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
                            onClick={() =>
                              setFrameStudio({ open: true, target: 'start', intent: 'edit' })
                            }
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
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-black/15 p-3 text-slate-400">
                      <ImagePlus className="h-5 w-5 text-slate-500" />
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setFrameStudio({ open: true, target: 'start', intent: 'create' })
                          }
                          className="flex items-center gap-1 rounded-lg bg-blue-600/90 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-blue-500"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>{isZh ? '首帧布景生成' : 'Stage Start Frame'}</span>
                        </button>
                        {shotStartFrames.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setShotFramePickerSlot('start')}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
                          >
                            {isZh ? `本镜首帧库 (${shotStartFrames.length})` : `Shot Frames (${shotStartFrames.length})`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={handleGoToStoryboardStaging}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-white/10"
                          >
                            {isZh ? '前往分镜布景' : 'Open Staging Tab'}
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
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setFrameStudio({
                            open: true,
                            target: 'end',
                            intent: startFrameRelPath ? 'derive_end' : 'create',
                          })
                        }
                        className="flex items-center gap-1 text-blue-400 hover:text-blue-300"
                      >
                        <Wand2 className="h-3 w-3" />
                        <span>
                          {startFrameRelPath
                            ? isZh
                              ? '基于首帧改图'
                              : 'Derive from Start'
                            : isZh
                              ? 'H3-Image 绘制'
                              : 'Draw'}
                        </span>
                      </button>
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
                  </div>
                  {endPreviewUrl ? (
                    <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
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
                            onClick={() =>
                              setFrameStudio({ open: true, target: 'end', intent: 'edit' })
                            }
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
                    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-black/15 p-3 text-slate-400">
                      <ImagePlus className="h-5 w-5 text-slate-500" />
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setFrameStudio({
                              open: true,
                              target: 'end',
                              intent: startFrameRelPath && isShotFrameRelPath(startFrameRelPath) ? 'derive_end' : 'create',
                            })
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
                                ? '尾帧布景生成'
                                : 'Stage End Frame'}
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

        {/* Right: Generation Parameters Inspector (Duration + Seed) */}
        <aside
          className="overflow-y-auto border-t p-4 space-y-5 lg:border-l lg:border-t-0"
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

            <div className="space-y-4 rounded-xl border p-3.5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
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

          {/* AI Prompt Optimization Refinement Note */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              <span>{isZh ? 'AI 优化定向微调（可选）' : 'AI OPTIMIZE DIRECTION'}</span>
            </div>
            <div
              className="space-y-2 rounded-xl border p-3"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            >
              <textarea
                rows={3}
                value={extraDirection}
                onChange={(e) => setExtraDirection(e.target.value)}
                placeholder={
                  isZh
                    ? '例如：更靠左侧蓝抱枕坐下、保持客厅原有暖光、双手空持不拿物件、前 3 秒完成落座…'
                    : 'e.g., Sit clearly on screen-left near the blue pillow, preserve warm room light, empty hands, finish sitting by 3s...'
                }
                className="w-full resize-none rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-2 text-[11px] leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-indigo-500/60 focus:outline-none"
              />
              <p className="text-[10px] leading-relaxed text-slate-500">
                {isZh
                  ? '点击「AI 优化提示词」时会自动附带已绑定的参考图文件供智能体看图对齐光影、站位与防穿帮约束。'
                  : 'Attached reference images are automatically inspected during AI prompt optimization to align lighting, blocking, and hand-artifact guardrails.'}
              </p>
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
                    className={`rounded-xl border p-3 text-[11px] leading-relaxed ${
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

            <div className="flex items-center gap-2 border-b border-white/8 px-5 py-2.5">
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

            <div className="flex-1 overflow-y-auto p-5">
              {pickerLoading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {isZh ? '加载项目图片资产...' : 'Loading project images...'}
                </div>
              ) : filteredPickerAssets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 py-12 text-center">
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
                        className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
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
          shotFramePickerSlot === 'start'
            ? isZh
              ? '选择本镜首帧（独立布景库）'
              : 'Select Shot Start Frame (Isolated)'
            : isZh
              ? '选择本镜尾帧（独立布景库）'
              : 'Select Shot End Frame (Isolated)'
        }
        subtitle={
          isZh
            ? '仅显示当前场景与当前镜头下已生成的首尾帧（02_frames/），与资源图片库完全隔离。'
            : 'Shows only start/end frames staged for this exact scene & shot (02_frames/).'
        }
      >
        <div className="flex-1 overflow-y-auto p-5">
          {(() => {
            const items = shotFramePickerSlot === 'end' ? shotEndFrames : shotStartFrames;
            if (items.length === 0) {
              return (
                <div className="rounded-xl border border-dashed border-white/10 py-10 text-center text-xs text-slate-400">
                  {isZh ? '本镜尚无已生成的首尾帧，请先进行布景生成。' : 'No staged frames for this shot yet.'}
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
                    (shotFramePickerSlot === 'start' && startFrameRelPath === frame.relPath) ||
                    (shotFramePickerSlot === 'end' && endFrameRelPath === frame.relPath);
                  return (
                    <button
                      key={frame.id}
                      type="button"
                      onClick={() => handleSelectShotFrame(frame)}
                      className={`group overflow-hidden rounded-xl border text-left transition ${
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

      <FrameStudioModal
        open={frameStudio.open}
        target={frameStudio.target}
        intent={frameStudio.intent}
        isZh={isZh}
        projectId={activeProject?.projectId ?? null}
        chapterId={shot.chapterId}
        shotId={shot.id}
        shotLabel={`${sceneCode ? `${sceneCode}-` : ''}S${String(shot.shotNo).padStart(2, '0')}`}
        shotTitle={title}
        shotPrompt={prompt}
        startFrameRelPath={startFrameRelPath}
        endFrameRelPath={endFrameRelPath}
        shotReferences={referenceAssets}
        projectAssets={allProjectAssets}
        onClose={() => setFrameStudio((prev) => ({ ...prev, open: false }))}
        onApplyFrame={handleApplyGeneratedFrame}
      />
    </div>
  );
}
