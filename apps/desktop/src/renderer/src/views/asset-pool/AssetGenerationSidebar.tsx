import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  type AgentCliReferenceFile,
  type AssetAspectRatio,
  type AssetGenerationProgress,
  type AssetImg2ImgReference,
  type GenerateAssetImg2ImgResult,
  type WorkstationRecord,
} from '@airdirector/shared';
import { FloatingToast } from '../../components/FloatingToast';
import { SelectMenu } from '../../components/SelectMenu';
import { toThumbUrl } from '../../utils/mediaUrl';
import { useAppStore } from '../../stores/useAppStore';
import type { CategoryOption } from './AssetLibraryBrowser';
import {
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  DRAMA_DERIVE_VIEW_IDS,
  PORTRAIT_VIEW_PRESETS,
  PORTRAIT_VIEW_PRESET_IDS,
  buildPortraitDirectPrompt,
  buildPortraitReferenceSynthesisInstruction,
  buildPortraitTextOptimizeInstruction,
  buildReferenceReversePromptInstruction,
  buildReferenceSynthesisInstruction,
  buildTextOptimizeInstruction,
  isCharacterPortraitCategory,
  parseOptimizeResult,
  parseReversePromptResult,
  type PortraitViewPresetId,
  type ReversePromptItem,
} from './assetPromptOptimizer';

export interface SidebarReferenceItem {
  id: string;
  kind: 'global' | 'project' | 'local_file';
  relPath?: string;
  absPath?: string;
  title: string;
  fileName: string;
  thumbUrl: string | null;
}

interface AssetGenerationSidebarProps {
  scope: 'global' | 'project';
  isZh: boolean;
  categories: CategoryOption[];
  defaultCategory: string;
  activeProjectId: string | null;
  references: SidebarReferenceItem[];
  onChangeReferences: React.Dispatch<React.SetStateAction<SidebarReferenceItem[]>>;
  onClose: () => void;
  onGenerated: (result: GenerateAssetImg2ImgResult) => void;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const VISIBLE_ASPECT_RATIOS: readonly AssetAspectRatio[] = ['16:9', '9:16', '4:3', '3:4'];

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildResultMediaUrl(
  result: GenerateAssetImg2ImgResult,
  activeProjectId: string | null
): string | null {
  if (result.scope === 'global') {
    return toThumbUrl(`airmedia://library/${encodeRelPath(result.relPath)}`, result.sha256);
  }
  if (activeProjectId) {
    return toThumbUrl(
      `airmedia://project/${encodeURIComponent(activeProjectId)}/${encodeRelPath(result.relPath)}`,
      result.sha256
    );
  }
  return null;
}

export function AssetGenerationSidebar({
  scope,
  isZh,
  categories,
  defaultCategory,
  activeProjectId,
  references,
  onChangeReferences,
  onClose,
  onGenerated,
}: AssetGenerationSidebarProps): React.JSX.Element {
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [loadingWorkstations, setLoadingWorkstations] = useState(false);
  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('');
  const [targetCategory, setTargetCategory] = useState<string>(defaultCategory);
  const isPortraitCategory = isCharacterPortraitCategory(targetCategory);
  const [portraitView, setPortraitView] = useState<PortraitViewPresetId>('half_front');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [showNegative, setShowNegative] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<AssetAspectRatio>(() =>
    isCharacterPortraitCategory(defaultCategory)
      ? PORTRAIT_VIEW_PRESETS.half_front.recommendedAspectRatio
      : '16:9'
  );
  const [upscale4k, setUpscale4k] = useState<boolean>(false);
  const [batchDeriveProgress, setBatchDeriveProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);
  const batchDeriveCancelledRef = useRef(false);

  const globalTasks = useAppStore((s) => s.tasks);
  const activeGlobalAssetTask =
    globalTasks.find(
      (t) =>
        t.kind === 'asset_image' &&
        t.scope === scope &&
        (t.status === 'queued' || t.status === 'running')
    ) ?? null;

  // Execution state (synchronized with global task registry across route switches)
  const [submittingLocal, setSubmittingLocal] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<AssetGenerationProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [history, setHistory] = useState<GenerateAssetImg2ImgResult[]>([]);

  const generating = submittingLocal || Boolean(activeGlobalAssetTask) || Boolean(batchDeriveProgress);
  const displayProgress = batchDeriveProgress
    ? {
        message: `${batchDeriveProgress.label} (${batchDeriveProgress.current}/${batchDeriveProgress.total})${
          progress?.message ? ` · ${progress.message}` : ''
        }`,
        percent: Math.round(
          (((batchDeriveProgress.current - 1) * 100 + (progress?.percent ?? 10)) /
            batchDeriveProgress.total)
        ),
      }
    : activeGlobalAssetTask
      ? {
          message: activeGlobalAssetTask.message || (isZh ? '生成中…' : 'Generating…'),
          percent: activeGlobalAssetTask.percent,
        }
      : progress
        ? { message: progress.message, percent: progress.percent }
        : null;

  // AI 2-stage prompt optimizer state (Stage 1: Reference reverse-prompt -> Stage 2: Synthesis & strengthening)
  const [polishing, setPolishing] = useState(false);
  const [polishStageText, setPolishStageText] = useState<string | null>(null);
  const [polishRunId, setPolishRunId] = useState<string | null>(null);
  const [promptBeforePolish, setPromptBeforePolish] = useState<string | null>(null);
  const [negativeBeforePolish, setNegativeBeforePolish] = useState<string | null>(null);
  const reversePromptCacheRef = useRef<Map<string, ReversePromptItem[]>>(new Map());
  const polishCancelledRef = useRef(false);
  /** Tracks whether current prompt text was already expanded by portrait AI Enhance (prevents double wrapping). */
  const portraitEnhancedRef = useRef(false);
  const prevPortraitCategoryRef = useRef(isCharacterPortraitCategory(defaultCategory));

  // Hover floating preview for reference thumbnails
  const [hoveredRef, setHoveredRef] = useState<{
    item: SidebarReferenceItem;
    index: number;
    left: number;
    top: number;
  } | null>(null);

  const asideRef = useRef<HTMLElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync default category when user changes sidebar category filter (only if valid)
  useEffect(() => {
    if (categories.some((c) => c.id === defaultCategory)) {
      setTargetCategory(defaultCategory);
    }
  }, [defaultCategory, categories]);

  // Auto-switch aspect ratio when entering/leaving casting portrait category (`makeup` / `characters`)
  useEffect(() => {
    const prev = prevPortraitCategoryRef.current;
    if (isPortraitCategory !== prev) {
      prevPortraitCategoryRef.current = isPortraitCategory;
      portraitEnhancedRef.current = false;
      if (isPortraitCategory) {
        setPortraitView('half_front');
        setAspectRatio(PORTRAIT_VIEW_PRESETS.half_front.recommendedAspectRatio);
      } else {
        setAspectRatio('16:9');
      }
    }
  }, [isPortraitCategory]);

  const handleSelectPortraitView = (viewId: PortraitViewPresetId): void => {
    setPortraitView(viewId);
    portraitEnhancedRef.current = false;
    setAspectRatio(PORTRAIT_VIEW_PRESETS[viewId].recommendedAspectRatio);
  };

  // Load enabled workstations
  const loadWorkstations = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setLoadingWorkstations(true);
    try {
      const list = await bridge.listWorkstations();
      const enabled = list.filter((w) => w.enabled);
      setWorkstations(enabled);
      setSelectedWorkstationId((prev) => {
        if (prev && enabled.some((w) => w.id === prev)) return prev;
        const def = enabled.find((w) => w.isDefault) ?? enabled[0];
        return def?.id ?? '';
      });
    } catch {
      // ignore
    } finally {
      setLoadingWorkstations(false);
    }
  };

  useEffect(() => {
    void loadWorkstations();
    const onFocus = (): void => {
      void loadWorkstations();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // Subscribe to progress events for active job
  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    return bridge.onAssetGenerationProgress((ev) => {
      if (activeJobId && ev.jobId !== activeJobId) return;
      setProgress(ev);
    });
  }, [activeJobId]);

  const handlePickLocalFiles = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const files = await bridge.selectFiles();
    if (files.length === 0) return;

    const imageFiles = files.filter((f) => IMAGE_EXT_REGEX.test(f));
    if (imageFiles.length === 0) {
      setErrorText(
        isZh
          ? '请选择图片文件（PNG / JPG / WEBP 等）。'
          : 'Please select image files (PNG, JPG, WEBP, etc.).'
      );
      return;
    }

    setErrorText(null);
    const previews = await Promise.all(
      imageFiles.slice(0, 6).map(async (absPath) => ({
        absPath,
        thumbUrl: await bridge.readLocalImagePreview(absPath).catch(() => null),
      }))
    );

    onChangeReferences((prev) => {
      const next = [...prev];
      for (const { absPath, thumbUrl } of previews) {
        if (next.length >= 6) break;
        if (next.some((r) => r.kind === 'local_file' && r.absPath === absPath)) continue;
        const fileName = absPath.split(/[\\/]/).pop() ?? absPath;
        next.push({
          id: `local:${absPath}`,
          kind: 'local_file',
          absPath,
          title: fileName.replace(/\.[^.]+$/, ''),
          fileName,
          thumbUrl,
        });
      }
      return next;
    });
  };

  const handleRemoveReference = (id: string): void => {
    setHoveredRef((prev) => (prev?.item.id === id ? null : prev));
    onChangeReferences((prev) => prev.filter((r) => r.id !== id));
  };

  const insertRefToken = (index: number): void => {
    const token = isZh ? `图${index + 1}` : `<image${index + 1}>`;
    const el = promptRef.current;
    if (!el) {
      setPrompt((p) => (p ? `${p} ${token}` : token));
      return;
    }
    const start = el.selectionStart ?? prompt.length;
    const end = el.selectionEnd ?? prompt.length;
    const next = `${prompt.slice(0, start)}${token}${prompt.slice(end)}`;
    setPrompt(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handlePolishPrompt = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;

    if (polishing && polishRunId) {
      polishCancelledRef.current = true;
      await bridge.cancelAgentCliRun(polishRunId);
      setPolishing(false);
      setPolishStageText(null);
      setPolishRunId(null);
      return;
    }

    const original = prompt.trim();
    if (!original && !(isPortraitCategory && references.length > 0)) {
      setErrorText(
        isZh
          ? '请先输入自然语言描述后再使用 AI 强化。'
          : 'Enter a natural language prompt first before optimizing.'
      );
      return;
    }

    polishCancelledRef.current = false;
    setPolishing(true);
    setErrorText(null);

    const refFiles: AgentCliReferenceFile[] = references.map((r, idx) => ({
      label: `图${idx + 1} (${r.title || r.fileName})`,
      scope: r.kind,
      ...(r.relPath ? { relPath: r.relPath } : {}),
      ...(r.absPath ? { absPath: r.absPath } : {}),
    }));
    const refMetas = references.map((r) => ({
      id: r.id,
      title: r.title,
      fileName: r.fileName,
    }));

    const { promptSettings, defaultAgentId, activeProject } = useAppStore.getState();
    const effectiveVideoType = activeProject?.preset ?? 'default';
    const effectiveAgentId = defaultAgentId;

    try {
      let reverseItems: ReversePromptItem[] = [];

      // Stage 1: When reference images are attached, reverse-prompt them first (cached per reference set)
      if (references.length > 0) {
        const cacheKey = `${isZh ? 'zh' : 'en'}:${effectiveAgentId}:${references.map((r) => r.id).join('|')}`;
        const cached = reversePromptCacheRef.current.get(cacheKey);
        if (cached && cached.length > 0) {
          reverseItems = cached;
        } else {
          const stage1RunId = `polish-rev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          setPolishRunId(stage1RunId);
          setPolishStageText(isZh ? '反推参考图 (1/2)…' : 'Analyzing refs (1/2)…');

          const revInstruction = buildReferenceReversePromptInstruction(refMetas, isZh, {
            promptSettings,
            videoType: effectiveVideoType,
            agentId: effectiveAgentId,
          });
          const revRes = await bridge.runAgentCliTask({
            runId: stage1RunId,
            agentId: effectiveAgentId,
            prompt: revInstruction,
            referenceFiles: refFiles,
            timeoutSec: 90,
          });
          if (revRes.cancelled || polishCancelledRef.current) return;
          if (!revRes.ok) {
            throw new Error(
              revRes.error ||
                revRes.stderr?.trim() ||
                (isZh
                  ? '参考图反推失败，请检查「设置 → Agent」中的默认 Agent 配置。'
                  : 'Reference reverse-prompt failed. Check your default Agent in Settings → Agents.')
            );
          }
          reverseItems = parseReversePromptResult(revRes.stdout, refMetas);
          if (reverseItems.length > 0) {
            reversePromptCacheRef.current.set(cacheKey, reverseItems);
          }
        }
      }

      if (polishCancelledRef.current) return;

      // Stage 2: Demand analysis + synthesis & strengthening
      const stage2RunId = `polish-syn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      setPolishRunId(stage2RunId);
      setPolishStageText(
        references.length > 0
          ? isZh
            ? '综合重构提示词 (2/2)…'
            : 'Synthesizing (2/2)…'
          : isZh
            ? '分析需求并强化…'
            : 'Analyzing & enhancing…'
      );

      const synthInstruction = isPortraitCategory
        ? references.length > 0
          ? buildPortraitReferenceSynthesisInstruction({
              rawPrompt: original,
              references: refMetas,
              reverseItems,
              aspectRatio,
              viewPreset: portraitView,
              isZh,
              promptSettings,
              videoType: effectiveVideoType,
              agentId: effectiveAgentId,
            })
          : buildPortraitTextOptimizeInstruction({
              rawPrompt: original,
              aspectRatio,
              viewPreset: portraitView,
              isZh,
              promptSettings,
              videoType: effectiveVideoType,
              agentId: effectiveAgentId,
            })
        : references.length > 0
          ? buildReferenceSynthesisInstruction({
              rawPrompt: original,
              references: refMetas,
              reverseItems,
              aspectRatio,
              categoryId: targetCategory,
              isZh,
              promptSettings,
              videoType: effectiveVideoType,
              agentId: effectiveAgentId,
            })
          : buildTextOptimizeInstruction({
              rawPrompt: original,
              aspectRatio,
              categoryId: targetCategory,
              isZh,
              promptSettings,
              videoType: effectiveVideoType,
              agentId: effectiveAgentId,
            });

      const res = await bridge.runAgentCliTask({
        runId: stage2RunId,
        agentId: effectiveAgentId,
        prompt: synthInstruction,
        referenceFiles: references.length > 0 ? refFiles : undefined,
        timeoutSec: 90,
      });
      if (res.cancelled || polishCancelledRef.current) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? 'AI 提示词强化失败，请检查「设置 → Agent」中的默认 Agent 配置。'
              : 'AI prompt optimization failed. Check your default Agent in Settings → Agents.')
        );
      }

      const fallbackBreakdown = reverseItems.map((it) => ({ ref: it.ref, summary: it.summary }));
      const parsed = parseOptimizeResult(res.stdout, fallbackBreakdown);
      if (!parsed || !parsed.polishedPrompt) {
        throw new Error(isZh ? 'Agent 未返回有效的强化提示词。' : 'Agent returned empty output.');
      }

      setPromptBeforePolish(prompt);
      setNegativeBeforePolish(negativePrompt);
      setPrompt(parsed.polishedPrompt);
      portraitEnhancedRef.current = isPortraitCategory;
      if (parsed.negativePrompt && !negativePrompt.trim()) {
        setNegativePrompt(parsed.negativePrompt);
      } else if (isPortraitCategory && !negativePrompt.trim()) {
        setNegativePrompt(DEFAULT_PORTRAIT_NEGATIVE_PROMPT);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setPolishing(false);
      setPolishStageText(null);
      setPolishRunId(null);
    }
  };

  const handleUndoPolish = (): void => {
    if (promptBeforePolish === null) return;
    setPrompt(promptBeforePolish);
    portraitEnhancedRef.current = false;
    if (negativeBeforePolish !== null) {
      setNegativePrompt(negativeBeforePolish);
    }
    setPromptBeforePolish(null);
    setNegativeBeforePolish(null);
  };

  const handleUseResultAsReference = (res: GenerateAssetImg2ImgResult): void => {
    const thumbUrl = buildResultMediaUrl(res, activeProjectId);
    onChangeReferences((prev) => {
      if (prev.length >= 6) {
        return [
          {
            id: `${res.scope}:${res.relPath}`,
            kind: res.scope,
            relPath: res.relPath,
            title: res.title,
            fileName: res.fileName,
            thumbUrl,
          },
          ...prev.slice(1),
        ];
      }
      if (prev.some((r) => r.kind === res.scope && r.relPath === res.relPath)) return prev;
      return [
        ...prev,
        {
          id: `${res.scope}:${res.relPath}`,
          kind: res.scope,
          relPath: res.relPath,
          title: res.title,
          fileName: res.fileName,
          thumbUrl,
        },
      ];
    });
  };

  const activeWorkflowId: 'G01' | 'G02' = references.length > 0 ? 'G02' : 'G01';

  const resolveEnabledWorkstationId = async (): Promise<string | null> => {
    const bridge = window.airDirector;
    if (!bridge) return null;
    if (selectedWorkstationId) return selectedWorkstationId;
    try {
      const latest = (await bridge.listWorkstations()).filter((w) => w.enabled);
      setWorkstations(latest);
      const picked = latest.find((w) => w.isDefault) ?? latest[0];
      if (picked) {
        setSelectedWorkstationId(picked.id);
        return picked.id;
      }
    } catch {
      // ignore
    }
    return null;
  };

  const buildPayloadRefs = (): AssetImg2ImgReference[] =>
    references.map((r) => {
      if (r.kind === 'local_file') {
        return { kind: 'local_file', absPath: r.absPath!, fileName: r.fileName };
      }
      return { kind: r.kind, relPath: r.relPath!, fileName: r.fileName };
    });

  const deriveBaseActorTitle = (): string => {
    const firstRefTitle = references[0]?.title?.trim();
    if (firstRefTitle) {
      return firstRefTitle
        .replace(/\s*[·\-—]\s*(?:正面七分半身|正面面部特写|面部特写|正面全身照?|45°\s*斜侧半身|斜侧半身|定妆主卡)$/i, '')
        .trim();
    }
    const snippet = prompt.trim().replace(/\s+/g, ' ').slice(0, 18);
    return snippet || (isZh ? '角色定妆' : 'Character');
  };

  const handleGenerate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating || polishing) return;

    const canDeriveEmpty = isPortraitCategory && references.length > 0;
    if (!prompt.trim() && !canDeriveEmpty) {
      setErrorText(isZh ? '请输入生图提示词。' : 'Please enter a prompt.');
      return;
    }

    const wsId = await resolveEnabledWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未配置可用的远程算力节点，请先前往「设置 → 算力工作站」添加 ComfyUI 节点。'
          : 'No enabled workstation found. Please add a ComfyUI workstation in Settings.'
      );
      return;
    }

    const payloadRefs = buildPayloadRefs();
    const jobId = `${activeWorkflowId.toLowerCase()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setActiveJobId(jobId);
    setSubmittingLocal(true);
    setErrorText(null);

    const { promptSettings, activeProject } = useAppStore.getState();
    let effectivePrompt = prompt.trim();
    let effectiveNegative = negativePrompt.trim();
    const viewDef = PORTRAIT_VIEW_PRESETS[portraitView];
    let effectiveTitle: string | undefined;
    let effectiveTags: string[] | undefined;

    if (isPortraitCategory) {
      effectiveTags = [viewDef.assetTag];
      effectiveTitle = `${deriveBaseActorTitle()} · ${isZh ? viewDef.labelZh : viewDef.labelEn}`;
      if (!portraitEnhancedRef.current) {
        const completed = buildPortraitDirectPrompt({
          rawPrompt: effectivePrompt,
          aspectRatio,
          viewPreset: portraitView,
          referenceCount: payloadRefs.length,
          existingNegativePrompt: effectiveNegative,
          isZh,
          promptSettings,
          videoType: activeProject?.preset ?? 'default',
        });
        effectivePrompt = completed.prompt;
        effectiveNegative = completed.negativePrompt;
      } else if (!effectiveNegative) {
        effectiveNegative = viewDef.extraNegative
          ? `${DEFAULT_PORTRAIT_NEGATIVE_PROMPT}, ${viewDef.extraNegative}`
          : DEFAULT_PORTRAIT_NEGATIVE_PROMPT;
      }
    }

    setProgress({
      jobId,
      stage: 'queued',
      percent: 4,
      message: isZh
        ? isPortraitCategory
          ? `已自动应用「${viewDef.labelZh}」定妆规范，正在准备生成…`
          : `正在准备 ${activeWorkflowId === 'G02' ? '图生图' : '文生图'}任务…`
        : 'Preparing generation job…',
    });

    try {
      const result = await bridge.generateAssetImg2Img({
        jobId,
        scope,
        workstationId: wsId,
        category: targetCategory,
        prompt: effectivePrompt,
        negativePrompt: effectiveNegative,
        references: payloadRefs,
        aspectRatio,
        upscale4k,
        ...(effectiveTitle ? { title: effectiveTitle } : {}),
        ...(effectiveTags ? { tags: effectiveTags } : {}),
      });
      setHistory((prev) => [result, ...prev.slice(0, 9)]);
      onGenerated(result);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const cleanMsg = rawMsg.replace(
        /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
        ''
      );
      setErrorText(cleanMsg || rawMsg);
    } finally {
      setSubmittingLocal(false);
    }
  };

  /**
   * One-click episodic drama pack derivation: derives Close-up (3:4), Full-Body Front (9:16),
   * and 45° Side Profile (9:16) sequentially from the attached master portrait reference(s).
   */
  const handleDeriveDramaPack = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating || polishing) return;
    if (references.length === 0) {
      setErrorText(
        isZh
          ? '请先将主定妆照添加到参考图（图1），再一键派生剧集全套视角。'
          : 'Add your master portrait as Reference 1 before deriving the drama pack.'
      );
      return;
    }

    const wsId = await resolveEnabledWorkstationId();
    if (!wsId) {
      setErrorText(
        isZh
          ? '未配置可用的远程算力节点，请先前往「设置 → 算力工作站」添加 ComfyUI 节点。'
          : 'No enabled workstation found. Please add a ComfyUI workstation in Settings.'
      );
      return;
    }

    const payloadRefs = buildPayloadRefs();
    const { promptSettings, activeProject } = useAppStore.getState();
    const baseActorTitle = deriveBaseActorTitle();
    batchDeriveCancelledRef.current = false;
    setSubmittingLocal(true);
    setErrorText(null);

    try {
      for (let i = 0; i < DRAMA_DERIVE_VIEW_IDS.length; i += 1) {
        if (batchDeriveCancelledRef.current) break;
        const viewId = DRAMA_DERIVE_VIEW_IDS[i]!;
        const viewDef = PORTRAIT_VIEW_PRESETS[viewId];
        const jobId = `g02-pack-${viewId}-${Date.now().toString(36)}`;
        setActiveJobId(jobId);
        setBatchDeriveProgress({
          current: i + 1,
          total: DRAMA_DERIVE_VIEW_IDS.length,
          label: isZh ? `派生剧集定妆 · ${viewDef.labelZh}` : `Deriving ${viewDef.labelEn}`,
        });
        setProgress({
          jobId,
          stage: 'queued',
          percent: 6,
          message: isZh ? `正在生成 ${viewDef.labelZh}…` : `Generating ${viewDef.labelEn}…`,
        });

        const completed = buildPortraitDirectPrompt({
          rawPrompt: prompt.trim(),
          aspectRatio: viewDef.recommendedAspectRatio,
          viewPreset: viewId,
          referenceCount: payloadRefs.length,
          existingNegativePrompt: negativePrompt.trim(),
          isZh,
          promptSettings,
          videoType: activeProject?.preset ?? 'default',
        });

        const result = await bridge.generateAssetImg2Img({
          jobId,
          scope,
          workstationId: wsId,
          category: targetCategory,
          prompt: completed.prompt,
          negativePrompt: completed.negativePrompt,
          references: payloadRefs,
          aspectRatio: completed.aspectRatio,
          upscale4k,
          title: `${baseActorTitle} · ${isZh ? viewDef.labelZh : viewDef.labelEn}`,
          tags: [viewDef.assetTag],
        });
        setHistory((prev) => [result, ...prev.slice(0, 9)]);
        onGenerated(result);
      }
    } catch (err) {
      if (!batchDeriveCancelledRef.current) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const cleanMsg = rawMsg.replace(
          /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
          ''
        );
        setErrorText(cleanMsg || rawMsg);
      }
    } finally {
      setBatchDeriveProgress(null);
      setSubmittingLocal(false);
    }
  };

  const handleCancel = async (): Promise<void> => {
    batchDeriveCancelledRef.current = true;
    const bridge = window.airDirector;
    const targetTaskId = activeGlobalAssetTask?.taskId ?? activeJobId;
    if (!bridge || !targetTaskId) return;
    await bridge.cancelTask(targetTaskId);
  };

  return (
    <aside
      ref={asideRef}
      className="flex w-[380px] xl:w-[410px] shrink-0 flex-col border-l"
      style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
    >
      {/* Header */}
      <div
        className="flex h-11 shrink-0 items-center justify-between border-b px-3.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-blue-400" />
          <span className="text-xs font-semibold text-slate-100">
            {isZh ? '资产生成' : 'Asset Generation'}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title={isZh ? '关闭侧边栏' : 'Close Sidebar'}
          className="rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Form Body */}
      <div
        className="flex-1 overflow-y-auto p-3.5 space-y-4"
        onScroll={() => setHoveredRef(null)}
      >
        {/* Workstation selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh ? '远程算力节点' : 'Compute Workstation'}
            </label>
            <button
              type="button"
              onClick={() => void loadWorkstations()}
              disabled={loadingWorkstations}
              title={isZh ? '刷新节点列表' : 'Refresh Workstations'}
              className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
            >
              <RefreshCw className={`h-3 w-3 ${loadingWorkstations ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新' : 'Refresh'}</span>
            </button>
          </div>
          {workstations.length === 0 ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                {isZh
                  ? '暂无已启用的 ComfyUI 算力节点。请先在右上角「设置 → 算力节点」中配置并启用远程节点。'
                  : 'No enabled ComfyUI workstation. Configure one in Settings → Workstations.'}
              </span>
            </div>
          ) : (
            <SelectMenu
              value={selectedWorkstationId}
              onChange={setSelectedWorkstationId}
              className="block w-full"
              triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#0f131b] px-3 py-2 text-xs text-slate-100 transition hover:border-white/20"
              options={workstations.map((w) => ({
                value: w.id,
                label: `${w.name}${w.gpuModel ? ` · ${w.gpuModel}` : ''}`,
              }))}
            />
          )}
        </div>

        {/* Reference Images (1-6) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh
                ? `参考图 (${references.length}/6)`
                : `Reference Images (${references.length}/6)`}
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={references.length >= 6}
                onClick={() => void handlePickLocalFiles()}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 transition hover:bg-[#242a38] disabled:opacity-40"
              >
                <Upload className="h-3 w-3 text-emerald-400" />
                <span>{isZh ? '本地图片' : 'Local File'}</span>
              </button>
            </div>
          </div>

          {references.length === 0 ? (
            <div
              className="rounded-xl border border-dashed p-3.5 text-center text-[11px] leading-relaxed text-slate-400"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
            >
              {isZh
                ? '点击左侧资产卡片的「+ 参考」按钮或上传本地图片（1–6 张）进行图生图；不添加参考图则直接文生图。'
                : 'Click "+ Ref" on any asset card or upload local images (1–6) for img2img; leave empty for text-to-image.'}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">
              {references.map((ref, idx) => (
                <div
                  key={ref.id}
                  onMouseEnter={(e) => {
                    if (!ref.thumbUrl) return;
                    const cardRect = e.currentTarget.getBoundingClientRect();
                    const sidebarLeft =
                      asideRef.current?.getBoundingClientRect().left ?? cardRect.left;
                    const popoverW = 336;
                    const popoverH = 380;
                    const left = Math.max(12, sidebarLeft - popoverW - 12);
                    const top = Math.max(
                      12,
                      Math.min(cardRect.top - 16, window.innerHeight - popoverH - 12)
                    );
                    setHoveredRef({ item: ref, index: idx, left, top });
                  }}
                  onMouseLeave={() =>
                    setHoveredRef((prev) => (prev?.item.id === ref.id ? null : prev))
                  }
                  className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#10141c] transition hover:border-blue-500/50"
                >
                  <div className="aspect-square w-full overflow-hidden">
                    {ref.thumbUrl ? (
                      <img
                        src={ref.thumbUrl}
                        alt={ref.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 p-1 text-center text-slate-400">
                        <FolderOpen className="h-4 w-4 text-blue-400/80" />
                        <span className="line-clamp-2 break-all text-[8px]">{ref.fileName}</span>
                      </div>
                    )}
                  </div>
                  <span className="absolute top-0.5 left-0.5 rounded bg-blue-600/90 px-1 py-0.25 text-[9px] font-semibold text-white shadow-sm backdrop-blur">
                    {isZh ? `图${idx + 1}` : `#${idx + 1}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveReference(ref.id)}
                    title={isZh ? '移除参考图' : 'Remove reference'}
                    className="absolute top-0.5 right-0.5 rounded-full bg-black/65 p-0.5 text-white opacity-90 transition hover:bg-rose-600"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                  <div className="truncate bg-black/70 px-1 py-0.5 text-[9px] text-white">
                    {ref.title}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Prompt */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh ? '提示词' : 'Prompt'}
            </label>
            <div className="flex items-center gap-1.5">
              {promptBeforePolish !== null && !polishing && (
                <button
                  type="button"
                  onClick={handleUndoPolish}
                  title={isZh ? '恢复润色前的原始提示词' : 'Restore original prompt'}
                  className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-0.5 text-[10px] text-slate-300 transition hover:bg-[#242a38] hover:text-slate-100"
                >
                  <Undo2 className="h-3 w-3" />
                  <span>{isZh ? '撤销' : 'Undo'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={
                  generating ||
                  (!polishing && !prompt.trim() && !(isPortraitCategory && references.length > 0))
                }
                onClick={() => void handlePolishPrompt()}
                title={
                  polishing
                    ? isZh
                      ? '点击取消 AI 强化'
                      : 'Click to cancel AI enhancement'
                    : references.length > 0
                      ? isZh
                        ? '先反推参考图提示词，再结合自然语言需求综合重构'
                        : 'Reverse-prompt reference images first, then synthesize with your prompt'
                      : isZh
                        ? '使用智能体分析需求并强化为高质量生图提示词'
                        : 'Analyze intent and enhance into a high-craft prompt'
                }
                className={`flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  polishing
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25'
                }`}
              >
                {polishing ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{polishStageText ?? (isZh ? '分析强化中…' : 'Enhancing…')}</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3 w-3" />
                    <span>{isZh ? 'AI 强化' : 'AI Enhance'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
          {isPortraitCategory && (
            <div className="space-y-2 rounded-xl border border-blue-500/30 bg-blue-500/8 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-200">
                  <Sparkles className="h-3 w-3 text-blue-400" />
                  <span>{isZh ? '剧集标准定妆视角（自动补全）' : 'Drama Casting Portrait View'}</span>
                </span>
                <span className="mono text-[10px] text-blue-300">
                  {PORTRAIT_VIEW_PRESETS[portraitView].recommendedAspectRatio}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {PORTRAIT_VIEW_PRESET_IDS.map((vid) => {
                  const def = PORTRAIT_VIEW_PRESETS[vid];
                  const active = portraitView === vid;
                  return (
                    <button
                      key={vid}
                      type="button"
                      disabled={generating || polishing}
                      onClick={() => handleSelectPortraitView(vid)}
                      className={`rounded-lg border px-2 py-1.5 text-left transition disabled:opacity-50 ${
                        active
                          ? 'border-blue-500/70 bg-blue-500/20 text-blue-100'
                          : 'border-white/10 bg-[#10141d] text-slate-300 hover:border-white/20 hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[11px] font-medium">
                          {isZh ? def.labelZh : def.labelEn}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1 py-0.2 text-[9px] ${
                            active
                              ? 'bg-blue-500/30 text-blue-200'
                              : 'bg-white/8 text-slate-400'
                          }`}
                        >
                          {isZh ? def.shortTagZh : def.shortTagEn}
                        </span>
                      </div>
                      <div className="mono mt-0.5 text-[9px] text-slate-400">
                        {def.recommendedAspectRatio}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="text-[10px] leading-snug text-slate-300">
                {isZh
                  ? PORTRAIT_VIEW_PRESETS[portraitView].roleHintZh
                  : PORTRAIT_VIEW_PRESETS[portraitView].roleHintEn}
              </div>

              {references.length > 0 && (
                <button
                  type="button"
                  disabled={generating || polishing}
                  onClick={() => void handleDeriveDramaPack()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Sparkles className="h-3 w-3 text-emerald-300" />
                  <span>
                    {isZh
                      ? '一键派生剧集其余 3 视角（特写 + 全身 + 45°斜侧）'
                      : 'Derive Full Drama Pack (Close-up + Full + Side 45°)'}
                  </span>
                </button>
              )}
            </div>
          )}
          {references.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {references.map((ref, idx) => (
                <button
                  key={ref.id}
                  type="button"
                  onClick={() => insertRefToken(idx)}
                  title={isZh ? `插入引用「图${idx + 1}」` : `Insert <image${idx + 1}>`}
                  className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300 transition hover:bg-blue-500/30"
                >
                  +{isZh ? `图${idx + 1}` : `Img${idx + 1}`}
                </button>
              ))}
            </div>
          )}
          <textarea
            ref={promptRef}
            rows={4}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (!e.target.value.trim()) {
                portraitEnhancedRef.current = false;
              }
            }}
            placeholder={
              isPortraitCategory
                ? isZh
                  ? '输入人物特征即可，例如：30岁金发职场女性，米白色真丝衬衫、驼色羊毛铅笔裙、金色小腕表…（系统自动补全纯灰背景单人正面高清定妆照规范）'
                  : 'Describe character appearance & outfit (e.g. 30yo blonde woman in ivory silk shirt and camel pencil skirt)...'
                : isZh
                  ? '描述画面变化与融合方式，例如：保持图1人物面部特征与发型，换上复古黑色风衣，站在雨夜霓虹街头，电影感冷暖光影…'
                  : 'Describe the transformation, e.g. Keep the subject from <image1>, cinematic neon night street lighting...'
            }
            className="w-full resize-none rounded-lg border border-white/10 bg-[#0f131b] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />

          <button
            type="button"
            onClick={() => setShowNegative((v) => !v)}
            className="flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
          >
            {showNegative ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
            <span>{isZh ? '负向提示词（可选）' : 'Negative Prompt (Optional)'}</span>
          </button>
          {showNegative && (
            <textarea
              rows={2}
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
              placeholder={
                isZh ? '不希望出现的元素，如：模糊、畸变、水印…' : 'Elements to avoid...'
              }
              className="w-full resize-none rounded-lg border border-white/10 bg-[#0f131b] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
          )}
        </div>

        {/* Aspect Ratio */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-medium text-slate-300">
            {isZh ? '输出画幅' : 'Aspect Ratio'}
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {VISIBLE_ASPECT_RATIOS.map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setAspectRatio(ratio)}
                className={`mono rounded-md border py-1 text-[11px] font-medium transition ${
                  aspectRatio === ratio
                    ? 'border-blue-500/60 bg-blue-500/20 text-blue-300'
                    : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>

        {/* Output Resolution (2K vs 4K A02 Upscale) */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-medium text-slate-300">
            {isZh ? '输出分辨率' : 'Resolution'}
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setUpscale4k(false)}
              className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                !upscale4k
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
              }`}
            >
              <div className="text-xs font-medium">{isZh ? '2K 标准' : '2K Standard'}</div>
              <div className="text-[10px] text-slate-400">
                {isZh ? '快速出图 · 原生输出' : 'Fast native output'}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setUpscale4k(true)}
              className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                upscale4k
                  ? 'border-blue-500/60 bg-blue-500/20 text-blue-200'
                  : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
              }`}
            >
              <div className="text-xs font-medium">{isZh ? '4K 超分' : '4K Upscale'}</div>
              <div className="text-[10px] text-slate-400">
                {isZh ? '2x 高保真放大' : '2x High-Fidelity SR'}
              </div>
            </button>
          </div>
        </div>

        {/* Target Category */}
        <div className="space-y-2.5">
          <label className="block text-[11px] font-medium text-slate-300">
            {isZh ? '入库分类' : 'Save to Category'}
          </label>
          <SelectMenu
            value={targetCategory}
            onChange={setTargetCategory}
            className="block w-full"
            triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#0f131b] px-3 py-2 text-xs text-slate-100 transition hover:border-white/20"
            options={categories.map((c) => {
              const Icon = c.icon;
              return {
                value: c.id,
                label: isZh ? c.zh : c.en,
                leading: <Icon className="h-3.5 w-3.5 text-slate-400" />,
              };
            })}
          />
        </div>

        {/* Recent Generated Results */}
        {history.length > 0 && (
          <div className="space-y-2 border-t border-white/8 pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-300">
                {isZh ? '本次生成记录' : 'Recent Results'}
              </span>
              <span className="mono text-[10px] text-slate-500">{history.length}</span>
            </div>
            <div className="space-y-2">
              {history.map((item) => {
                const url = buildResultMediaUrl(item, activeProjectId);
                return (
                  <div
                    key={`${item.jobId}-${item.sha256}`}
                    className="overflow-hidden rounded-xl border border-white/10 bg-[#10141c]"
                  >
                    {url && (
                      <div className="aspect-video w-full overflow-hidden bg-black/40">
                        <img
                          src={url}
                          alt={item.title}
                          className="h-full w-full object-contain"
                        />
                      </div>
                    )}
                    <div className="p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-slate-100">
                          {item.title}
                        </span>
                        <span className="flex items-center gap-1 text-[10px] text-emerald-400 shrink-0">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{isZh ? '已入库' : 'Saved'}</span>
                        </span>
                      </div>
                      <div className="mono flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                        <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-blue-300">
                          {item.workflowId === 'G02'
                            ? isZh
                              ? '参考图生图'
                              : 'Img2Img'
                            : isZh
                              ? '文生图'
                              : 'Txt2Img'}
                        </span>
                        {item.upscaled4k && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                            4K
                          </span>
                        )}
                        <span>
                          {item.width}×{item.height}
                        </span>
                        <span>·</span>
                        <span>Seed {item.seed}</span>
                        <span>·</span>
                        <span>{(item.durationMs / 1000).toFixed(1)}s</span>
                      </div>
                      {item.upscaleError && (
                        <div className="text-[10px] text-amber-300">
                          {isZh
                            ? `4K 超分失败已保留 2K：${item.upscaleError}`
                            : `4K upscale failed (kept 2K): ${item.upscaleError}`}
                        </div>
                      )}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => handleUseResultAsReference(item)}
                          className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 transition hover:bg-[#242a38]"
                        >
                          <Plus className="h-3 w-3 text-blue-400" />
                          <span>{isZh ? '继续作为参考图' : 'Use as Reference'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <FloatingToast
        message={errorText ? { tone: 'err', text: errorText } : null}
        onDismiss={() => setErrorText(null)}
      />

      {/* Bottom Sticky Action Bar */}
      <div
        className="shrink-0 space-y-2.5 border-t p-3.5"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
      >

        {generating && displayProgress && (
          <div className="space-y-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 p-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-blue-200">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                <span className="truncate">{displayProgress.message}</span>
              </span>
              <span className="mono shrink-0 text-[10px] text-blue-300">
                {displayProgress.percent}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full rounded-full bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, displayProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {generating ? (
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>{isZh ? '取消生成' : 'Cancel Generation'}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={polishing}
            onClick={() => void handleGenerate()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {polishing
                ? isZh
                  ? '提示词润色中…'
                  : 'Polishing Prompt…'
                : isZh
                  ? '开始生成'
                  : 'Generate'}
            </span>
          </button>
        )}
      </div>
      {hoveredRef &&
        hoveredRef.item.thumbUrl &&
        createPortal(
          <div
            className="pointer-events-none fixed z-50 w-[336px] overflow-hidden rounded-xl border border-white/15 bg-[#0e121a]/95 shadow-2xl backdrop-blur-md"
            style={{ left: hoveredRef.left, top: hoveredRef.top }}
          >
            <div className="flex max-h-[320px] min-h-[180px] w-full items-center justify-center bg-black/50 p-2">
              <img
                src={hoveredRef.item.thumbUrl}
                alt={hoveredRef.item.title}
                className="max-h-[304px] max-w-full rounded-lg object-contain"
              />
            </div>
            <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2 text-xs">
              <span className="shrink-0 rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300">
                {isZh ? `图${hoveredRef.index + 1}` : `#${hoveredRef.index + 1}`}
              </span>
              <span className="truncate font-medium text-slate-100">{hoveredRef.item.title}</span>
              <span className="mono ml-auto shrink-0 truncate max-w-[120px] text-[10px] text-slate-400">
                {hoveredRef.item.fileName}
              </span>
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
}
