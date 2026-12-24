import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Shuffle,
  Sparkles,
  Square,
  Upload,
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

export interface LibraryImageOption {
  key: string;
  kind: 'global' | 'project';
  relPath: string;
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
  libraryImages: LibraryImageOption[];
  references: SidebarReferenceItem[];
  onChangeReferences: React.Dispatch<React.SetStateAction<SidebarReferenceItem[]>>;
  onClose: () => void;
  onGenerated: (result: GenerateAssetImg2ImgResult) => void;
}

type GenerationMode = 'img2img' | 'txt2img';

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

export function AssetGenerationSidebar({
  scope,
  isZh,
  categories,
  defaultCategory,
  activeProjectId,
  libraryImages,
  references,
  onChangeReferences,
  onClose,
  onGenerated,
}: AssetGenerationSidebarProps): React.JSX.Element {
  const [mode] = useState<GenerationMode>('img2img');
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

  // Library reference picker state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  // Execution state
  const [generating, setGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<AssetGenerationProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [history, setHistory] = useState<GenerateAssetImg2ImgResult[]>([]);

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

  const filteredLibraryImages = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return libraryImages;
    return libraryImages.filter(
      (img) =>
        img.title.toLowerCase().includes(q) || img.fileName.toLowerCase().includes(q)
    );
  }, [libraryImages, pickerSearch]);

  const handleAddLibraryReference = (img: LibraryImageOption): void => {
    onChangeReferences((prev) => {
      if (prev.length >= 6) return prev;
      if (prev.some((r) => r.kind === img.kind && r.relPath === img.relPath)) return prev;
      return [
        ...prev,
        {
          id: `${img.kind}:${img.relPath}`,
          kind: img.kind,
          relPath: img.relPath,
          title: img.title,
          fileName: img.fileName,
          thumbUrl: img.thumbUrl,
        },
      ];
    });
  };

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
          <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">
            Qwen-Image 2.1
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

      {/* Mode Indicator Bar */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 border-b px-3.5 py-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${
              mode === 'img2img' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>
              {activeWorkflowId === 'G02'
                ? isZh
                  ? 'G02 · 参考图生图'
                  : 'G02 · Image-to-Image'
                : isZh
                  ? 'G01 · 文生图'
                  : 'G01 · Text-to-Image'}
            </span>
          </span>
        </div>
        <span className="text-[10px] text-slate-400">
          {activeWorkflowId === 'G02'
            ? isZh
              ? '已选参考图 · 自动走 G02'
              : 'Refs added · Auto G02'
            : isZh
              ? '无参考图 · 自动走 G01'
              : 'No refs · Auto G01'}
        </span>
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
                onClick={() => setPickerOpen((v) => !v)}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 transition hover:bg-[#242a38] disabled:opacity-40"
              >
                <ImageIcon className="h-3 w-3 text-blue-400" />
                <span>{isZh ? '从资产库选' : 'From Library'}</span>
              </button>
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
                ? '不添加参考图将自动使用 G01 文生图；添加 1–6 张参考图（或点击左侧卡片「+ 参考」）将自动切换为 G02 参考图生图。'
                : 'No references → G01 text-to-image; add 1–6 references → G02 image-to-image.'}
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

          {/* Inline Library Image Picker */}
          {pickerOpen && (
            <div
              className="rounded-xl border p-2.5 space-y-2"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={isZh ? '搜索资产库图片…' : 'Search library images…'}
                  className="w-full rounded-md border border-white/10 bg-[#0f131b] px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="rounded p-1 text-slate-400 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {filteredLibraryImages.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-slate-500">
                  {isZh ? '当前资产库暂无可选图片' : 'No images available in library'}
                </div>
              ) : (
                <div className="grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto pr-0.5">
                  {filteredLibraryImages.slice(0, 30).map((img) => {
                    const selected = references.some(
                      (r) => r.kind === img.kind && r.relPath === img.relPath
                    );
                    return (
                      <button
                        key={img.key}
                        type="button"
                        disabled={selected || references.length >= 6}
                        onClick={() => handleAddLibraryReference(img)}
                        className={`relative overflow-hidden rounded-md border text-left transition ${
                          selected
                            ? 'border-blue-500/70 opacity-50'
                            : 'border-white/10 hover:border-blue-400/60'
                        }`}
                      >
                        <div className="aspect-square w-full bg-[#0c1017]">
                          {img.thumbUrl ? (
                            <img
                              src={img.thumbUrl}
                              alt={img.title}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-500">
                              <ImageIcon className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="truncate bg-black/70 px-1 py-0.5 text-[9px] text-slate-200">
                          {img.title}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Prompt */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh ? '图生图提示词' : 'Prompt'}
            </label>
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
          </div>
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
