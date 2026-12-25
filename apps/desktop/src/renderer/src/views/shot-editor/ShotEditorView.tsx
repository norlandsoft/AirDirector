import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  AudioWaveform,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FileText,
  FolderOpen,
  ImagePlus,
  Loader2,
  Save,
  Search,
  Sliders,
  Sparkles,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import {
  resolveShotShootMode,
  type ProjectAssetRecord,
  type ShootMode,
  type ShotBriefMeta,
  type ShotReferenceAsset,
  type ShotReferenceRole,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { PromptAssetEditor } from '../../components/PromptAssetEditor';
import { useAppStore } from '../../stores/useAppStore';
import {
  buildH3OptimizationInstruction,
  cleanH3OptimizerOutput,
  hydrateH3PromptChips,
  validateH3PromptStructure,
} from './h3PromptOptimizer';

type PickerTarget = 'start' | 'end' | 'reference' | null;

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildAssetMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  if (!relPath) return null;
  if (source === 'global_link') {
    return `airmedia://library/${encodeRelPath(relPath)}`;
  }
  if (!projectId) return null;
  return `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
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
  const [promptBeforeOptimize, setPromptBeforeOptimize] = useState<string | null>(null);
  const [extraDirection, setExtraDirection] = useState('');
  const [optimizeFeedback, setOptimizeFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Asset picker modal state
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const [pickerAssets, setPickerAssets] = useState<ProjectAssetRecord[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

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
    setDirty(false);
    setSaveNotice(null);
    setPromptBeforeOptimize(null);
    setOptimizeFeedback(null);
  }, [shot?.id]);

  const openAssetPicker = async (target: PickerTarget): Promise<void> => {
    setPickerTarget(target);
    setPickerSearch('');
    const bridge = window.airDirector;
    if (!bridge) return;
    setPickerLoading(true);
    try {
      const res = await bridge.queryProjectAssets(
        target === 'start' || target === 'end' ? { format: 'image' } : undefined
      );
      setPickerAssets(res.assets);
      if (target === 'reference') {
        setAllProjectAssets(res.assets);
      }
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
    if (pickerTarget === 'start') {
      setStartFrameRelPath(asset.relPath);
      setStartFrameSource(asset.source);
      setShootMode('frames');
      setDirty(true);
    } else if (pickerTarget === 'end') {
      setEndFrameRelPath(asset.relPath);
      setEndFrameSource(asset.source);
      setShootMode('frames');
      setDirty(true);
    } else if (pickerTarget === 'reference') {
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

  const handleSave = useCallback(async (): Promise<boolean> => {
    const bridge = window.airDirector;
    if (!bridge || !shot || saving) return false;

    const cleanDuration = Math.min(15, Math.max(3, Math.round(durationSec)));

    const hadStartFrame = Boolean(shot.brief?.startFrameRelPath);
    const hadEndFrame = Boolean(shot.brief?.endFrameRelPath);

    const patch: Partial<ShotBriefMeta> & { title?: string } = {
      title: title.trim() || `Shot ${String(shot.shotNo).padStart(3, '0')}`,
      prompt: prompt.trim(),
      durationSec: cleanDuration,
      shootMode,
      engine: shot.brief?.engine ?? 'comfyui',
      ...(startFrameRelPath
        ? { startFrameRelPath, startFrameSource }
        : hadStartFrame
          ? { startFrameRelPath: null }
          : {}),
      ...(endFrameRelPath
        ? { endFrameRelPath, endFrameSource }
        : hadEndFrame
          ? { endFrameRelPath: null }
          : {}),
      referenceAssets,
    };

    setSaving(true);
    setSaveNotice(null);
    try {
      await bridge.updateShotBrief(shot.id, patch);
      setDirty(false);
      setSaveNotice({
        tone: 'ok',
        text: isZh ? '镜头参数已保存' : 'Shot parameters saved',
      });
      return true;
    } catch (err) {
      setSaveNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    durationSec,
    endFrameRelPath,
    endFrameSource,
    isZh,
    prompt,
    referenceAssets,
    saving,
    shootMode,
    shot,
    startFrameRelPath,
    startFrameSource,
    title,
  ]);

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
        endFrameRelPath,
        extraDirection,
        isZh,
      });

      const res = await bridge.runAgentCliTask({
        runId,
        prompt: instruction,
        timeoutSec: 120,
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

      const validation = validateH3PromptStructure(cleaned, shootMode);
      const hydrated = hydrateH3PromptChips(cleaned, shootMode, referenceAssets, isZh);

      setPromptBeforeOptimize(prompt);
      setPrompt(hydrated);
      setDirty(true);

      if (validation.ok && validation.hasTimeline) {
        setOptimizeFeedback({
          tone: 'ok',
          text: isZh
            ? `已按 MiniMax-H3 影视级规范优化（含 ${durationSec}s 逐秒时间轴、运镜、光影与声景设计），请检查后点击「保存」。`
            : `Optimized to MiniMax-H3 cinematic format with ${durationSec}s timeline. Review and click Save.`,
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
        if (!validation.hasTimeline) {
          notes.push(isZh ? '未检测到逐秒时间轴标记' : 'No per-second timeline detected');
        }
        setOptimizeFeedback({
          tone: 'warn',
          text: isZh
            ? `已生成优化提示词（${notes.join('；')}），可补充要求后重新优化或手动微调。`
            : `Optimized with notes (${notes.join('; ')}).`,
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

  const handleUndoOptimize = (): void => {
    if (promptBeforeOptimize === null) return;
    setPrompt(promptBeforeOptimize);
    setPromptBeforeOptimize(null);
    setOptimizeFeedback(null);
    setDirty(true);
  };

  const startPreviewUrl = buildAssetMediaUrl(
    startFrameRelPath,
    startFrameSource,
    activeProject?.projectId ?? null
  );
  const endPreviewUrl = buildAssetMediaUrl(
    endFrameRelPath,
    endFrameSource,
    activeProject?.projectId ?? null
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
                {promptBeforeOptimize !== null && !optimizing && (
                  <button
                    type="button"
                    onClick={handleUndoOptimize}
                    title={isZh ? '恢复优化前的原始提示词' : 'Restore prompt before optimization'}
                    className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100"
                  >
                    <Undo2 className="h-3 w-3" />
                    <span>{isZh ? '撤销优化' : 'Undo'}</span>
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
                      <span>{isZh ? 'AI 优化中…（点击取消）' : 'Optimizing… (Cancel)'}</span>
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
              optimizeFeedback ? (
                <div
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                    optimizeFeedback.tone === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : optimizeFeedback.tone === 'warn'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  {optimizeFeedback.tone === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 break-words">{optimizeFeedback.text}</span>
                  <button
                    type="button"
                    onClick={() => setOptimizeFeedback(null)}
                    className="shrink-0 rounded p-0.5 opacity-75 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : null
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
                    <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
                      <img
                        src={startPreviewUrl}
                        alt="Start Frame"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                        <span className="mono truncate text-[10px] text-slate-200">
                          {startFrameRelPath?.split('/').pop()}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openAssetPicker('start')}
                          className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                        >
                          {isZh ? '更换' : 'Replace'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void openAssetPicker('start')}
                      className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/15 text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-300"
                    >
                      <ImagePlus className="h-5 w-5" />
                      <span className="text-xs font-medium">
                        {isZh ? '从项目资产库选择首帧' : 'Select Start Frame'}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {isZh ? '定妆照 / 空白场景 / 关键帧' : 'Makeup / Blank Scene / Keyframe'}
                      </span>
                    </button>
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
                    <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
                      <img
                        src={endPreviewUrl}
                        alt="End Frame"
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                        <span className="mono truncate text-[10px] text-slate-200">
                          {endFrameRelPath?.split('/').pop()}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openAssetPicker('end')}
                          className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                        >
                          {isZh ? '更换' : 'Replace'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void openAssetPicker('end')}
                      className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/15 text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-300"
                    >
                      <ImagePlus className="h-5 w-5" />
                      <span className="text-xs font-medium">
                        {isZh ? '从项目资产库选择尾帧' : 'Select End Frame'}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {isZh ? '可选 · 用于首尾帧过渡控制' : 'Optional · End-state guidance'}
                      </span>
                    </button>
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

          {/* Director AI Optimization Guidance */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              <span>{isZh ? '智能体优化指引' : 'AI DIRECTOR NOTES'}</span>
            </div>
            <div
              className="space-y-2.5 rounded-xl border p-3.5"
              style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
            >
              <p className="text-[11px] leading-relaxed text-slate-400">
                {isZh
                  ? 'AI 优化会自动读取当前剧本剧情、场次连戏设定、前后镜头与绑定素材，生成符合 MiniMax-H3 规范的逐秒时间轴、运镜、打光、表演与声景提示词。'
                  : 'AI optimization reads script context, chapter continuity, neighboring shots, and bound references to generate a MiniMax-H3 timeline prompt.'}
              </p>
              <textarea
                rows={3}
                value={extraDirection}
                onChange={(e) => setExtraDirection(e.target.value)}
                placeholder={
                  isZh
                    ? '可选补充导演意图，例如：28mm 广角缓慢推进、强化冷暖光对比、台词第 2 秒开口、最后 1 秒定格…'
                    : 'Optional extra direction: e.g. 28mm slow push-in, hard rim light, dialogue starts at 2s...'
                }
                className="w-full resize-none rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-indigo-500/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleOptimizePrompt()}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium transition ${
                  optimizing
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'border-indigo-500/45 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25'
                }`}
              >
                {optimizing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{isZh ? '正在优化…（点击取消）' : 'Optimizing… (Cancel)'}</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>{isZh ? '智能体优化为影视级提示词' : 'Optimize to Cinematic Prompt'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Project Asset Image Picker Modal */}
      <ModalDialog
        open={Boolean(pickerTarget)}
        onClose={() => setPickerTarget(null)}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="flex max-h-[82vh] max-w-3xl flex-col"
        title={
          pickerTarget === 'start'
            ? isZh
              ? '选择首帧参考图'
              : 'Select Start Frame'
            : pickerTarget === 'end'
              ? isZh
                ? '选择尾帧参考图'
                : 'Select End Frame'
              : isZh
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
                      (pickerTarget === 'start' && startFrameRelPath === asset.relPath) ||
                      (pickerTarget === 'end' && endFrameRelPath === asset.relPath) ||
                      (pickerTarget === 'reference' &&
                        referenceAssets.some((r) => r.sha256 === asset.sha256));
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
                          {url && asset.mimeType.startsWith('image/') ? (
                            <img
                              src={url}
                              alt={asset.title}
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                            />
                          ) : url && asset.mimeType.startsWith('video/') ? (
                            <video
                              src={url}
                              muted
                              playsInline
                              preload="metadata"
                              className="h-full w-full object-cover"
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
    </div>
  );
}
