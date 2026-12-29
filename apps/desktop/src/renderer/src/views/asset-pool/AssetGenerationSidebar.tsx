import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Play,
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
  VENUE_3D_PRESETS,
  buildVenue3DAgentPrompt,
  type AgentCliReferenceFile,
  type AssetAspectRatio,
  type AssetGenerationProgress,
  type AssetImg2ImgReference,
  type ConceptAssetRole,
  type GenerateAssetImg2ImgResult,
  type GenerateVenue3DResult,
  type Venue3DEnvironmentStatus,
  type Venue3DPresetType,
  type Venue3DStyleMode,
  type WorkstationRecord,
} from '@airdirector/shared';
import { FloatingToast } from '../../components/FloatingToast';
import { SelectMenu } from '../../components/SelectMenu';
import { toThumbUrl } from '../../utils/mediaUrl';
import { useAppStore } from '../../stores/useAppStore';
import type { CategoryOption } from './AssetLibraryBrowser';
import {
  DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT,
  DEFAULT_PORTRAIT_NEGATIVE_PROMPT,
  buildPortraitReferenceSynthesisInstruction,
  buildPortraitSheetPanelPrompts,
  buildPortraitTextOptimizeInstruction,
  buildReferenceReversePromptInstruction,
  buildReferenceSynthesisInstruction,
  buildTextOptimizeInstruction,
  isCharacterPortraitCategory,
  mergeNegativePrompts,
  parseOptimizeResult,
  parseReversePromptResult,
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

export interface AssetGenerationPresetRequest {
  nonce: number;
  targetCategory: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: AssetAspectRatio;
  derivedFrom?: {
    sha256: string;
    title: string;
    role: ConceptAssetRole;
  };
}

interface AssetGenerationSidebarProps {
  scope: 'global' | 'project';
  isZh: boolean;
  categories: CategoryOption[];
  defaultCategory: string;
  activeProjectId: string | null;
  references: SidebarReferenceItem[];
  onChangeReferences: React.Dispatch<React.SetStateAction<SidebarReferenceItem[]>>;
  presetRequest?: AssetGenerationPresetRequest | null;
  onClose: () => void;
  onGenerated: (result: GenerateAssetImg2ImgResult) => void;
  onGeneratedVenue3d?: (result: GenerateVenue3DResult) => void;
  onOpenVenue3dPreview?: (result: GenerateVenue3DResult) => void;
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
  result: { scope: 'global' | 'project'; relPath: string; sha256: string },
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
  presetRequest,
  onClose,
  onGenerated,
  onGeneratedVenue3d,
  onOpenVenue3dPreview,
}: AssetGenerationSidebarProps): React.JSX.Element {
  const [genMode, setGenMode] = useState<'image' | 'venue3d'>('image');
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [loadingWorkstations, setLoadingWorkstations] = useState(false);
  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('');
  const [targetCategory, setTargetCategory] = useState<string>(defaultCategory);
  const isPortraitCategory = isCharacterPortraitCategory(targetCategory);
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [showNegative, setShowNegative] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<AssetAspectRatio>('16:9');
  const [upscale4k, setUpscale4k] = useState<boolean>(true);
  const [derivedFrom, setDerivedFrom] = useState<AssetGenerationPresetRequest['derivedFrom']>(undefined);
  const maxRefCount = isPortraitCategory ? 7 : 9;

  // 3D Venue generation state (AI + Blender)
  const [blenderStatus, setBlenderStatus] = useState<Venue3DEnvironmentStatus | null>(null);
  const [venuePreset, setVenuePreset] = useState<Venue3DPresetType>('apartment');
  const [venueStyleMode, setVenueStyleMode] = useState<Venue3DStyleMode>('cutaway');
  const [venueTitle, setVenueTitle] = useState('');
  const [venuePrompt, setVenuePrompt] = useState('');
  const [venueUseAi, setVenueUseAi] = useState(true);
  const [venueCameraCount, setVenueCameraCount] = useState<number>(6);
  const [venueCategory, setVenueCategory] = useState<string>(() => {
    const preferred = scope === 'global' ? 'locations' : 'blank_scenes';
    return categories.some((c) => c.id === preferred) ? preferred : defaultCategory;
  });
  const [venueHistory, setVenueHistory] = useState<GenerateVenue3DResult[]>([]);
  const venueAiRunIdRef = useRef<string | null>(null);
  const venueCancelledRef = useRef(false);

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

  const generating = submittingLocal || Boolean(activeGlobalAssetTask);
  const displayProgress = activeGlobalAssetTask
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

  // Apply one-click derivation preset from a concept sketch or clay model
  useEffect(() => {
    if (!presetRequest) return;
    if (categories.some((c) => c.id === presetRequest.targetCategory)) {
      setTargetCategory(presetRequest.targetCategory);
    }
    setPrompt(presetRequest.prompt);
    if (presetRequest.negativePrompt !== undefined) {
      setNegativePrompt(presetRequest.negativePrompt);
    }
    if (presetRequest.aspectRatio) {
      setAspectRatio(presetRequest.aspectRatio);
    }
    setDerivedFrom(presetRequest.derivedFrom);
    setPromptBeforePolish(null);
    setNegativeBeforePolish(null);
    setErrorText(null);
  }, [presetRequest?.nonce, categories]);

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

  // Probe local Blender availability when switching to 3D Venue mode
  useEffect(() => {
    if (genMode !== 'venue3d') return;
    const bridge = window.airDirector;
    if (!bridge) return;
    void bridge
      .getVenue3dStatus()
      .then((st) => setBlenderStatus(st))
      .catch(() => {});
  }, [genMode]);

  const handleSelectVenuePreset = (presetId: Venue3DPresetType): void => {
    setVenuePreset(presetId);
    const meta = VENUE_3D_PRESETS.find((p) => p.id === presetId);
    if (meta) {
      setVenueStyleMode(meta.defaultStyleMode);
    }
  };

  const handleGenerateVenue3d = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating || polishing) return;

    if (blenderStatus && !blenderStatus.blenderAvailable) {
      setErrorText(
        isZh
          ? '本机未检测到 Blender（/Applications/Blender.app 或 Homebrew blender）。请安装 Blender 后再生成 3D 场地模型。'
          : 'Local Blender not detected. Install Blender to generate 3D venue models.'
      );
      return;
    }

    const presetInfo = VENUE_3D_PRESETS.find((p) => p.id === venuePreset) ?? VENUE_3D_PRESETS[5];
    const effectiveTitle =
      venueTitle.trim() ||
      (venuePrompt.trim()
        ? `${isZh ? presetInfo.zh : presetInfo.en} · ${venuePrompt.trim().slice(0, 16)}`
        : isZh
          ? presetInfo.defaultTitleZh
          : presetInfo.defaultTitleEn);

    const jobId = `venue3d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setActiveJobId(jobId);
    setSubmittingLocal(true);
    setErrorText(null);
    venueCancelledRef.current = false;

    try {
      let aiPythonCode: string | undefined;
      let usedAi = false;

      if (venueUseAi) {
        const aiRunId = `venue3d-ai-${Date.now().toString(36)}`;
        venueAiRunIdRef.current = aiRunId;
        setProgress({
          jobId,
          stage: 'running',
          percent: 14,
          message: isZh
            ? 'AI 正在根据场地需求与参考图设计 3D 空间布局与 Blender 建模脚本…'
            : 'AI is designing the 3D architectural layout & Blender bpy script…',
        });

        const { defaultAgentId } = useAppStore.getState();
        const refFiles: AgentCliReferenceFile[] = references.map((r, idx) => ({
          label: `场地参考图${idx + 1} (${r.title || r.fileName})`,
          scope: r.kind,
          ...(r.relPath ? { relPath: r.relPath } : {}),
          ...(r.absPath ? { absPath: r.absPath } : {}),
        }));

        const agentPrompt = buildVenue3DAgentPrompt({
          preset: venuePreset,
          styleMode: venuePreset === 'street' ? 'exterior' : venueStyleMode,
          title: effectiveTitle,
          prompt: venuePrompt.trim(),
          cameraCount: venueCameraCount,
          hasReferenceImages: refFiles.length > 0,
          isZh,
        });

        try {
          const aiRes = await bridge.runAgentCliTask({
            runId: aiRunId,
            agentId: defaultAgentId,
            prompt: agentPrompt,
            referenceFiles: refFiles.length > 0 ? refFiles : undefined,
            timeoutSec: 120,
          });
          venueAiRunIdRef.current = null;
          if (aiRes.cancelled || venueCancelledRef.current) {
            return;
          }
          if (aiRes.ok && aiRes.stdout.trim()) {
            aiPythonCode = aiRes.stdout;
            usedAi = true;
          }
        } catch {
          venueAiRunIdRef.current = null;
          if (venueCancelledRef.current) return;
          // Gracefully continue with parametric Blender builder if Agent CLI is unavailable
        }
      }

      if (venueCancelledRef.current) return;

      setProgress({
        jobId,
        stage: 'running',
        percent: usedAi ? 48 : 25,
        message: usedAi
          ? isZh
            ? 'AI 脚本就绪，正在调用本地 Blender 构建 3D 场地模型与预设机位…'
            : 'AI script ready. Building 3D venue & cameras in local Blender…'
          : isZh
            ? '正在调用本地 Blender 参数化建筑引擎构建 3D 场地模型…'
            : 'Building 3D venue model with local Blender parametric engine…',
      });

      const result = await bridge.generateVenue3d({
        jobId,
        scope,
        category: venueCategory,
        preset: venuePreset,
        styleMode: venuePreset === 'street' ? 'exterior' : venueStyleMode,
        title: effectiveTitle,
        prompt: venuePrompt.trim() || (isZh ? presetInfo.samplePromptZh : presetInfo.samplePromptEn),
        cameraCount: venueCameraCount,
        pythonCode: aiPythonCode,
        generatedBy: usedAi ? 'ai_blender' : 'template_blender',
        tags: [],
      });

      setVenueHistory((prev) => [result, ...prev.slice(0, 7)]);
      onGeneratedVenue3d?.(result);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const cleanMsg = rawMsg.replace(
        /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i,
        ''
      );
      setErrorText(cleanMsg || rawMsg);
    } finally {
      venueAiRunIdRef.current = null;
      setSubmittingLocal(false);
    }
  };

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
      imageFiles.slice(0, maxRefCount).map(async (absPath) => ({
        absPath,
        thumbUrl: await bridge.readLocalImagePreview(absPath).catch(() => null),
      }))
    );

    onChangeReferences((prev) => {
      const next = [...prev];
      for (const { absPath, thumbUrl } of previews) {
        if (next.length >= maxRefCount) break;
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
              aspectRatio: '16:9',
              isZh,
              promptSettings,
              videoType: effectiveVideoType,
              agentId: effectiveAgentId,
            })
          : buildPortraitTextOptimizeInstruction({
              rawPrompt: original,
              aspectRatio: '16:9',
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
      if (!negativePrompt.trim()) {
        if (isPortraitCategory) {
          setNegativePrompt(
            parsed.negativePrompt
              ? mergeNegativePrompts(parsed.negativePrompt, DEFAULT_PORTRAIT_NEGATIVE_PROMPT)
              : DEFAULT_PORTRAIT_NEGATIVE_PROMPT
          );
        } else if (targetCategory === 'wardrobe' || targetCategory === 'props_wardrobe') {
          setNegativePrompt(
            parsed.negativePrompt
              ? mergeNegativePrompts(parsed.negativePrompt, DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT)
              : DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT
          );
        } else if (parsed.negativePrompt) {
          setNegativePrompt(parsed.negativePrompt);
        }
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
    if (negativeBeforePolish !== null) {
      setNegativePrompt(negativeBeforePolish);
    }
    setPromptBeforePolish(null);
    setNegativeBeforePolish(null);
  };

  const handleUseResultAsReference = (res: GenerateAssetImg2ImgResult): void => {
    const thumbUrl = buildResultMediaUrl(res, activeProjectId);
    onChangeReferences((prev) => {
      if (prev.length >= maxRefCount) {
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
        .replace(
          /\s*[·\-—]\s*(?:正面七分半身|正面胸部以上特写|胸部以上特写|正面面部特写|面部特写|正面全身照?|全身正面（去头）|全身正面|全身背面照?|45°\s*斜侧半身|斜侧半身|定妆主卡|4K三区定妆母版|人物白模(?:\(4K三视图\))?|Clay Model(?:\s*\(4K 3-View\))?|场景素描|Scene Sketch)$/i,
          ''
        )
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
    const jobId = `${isPortraitCategory ? 'ps4k' : 'h3img'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setActiveJobId(jobId);
    setSubmittingLocal(true);
    setErrorText(null);

    const { promptSettings, activeProject } = useAppStore.getState();

    if (isPortraitCategory) {
      const sheetPrompts = buildPortraitSheetPanelPrompts({
        rawPrompt: prompt.trim(),
        referenceCount: payloadRefs.length,
        existingNegativePrompt: negativePrompt.trim(),
        isZh,
        promptSettings,
        videoType: activeProject?.preset ?? 'default',
      });
      const baseTitle = deriveBaseActorTitle();
      setProgress({
        jobId,
        stage: 'queued',
        percent: 4,
        message: isZh
          ? '正在准备 Tela H3-Image 一键生成 4K 16:9 三区定妆母版…'
          : 'Preparing Tela H3-Image 4K 16:9 3-zone casting sheet…',
      });
      try {
        const result = await bridge.generateAssetImg2Img({
          jobId,
          scope,
          workstationId: wsId,
          engine: 'tela',
          category: targetCategory,
          prompt: prompt.trim() || sheetPrompts.closeup.slice(0, 120),
          negativePrompt: sheetPrompts.negative,
          references: payloadRefs,
          aspectRatio: '16:9',
          upscale4k: true,
          portraitSheetMode: true,
          portraitSheetPrompts: sheetPrompts,
          steps: 6,
          title: `${baseTitle} · ${isZh ? '4K三区定妆母版' : '4K 3-Zone Casting Sheet'}`,
          tags: ['定妆母版', '三区4k定妆卡'],
          ...(derivedFrom
            ? {
                conceptMeta: {
                  derivedFromSha256: derivedFrom.sha256,
                  derivedFromTitle: derivedFrom.title,
                  derivedFromRole: derivedFrom.role,
                },
              }
            : {}),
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
      return;
    }

    setProgress({
      jobId,
      stage: 'queued',
      percent: 4,
      message: isZh ? '正在准备 Tela H3-Image 任务…' : 'Preparing Tela H3-Image job…',
    });

    try {
      const effectiveNegative =
        negativePrompt.trim() ||
        (targetCategory === 'wardrobe' || targetCategory === 'props_wardrobe'
          ? DEFAULT_HUMAN_ANATOMY_NEGATIVE_PROMPT
          : '');
      const result = await bridge.generateAssetImg2Img({
        jobId,
        scope,
        workstationId: wsId,
        engine: 'tela',
        category: targetCategory,
        prompt: prompt.trim(),
        negativePrompt: effectiveNegative,
        references: payloadRefs,
        aspectRatio,
        upscale4k,
        steps: 6,
        ...(derivedFrom
          ? {
              title: `${deriveBaseActorTitle()} · ${
                targetCategory === 'blank_scenes'
                  ? isZh
                    ? '空白场景'
                    : 'Blank Scene'
                  : isZh
                    ? '派生资产'
                    : 'Derived Asset'
              }`,
              conceptMeta: {
                derivedFromSha256: derivedFrom.sha256,
                derivedFromTitle: derivedFrom.title,
                derivedFromRole: derivedFrom.role,
              },
            }
          : {}),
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

  const handleCancel = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    if (venueAiRunIdRef.current) {
      venueCancelledRef.current = true;
      await bridge.cancelAgentCliRun(venueAiRunIdRef.current);
      venueAiRunIdRef.current = null;
      setSubmittingLocal(false);
      return;
    }
    const targetTaskId = activeGlobalAssetTask?.taskId ?? activeJobId;
    if (!targetTaskId) return;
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
          {genMode === 'venue3d' ? (
            <Box className="h-4 w-4 text-cyan-400" />
          ) : (
            <Sparkles className="h-4 w-4 text-blue-400" />
          )}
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

      {/* Mode Switch: Image Generation vs 3D Venue Model Generation */}
      <div
        className="shrink-0 border-b px-3.5 py-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#0f131b] p-0.5">
          <button
            type="button"
            onClick={() => setGenMode('image')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-medium transition ${
              genMode === 'image'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>{isZh ? '图片生成' : 'Image Gen'}</span>
          </button>
          <button
            type="button"
            onClick={() => setGenMode('venue3d')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-medium transition ${
              genMode === 'venue3d'
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Box className="h-3.5 w-3.5" />
            <span>{isZh ? '3D 场地模型' : '3D Venue Set'}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Form Body */}
      <div
        className="flex-1 overflow-y-auto p-3.5 space-y-4"
        onScroll={() => setHoveredRef(null)}
      >
        {genMode === 'venue3d' ? (
          <>
            {/* Local Blender Environment Badge */}
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
                blenderStatus?.blenderAvailable
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : blenderStatus && !blenderStatus.blenderAvailable
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-white/10 bg-[#141821] text-slate-300'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {blenderStatus?.blenderAvailable
                    ? isZh
                      ? `本地 ${blenderStatus.blenderVersion || 'Blender'} 已就绪`
                      : `Local ${blenderStatus.blenderVersion || 'Blender'} Ready`
                    : blenderStatus
                      ? isZh
                        ? '未检测到本地 Blender，请先安装'
                        : 'Local Blender not detected'
                      : isZh
                        ? '正在检测本地 Blender…'
                        : 'Checking local Blender…'}
                </span>
              </div>
              <span className="mono shrink-0 rounded bg-black/25 px-1.5 py-0.5 text-[9px]">
                GLB + BLEND
              </span>
            </div>

            {/* Venue Type Presets */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '场地类型' : 'Venue Type'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {VENUE_3D_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectVenuePreset(p.id)}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                      venuePreset === p.id
                        ? 'border-cyan-500/65 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    {isZh ? p.zh : p.en}
                  </button>
                ))}
              </div>
            </div>

            {/* Venue Name */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '场地名称（可选）' : 'Venue Name (Optional)'}
              </label>
              <input
                type="text"
                value={venueTitle}
                onChange={(e) => setVenueTitle(e.target.value)}
                placeholder={
                  isZh
                    ? (VENUE_3D_PRESETS.find((p) => p.id === venuePreset)?.defaultTitleZh ?? '输入场地名称')
                    : (VENUE_3D_PRESETS.find((p) => p.id === venuePreset)?.defaultTitleEn ?? 'Venue name')
                }
                className="w-full rounded-lg border border-white/10 bg-[#0f131b] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>

            {/* Spatial Style Mode */}
            {venuePreset !== 'street' && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  {isZh ? '空间结构形态' : 'Architectural Style'}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVenueStyleMode('cutaway')}
                    className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                      venueStyleMode === 'cutaway'
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <div className="text-xs font-medium">{isZh ? '剖面鸟瞰 (推荐)' : 'Cutaway Maquette'}</div>
                    <div className="text-[10px] text-slate-400">
                      {isZh ? '无顶板俯视全局 · 方便布机位' : 'Open-top floorplan view'}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVenueStyleMode('enclosed')}
                    className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                      venueStyleMode === 'enclosed'
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <div className="text-xs font-medium">{isZh ? '封闭室内' : 'Enclosed Interior'}</div>
                    <div className="text-[10px] text-slate-400">
                      {isZh ? '含完整顶板与全高墙体' : 'Full ceiling & walls'}
                    </div>
                  </button>
                </div>
              </div>
            )}

            {/* Engine Mode: AI + Blender vs Instant Parametric Blender */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '建模方式' : 'Build Pipeline'}
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setVenueUseAi(true)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                    venueUseAi
                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <div className="text-xs font-medium">{isZh ? 'AI + Blender 定制' : 'AI + Blender'}</div>
                  <div className="text-[10px] text-slate-400">
                    {isZh ? 'AI 定制空间脚本 + 自动兜底' : 'Custom AI layout + Blender'}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setVenueUseAi(false)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                    !venueUseAi
                      ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <div className="text-xs font-medium">{isZh ? 'Blender 极速模板' : 'Instant Parametric'}</div>
                  <div className="text-[10px] text-slate-400">
                    {isZh ? '本地秒级出模 · 离线可用' : 'Fast local preset (~2s)'}
                  </div>
                </button>
              </div>
            </div>

            {/* Optional Reference Floorplan / Photo for AI + Blender */}
            {venueUseAi && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-300">
                    {isZh
                      ? `参考户型 / 实景图 (${references.length}/4，可选)`
                      : `Layout Reference (${references.length}/4, Optional)`}
                  </label>
                  <button
                    type="button"
                    disabled={references.length >= 4}
                    onClick={() => void handlePickLocalFiles()}
                    className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 transition hover:bg-[#242a38] disabled:opacity-40"
                  >
                    <Upload className="h-3 w-3 text-cyan-400" />
                    <span>{isZh ? '上传参考图' : 'Upload Ref'}</span>
                  </button>
                </div>
                {references.length > 0 && (
                  <div className="grid grid-cols-4 gap-1.5">
                    {references.slice(0, 4).map((ref) => (
                      <div
                        key={ref.id}
                        className="relative overflow-hidden rounded-lg border border-white/10 bg-[#10141c]"
                      >
                        <div className="aspect-square w-full overflow-hidden">
                          {ref.thumbUrl ? (
                            <img src={ref.thumbUrl} alt={ref.title} className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-500">
                              <FolderOpen className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveReference(ref.id)}
                          className="absolute top-0.5 right-0.5 rounded-full bg-black/65 p-0.5 text-white hover:bg-rose-600"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Venue Description Prompt */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-slate-300">
                  {isZh ? '场地格局与陈设描述' : 'Layout & Furnishing Description'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const p = VENUE_3D_PRESETS.find((x) => x.id === venuePreset);
                    if (p) setVenuePrompt(isZh ? p.samplePromptZh : p.samplePromptEn);
                  }}
                  className="text-[10px] text-cyan-400 hover:underline"
                >
                  {isZh ? '填入示例描述' : 'Fill Sample'}
                </button>
              </div>
              <textarea
                rows={4}
                value={venuePrompt}
                onChange={(e) => setVenuePrompt(e.target.value)}
                placeholder={
                  isZh
                    ? '描述房间分区、核心家具、门窗位置、建筑材质色调与重点拍摄区域（例如：三室一厅原木风公寓，客厅有蓝沙发与电视柜，右侧开放式鼠尾草绿厨房…）'
                    : 'Describe rooms, furnishings, windows, materials & key filming zones...'
                }
                className="w-full resize-none rounded-lg border border-white/10 bg-[#0f131b] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
              />
            </div>

            {/* Preset Camera Count */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '初始预设机位数' : 'Initial Cinema Cameras'}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[4, 6, 8].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setVenueCameraCount(n)}
                    className={`mono rounded-md border py-1 text-[11px] font-medium transition ${
                      venueCameraCount === n
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/10 bg-[#141821] text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    {n} {isZh ? '机位' : 'Cams'}
                  </button>
                ))}
              </div>
            </div>

            {/* Save to Category */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '入库分类' : 'Save to Category'}
              </label>
              <SelectMenu
                value={venueCategory}
                onChange={setVenueCategory}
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

            {/* Recent Generated 3D Venues */}
            {venueHistory.length > 0 && (
              <div className="space-y-2 border-t border-white/8 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">
                    {isZh ? '已生成的 3D 场地' : 'Generated 3D Venues'}
                  </span>
                  <span className="mono text-[10px] text-slate-500">{venueHistory.length}</span>
                </div>
                <div className="space-y-2">
                  {venueHistory.map((item) => {
                    const thumbUrl = buildResultMediaUrl(item, activeProjectId);
                    return (
                      <div
                        key={`${item.jobId}-${item.sha256}`}
                        className="overflow-hidden rounded-xl border border-cyan-500/25 bg-[#10141c]"
                      >
                        {thumbUrl && (
                          <div className="aspect-video w-full overflow-hidden bg-[#ebe9e5]">
                            <img
                              src={thumbUrl}
                              alt={item.title}
                              className="h-full w-full object-cover"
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
                          <div className="mono flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-300">
                              {item.metadata.generatedBy === 'ai_blender' ? 'AI + Blender' : 'Blender 3D'}
                            </span>
                            <span>{item.metadata.cameras.length} {isZh ? '机位' : 'Cams'}</span>
                            <span>·</span>
                            <span>{(item.fileSizeBytes / 1024).toFixed(0)} KB</span>
                            <span>·</span>
                            <span>{(item.durationMs / 1000).toFixed(1)}s</span>
                          </div>
                          {item.usedFallbackTemplate && (
                            <div className="text-[10px] text-amber-300">
                              {isZh
                                ? '注：AI 脚本运行异常，已自动使用参数化建筑引擎完成建模。'
                                : 'Note: AI script failed; built with parametric fallback.'}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenVenue3dPreview?.(item)}
                            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-cyan-500"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>{isZh ? '立即 3D 播放与布置机位' : 'Open 3D Player & Camera Rig'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
        <>
        {derivedFrom && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-[11px] text-emerald-200">
            <span className="truncate">
              {derivedFrom.role === 'scene_sketch'
                ? isZh
                  ? `源自场景素描：${derivedFrom.title}`
                  : `Derived from Sketch: ${derivedFrom.title}`
                : isZh
                  ? `源自人物白模：${derivedFrom.title}`
                  : `Derived from Clay: ${derivedFrom.title}`}
            </span>
            <button
              type="button"
              onClick={() => setDerivedFrom(undefined)}
              title={isZh ? '清除派生标记' : 'Clear lineage'}
              className="shrink-0 rounded p-0.5 text-emerald-300/80 hover:bg-emerald-500/20 hover:text-emerald-100"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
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

        {/* Reference Images */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh
                ? `参考图 (${references.length}/${maxRefCount})`
                : `Reference Images (${references.length}/${maxRefCount})`}
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={references.length >= maxRefCount}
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
                ? `点击左侧资产卡片的「+ 参考」按钮或上传本地图片（1–${maxRefCount} 张）进行图生图/改图；不添加参考图则直接文生图。`
                : `Click "+ Ref" on any asset card or upload local images (1–${maxRefCount}) for img2img/editing; leave empty for text-to-image.`}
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
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isPortraitCategory
                ? isZh
                  ? '描述人物外貌、服装面料与饰品（如：保持图1人脸与发型，身穿图2米白色真丝衬衫与驼色羊毛铅笔裙，左手戴图3金色腕表、珍珠耳坠…）'
                  : 'Describe character, wardrobe & accessories (e.g. Keep face from <image1>, wearing outfit from <image2>, gold watch from <image3>)...'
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

        {/* Aspect Ratio & Resolution (hidden in portrait sheet mode, which is locked to 4K 16:9 3-zone) */}
        {!isPortraitCategory && (
          <>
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
                  <div className="text-xs font-medium">
                    {isZh ? '4K 原生直出' : 'Native 4K'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {isZh ? 'H3-Image 16MP 直出' : 'Direct H3-Image 4K'}
                  </div>
                </button>
              </div>
            </div>
          </>
        )}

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
                          {item.workflowId === 'H3-IMAGE'
                            ? 'Tela H3-Image'
                            : item.workflowId === 'G02'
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
        </>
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
        ) : genMode === 'venue3d' ? (
          <button
            type="button"
            disabled={polishing || (blenderStatus !== null && !blenderStatus.blenderAvailable)}
            onClick={() => void handleGenerateVenue3d()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Box className="h-3.5 w-3.5" />
            <span>
              {venueUseAi
                ? isZh
                  ? 'AI + Blender 生成 3D 场地'
                  : 'Generate 3D Venue (AI + Blender)'
                : isZh
                  ? 'Blender 生成 3D 场地'
                  : 'Generate 3D Venue (Blender)'}
            </span>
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
                : isPortraitCategory
                  ? isZh
                    ? '一键生成定妆照'
                    : 'Generate Casting Portrait'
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
