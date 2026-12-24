import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Shuffle,
  Sparkles,
  Square,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  ASSET_ASPECT_RATIOS,
  type AssetAspectRatio,
  type AssetGenerationProgress,
  type AssetImg2ImgReference,
  type GenerateAssetImg2ImgResult,
  type WorkstationRecord,
} from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import type { CategoryOption } from './AssetLibraryBrowser';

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
    return `airmedia://library/${encodeRelPath(result.relPath)}`;
  }
  if (activeProjectId) {
    return `airmedia://project/${encodeURIComponent(activeProjectId)}/${encodeRelPath(result.relPath)}`;
  }
  return null;
}

function parseTagInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,，、;；]+/)
        .map((t) => t.replace(/^#+/, '').trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

function buildPolishInstruction(
  rawPrompt: string,
  references: SidebarReferenceItem[],
  aspectRatio: AssetAspectRatio,
  isZh: boolean
): string {
  const refList = references
    .map((r, idx) => `图${idx + 1}：${r.title || r.fileName}`)
    .join('\n');

  if (references.length > 0) {
    return [
      '你是资深影视摄影指导与 Qwen-Image 2.1 参考图生图提示词专家。请将用户的简短描述润色为精准、具象、电影感的参考图生图提示词。',
      '',
      '当前参考图列表：',
      refList,
      `目标画幅：${aspectRatio}`,
      '',
      '要求：',
      `1. 必须使用「图1」至「图${references.length}」明确指代对应参考图，严禁捏造不存在的图片编号。`,
      '2. 清晰写明「需要保持不变的特征」（如人物面部特征、发型、服装或原有空间构图）与「需要变化的内容」（如光线方向、环境氛围、材质细节、景别与色调）。',
      '3. 语言自然克制、画面感强，不要堆砌“8k、杰作、超高清”等无效标签词。',
      `4. 输出语言与用户输入保持一致（默认${isZh ? '简体中文' : '英文'}），字数控制在 60–220 字。`,
      '5. 只输出最终润色后的提示词正文，不要输出任何解释、标题、引号或 Markdown 代码块。',
      '',
      '用户原始提示词：',
      rawPrompt.trim(),
    ].join('\n');
  }

  return [
    '你是资深影视摄影指导与 Qwen-Image 2.1 文生图提示词专家。请将用户的简短意图润色为画面具象、电影感强的文生图提示词。',
    '',
    `目标画幅：${aspectRatio}`,
    '',
    '要求：',
    '1. 补全主体细节、景别与构图、光线方向与质感、材质纹理、环境层次与电影色彩氛围。',
    '2. 语言自然克制、逻辑连贯，不要堆砌“8k、杰作、超高清、最佳画质”等无效标签词。',
    `3. 输出语言与用户输入保持一致（默认${isZh ? '简体中文' : '英文'}），字数控制在 60–220 字。`,
    '4. 只输出最终润色后的提示词正文，不要输出任何解释、标题、引号或 Markdown 代码块。',
    '',
    '用户原始提示词：',
    rawPrompt.trim(),
  ].join('\n');
}

function extractPolishedPrompt(rawOutput: string): string {
  let text = rawOutput.trim();
  const fenced = text.match(/^```(?:[a-zA-Z0-9_-]+)?\s*\n([\s\S]*?)\n```$/);
  if (fenced) {
    text = fenced[1].trim();
  }
  text = text
    .replace(/^(?:优化后的提示词|润色后的提示词|提示词|Polished Prompt|Prompt)\s*[:：]\s*/i, '')
    .trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('“') && text.endsWith('”')) ||
    (text.startsWith('「') && text.endsWith('」'))
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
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
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [showNegative, setShowNegative] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<AssetAspectRatio>('16:9');
  const [upscale4k, setUpscale4k] = useState<boolean>(false);
  const [steps, setSteps] = useState<number>(30);
  const [seedInput, setSeedInput] = useState<string>('');
  const [customTitle, setCustomTitle] = useState<string>('');
  const [tagsInput, setTagsInput] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Execution state
  const [generating, setGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<AssetGenerationProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [history, setHistory] = useState<GenerateAssetImg2ImgResult[]>([]);

  // AI prompt polish state
  const [polishing, setPolishing] = useState(false);
  const [polishRunId, setPolishRunId] = useState<string | null>(null);
  const [promptBeforePolish, setPromptBeforePolish] = useState<string | null>(null);

  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  // Sync default category when user changes sidebar category filter (only if valid)
  useEffect(() => {
    if (categories.some((c) => c.id === defaultCategory)) {
      setTargetCategory(defaultCategory);
    }
  }, [defaultCategory, categories]);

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
    onChangeReferences((prev) => {
      const next = [...prev];
      for (const absPath of imageFiles) {
        if (next.length >= 6) break;
        if (next.some((r) => r.kind === 'local_file' && r.absPath === absPath)) continue;
        const fileName = absPath.split(/[\\/]/).pop() ?? absPath;
        next.push({
          id: `local:${absPath}`,
          kind: 'local_file',
          absPath,
          title: fileName.replace(/\.[^.]+$/, ''),
          fileName,
          thumbUrl: null,
        });
      }
      return next;
    });
  };

  const handleRemoveReference = (id: string): void => {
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

  const handleRandomizeSeed = (): void => {
    const randomSeed = Math.floor(Math.random() * 2_147_483_647) + 1;
    setSeedInput(String(randomSeed));
  };

  const handlePolishPrompt = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;

    if (polishing && polishRunId) {
      await bridge.cancelAgentCliRun(polishRunId);
      setPolishing(false);
      setPolishRunId(null);
      return;
    }

    const original = prompt.trim();
    if (!original) {
      setErrorText(
        isZh ? '请先输入简短提示词后再使用 AI 润色。' : 'Enter a brief prompt first before polishing.'
      );
      return;
    }

    const runId = `polish-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setPolishing(true);
    setPolishRunId(runId);
    setErrorText(null);

    try {
      const instruction = buildPolishInstruction(original, references, aspectRatio, isZh);
      const res = await bridge.runAgentCliTask({
        runId,
        prompt: instruction,
        timeoutSec: 60,
      });
      if (res.cancelled) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? 'AI 润色失败，请检查「设置 → Agent」中的默认 Agent 配置。'
              : 'AI polish failed. Check your default Agent in Settings → Agents.')
        );
      }
      const polished = extractPolishedPrompt(res.stdout);
      if (!polished) {
        throw new Error(isZh ? 'Agent 未返回有效的润色提示词。' : 'Agent returned empty output.');
      }
      setPromptBeforePolish(prompt);
      setPrompt(polished);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setPolishing(false);
      setPolishRunId(null);
    }
  };

  const handleUndoPolish = (): void => {
    if (promptBeforePolish === null) return;
    setPrompt(promptBeforePolish);
    setPromptBeforePolish(null);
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

  const handleGenerate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating) return;

    if (!prompt.trim()) {
      setErrorText(isZh ? '请输入生图提示词。' : 'Please enter a prompt.');
      return;
    }
    if (!selectedWorkstationId) {
      setErrorText(
        isZh
          ? '未配置可用的远程算力节点，请先前往设置添加 ComfyUI 节点。'
          : 'No enabled workstation found. Please add a ComfyUI workstation in Settings.'
      );
      return;
    }

    const parsedSeed =
      seedInput.trim() === ''
        ? null
        : Number.isFinite(Number(seedInput.trim()))
          ? Math.trunc(Number(seedInput.trim()))
          : null;

    const payloadRefs: AssetImg2ImgReference[] = references.map((r) => {
      if (r.kind === 'local_file') {
        return { kind: 'local_file', absPath: r.absPath!, fileName: r.fileName };
      }
      return { kind: r.kind, relPath: r.relPath!, fileName: r.fileName };
    });

    const jobId = `${activeWorkflowId.toLowerCase()}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setActiveJobId(jobId);
    setGenerating(true);
    setErrorText(null);
    setProgress({
      jobId,
      stage: 'queued',
      percent: 4,
      message: isZh
        ? `正在准备 ${activeWorkflowId} ${activeWorkflowId === 'G02' ? '图生图' : '文生图'}任务…`
        : `Preparing ${activeWorkflowId} job…`,
    });

    try {
      const result = await bridge.generateAssetImg2Img({
        jobId,
        scope,
        workstationId: selectedWorkstationId,
        category: targetCategory,
        prompt: prompt.trim(),
        negativePrompt: negativePrompt.trim(),
        references: payloadRefs,
        aspectRatio,
        upscale4k,
        steps: Math.max(1, Math.min(60, Math.round(steps) || 30)),
        seed: parsedSeed,
        title: customTitle.trim() || undefined,
        tags: parseTagInput(tagsInput),
      });
      setHistory((prev) => [result, ...prev.slice(0, 9)]);
      onGenerated(result);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleCancel = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeJobId) return;
    await bridge.cancelAssetGeneration(activeJobId);
  };

  const canSubmit =
    !generating &&
    prompt.trim().length > 0 &&
    Boolean(selectedWorkstationId);

  return (
    <aside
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
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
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
            <div className="grid grid-cols-3 gap-2">
              {references.map((ref, idx) => (
                <div
                  key={ref.id}
                  className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#10141c]"
                >
                  <div className="aspect-square w-full overflow-hidden">
                    {ref.thumbUrl ? (
                      <img
                        src={ref.thumbUrl}
                        alt={ref.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-1.5 text-center text-slate-400">
                        <FolderOpen className="h-5 w-5 text-blue-400/80" />
                        <span className="line-clamp-2 break-all text-[9px]">{ref.fileName}</span>
                      </div>
                    )}
                  </div>
                  <span className="absolute top-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-blue-300 backdrop-blur">
                    {isZh ? `图${idx + 1}` : `#${idx + 1}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveReference(ref.id)}
                    title={isZh ? '移除参考图' : 'Remove reference'}
                    className="absolute top-1 right-1 rounded-full bg-black/70 p-0.5 text-slate-300 opacity-85 transition hover:bg-rose-600 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                  <div className="truncate bg-black/65 px-1.5 py-0.5 text-[9px] text-slate-300">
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
                disabled={generating || (!polishing && !prompt.trim())}
                onClick={() => void handlePolishPrompt()}
                title={
                  polishing
                    ? isZh
                      ? '点击取消 AI 润色'
                      : 'Click to cancel AI polish'
                    : isZh
                      ? '使用默认 Agent 润色提示词'
                      : 'Polish prompt with default Agent'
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
                    <span>{isZh ? '润色中…' : 'Polishing…'}</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3 w-3" />
                    <span>{isZh ? 'AI 润色' : 'AI Polish'}</span>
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
              isZh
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
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-300">
            {isZh ? '输出画幅' : 'Aspect Ratio'}
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {ASSET_ASPECT_RATIOS.map((ratio) => (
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
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-300">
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
        <div className="space-y-1.5">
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

        {/* Advanced Options */}
        <div className="space-y-2 border-t border-white/8 pt-2">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between text-[11px] font-medium text-slate-400 hover:text-slate-200"
          >
            <span>{isZh ? '高级参数与元信息' : 'Advanced & Metadata'}</span>
            {showAdvanced ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          {showAdvanced && (
            <div className="space-y-2.5 pt-1">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400">
                    {isZh ? '采样步数 (Steps)' : 'Steps'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={steps}
                    onChange={(e) => setSteps(Number(e.target.value) || 30)}
                    className="mono w-full rounded-md border border-white/10 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500/60 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400">
                    {isZh ? '种子 (留空随机)' : 'Seed (blank = random)'}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder={isZh ? '随机' : 'Random'}
                      className="mono w-full rounded-md border border-white/10 bg-[#0f131b] px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleRandomizeSeed}
                      title={isZh ? '随机种子' : 'Randomize Seed'}
                      className="rounded-md border border-white/10 bg-[#1d222e] p-1.5 text-slate-300 hover:bg-[#242a38]"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-slate-400">
                  {isZh ? '资产标题（可选）' : 'Asset Title (Optional)'}
                </label>
                <input
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder={isZh ? '留空将按提示词自动命名' : 'Auto-named from prompt if empty'}
                  className="w-full rounded-md border border-white/10 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-slate-400">
                  {isZh ? '附加标签（空格或逗号分隔）' : 'Extra Tags'}
                </label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder={isZh ? '例如：女主 夜景 电影感' : 'e.g. hero, night, cinematic'}
                  className="w-full rounded-md border border-white/10 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Error Display */}
        {errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] leading-relaxed text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="break-words">{errorText}</span>
          </div>
        )}

        {/* Active Progress */}
        {generating && progress && (
          <div className="space-y-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-blue-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                <span>{progress.message}</span>
              </span>
              <span className="mono text-[10px] text-blue-300">{progress.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
              <div
                className="h-full rounded-full bg-blue-500 transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              />
            </div>
          </div>
        )}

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
                          {item.workflowId}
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

      {/* Bottom Sticky Action Bar */}
      <div
        className="shrink-0 border-t p-3.5"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-surface)' }}
      >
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
            disabled={!canSubmit}
            onClick={() => void handleGenerate()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '开始生成' : 'Generate'}</span>
          </button>
        )}
      </div>
    </aside>
  );
}
