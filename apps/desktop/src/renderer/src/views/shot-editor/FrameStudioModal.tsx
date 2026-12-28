import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FolderOpen,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  type AssetAspectRatio,
  type AssetGenerationProgress,
  type AssetImg2ImgReference,
  type GenerateAssetImg2ImgResult,
  type ImageGenerationEngine,
  type ProjectAssetRecord,
  type ShotReferenceAsset,
  type WorkstationRecord,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { SelectMenu } from '../../components/SelectMenu';
import { toThumbUrl } from '../../utils/mediaUrl';

export type FrameStudioTarget = 'start' | 'end';
export type FrameStudioIntent = 'create' | 'edit' | 'derive_end';

interface FrameRefItem {
  id: string;
  kind: 'global' | 'project' | 'local_file';
  relPath?: string;
  absPath?: string;
  title: string;
  fileName: string;
  thumbUrl: string | null;
}

export interface FrameStudioModalProps {
  open: boolean;
  target: FrameStudioTarget;
  intent: FrameStudioIntent;
  isZh: boolean;
  projectId: string | null;
  shotLabel: string;
  shotTitle: string;
  shotPrompt: string;
  defaultAspectRatio?: AssetAspectRatio;
  /** Existing bound start/end frames on this shot (used for editing or deriving end from start). */
  startFrameRelPath: string | null;
  startFrameSource: 'local' | 'global_link';
  endFrameRelPath: string | null;
  endFrameSource: 'local' | 'global_link';
  /** Shot reference images (characters / locations / props) to prefill for start-frame drawing. */
  shotReferences: ShotReferenceAsset[];
  /** All project image assets for quick inline adding. */
  projectAssets: ProjectAssetRecord[];
  onClose: () => void;
  /** Called when user applies a generated frame to bind it directly as start/end frame. */
  onApplyFrame: (result: GenerateAssetImg2ImgResult, target: FrameStudioTarget) => Promise<void>;
}

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function makeMediaUrl(
  kind: 'global' | 'project',
  relPath: string,
  projectId: string | null,
  sha256?: string
): string | null {
  if (kind === 'global') {
    return toThumbUrl(`airmedia://library/${encodeRelPath(relPath)}`, sha256);
  }
  if (!projectId) return null;
  return toThumbUrl(
    `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`,
    sha256
  );
}

const QUICK_EDIT_CHIPS = [
  {
    zh: '自然胶片肤质',
    en: 'Natural 35mm skin',
    textZh: '，35mm电影胶片实拍质感，自然未修图皮肤毛孔与柔和微阴影，蓬松自然碎发，浅景深自然散景，无塑料感与过度锐化',
    textEn: ', candid 35mm cinema film photography, natural unretouched matte skin pores, airy loose hair strands, natural shallow depth of field, zero plastic sheen',
  },
  {
    zh: '推进至中近景',
    en: 'Push to MCU',
    textZh: '保持图1的环境、光影与人物外貌服装完全一致，机位平滑推进至中近景，人物神态自然松弛',
    textEn: 'Keep the exact setting, lighting, and characters from <Picture 1>, push camera closer into a relaxed medium close-up',
  },
  {
    zh: '改动作与朝向',
    en: 'Change pose/gaze',
    textZh: '保持图1的场景、人物五官、发型与服饰完全一致，调整人物姿态与视线朝向：',
    textEn: 'Preserve the exact scene, facial identity, hair, and wardrobe from <Picture 1>, updating only the pose and gaze: ',
  },
];

export function FrameStudioModal({
  open,
  target,
  intent,
  isZh,
  projectId,
  shotLabel,
  shotTitle,
  shotPrompt,
  defaultAspectRatio = '16:9',
  startFrameRelPath,
  startFrameSource,
  endFrameRelPath,
  endFrameSource,
  shotReferences,
  projectAssets,
  onClose,
  onApplyFrame,
}: FrameStudioModalProps): React.JSX.Element | null {
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWsId, setSelectedWsId] = useState('');
  const [engine, setEngine] = useState<ImageGenerationEngine>('tela');
  const [aspectRatio, setAspectRatio] = useState<AssetAspectRatio>(defaultAspectRatio);
  const [upscale4k, setUpscale4k] = useState(false);
  const [refs, setRefs] = useState<FrameRefItem[]>([]);
  const [prompt, setPrompt] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  const [generating, setGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<AssetGenerationProgress | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [history, setHistory] = useState<GenerateAssetImg2ImgResult[]>([]);
  const [selectedResult, setSelectedResult] = useState<GenerateAssetImg2ImgResult | null>(null);
  const [applying, setApplying] = useState(false);

  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const maxRefs = engine === 'tela' ? 9 : 6;

  // Load enabled workstations when modal opens
  useEffect(() => {
    if (!open || !window.airDirector) return;
    void window.airDirector
      .listWorkstations()
      .then((list) => {
        const enabled = list.filter((w) => w.enabled);
        setWorkstations(enabled);
        setSelectedWsId((prev) => {
          if (prev && enabled.some((w) => w.id === prev)) return prev;
          return (enabled.find((w) => w.isDefault) ?? enabled[0])?.id ?? '';
        });
      })
      .catch(() => {});
  }, [open]);

  // Seed initial references and starter prompt each time the modal opens
  useEffect(() => {
    if (!open) return;
    setErrorText(null);
    setProgress(null);
    setShowPicker(false);
    setPickerSearch('');
    setAspectRatio(defaultAspectRatio);
    setEngine('tela');

    const initialRefs: FrameRefItem[] = [];
    const pushFrameRef = (relPath: string, source: 'local' | 'global_link', label: string): void => {
      const kind: 'global' | 'project' = source === 'global_link' ? 'global' : 'project';
      const id = `${kind}:${relPath}`;
      if (initialRefs.some((r) => r.id === id)) return;
      initialRefs.push({
        id,
        kind,
        relPath,
        title: label,
        fileName: relPath.split('/').pop() ?? label,
        thumbUrl: makeMediaUrl(kind, relPath, projectId),
      });
    };

    if (intent === 'edit') {
      if (target === 'start' && startFrameRelPath) {
        pushFrameRef(startFrameRelPath, startFrameSource, isZh ? '当前首帧' : 'Current Start Frame');
      } else if (target === 'end' && endFrameRelPath) {
        pushFrameRef(endFrameRelPath, endFrameSource, isZh ? '当前尾帧' : 'Current End Frame');
      }
      setPrompt(
        isZh
          ? '保持图1的场景布局、光影色温与人物面部特征完全一致，仅按以下要求局部微调：'
          : 'Keep the exact scene, lighting, and character identity from <Picture 1>, modifying only: '
      );
    } else if (intent === 'derive_end' && startFrameRelPath) {
      pushFrameRef(startFrameRelPath, startFrameSource, isZh ? '本镜首帧' : 'Shot Start Frame');
      setPrompt(
        isZh
          ? '保持图1的室内空间、光线、镜头质感与人物外貌服饰完全一致，绘制本镜头的结束画面（尾帧）：'
          : 'Keep the exact room, lighting, film look, and characters from <Picture 1>, rendering the closing end-frame state: '
      );
    } else {
      // Fresh start/end frame creation: prefill bound shot image references
      for (const sr of shotReferences) {
        if (!IMAGE_EXT_REGEX.test(sr.relPath)) continue;
        if (initialRefs.length >= 6) break;
        const kind: 'global' | 'project' = sr.source === 'global_link' ? 'global' : 'project';
        initialRefs.push({
          id: `${kind}:${sr.relPath}`,
          kind,
          relPath: sr.relPath,
          title: sr.title,
          fileName: sr.relPath.split('/').pop() ?? sr.title,
          thumbUrl: makeMediaUrl(kind, sr.relPath, projectId, sr.sha256),
        });
      }
      const cleanShotSummary = shotPrompt
        .replace(/@\{\{[^|}]+\|([^}]+)\}\}/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 260);
      setPrompt(
        cleanShotSummary
          ? isZh
            ? `${cleanShotSummary}\n35mm电影胶片实拍质感，自然未修图皮肤毛孔与蓬松碎发，柔和环境窗光，电影浅景深。`
            : `${cleanShotSummary}\nCandid 35mm cinema still frame, natural unretouched skin pores, airy loose hair strands, soft ambient daylight, shallow optical depth of field.`
          : isZh
            ? `${shotTitle || '电影实拍镜头画面'}，35mm电影胶片实拍质感，自然皮肤毛孔与柔光影调。`
            : `${shotTitle || 'Cinematic live-action still frame'}, 35mm film photography, natural unretouched skin texture, soft diffused lighting.`
      );
    }

    setRefs(initialRefs);
  }, [
    open,
    target,
    intent,
    defaultAspectRatio,
    projectId,
    startFrameRelPath,
    startFrameSource,
    endFrameRelPath,
    endFrameSource,
    shotReferences,
    shotPrompt,
    shotTitle,
    isZh,
  ]);

  // Listen for live generation progress
  useEffect(() => {
    if (!open || !window.airDirector) return;
    return window.airDirector.onAssetGenerationProgress((ev) => {
      if (activeJobId && ev.jobId !== activeJobId) return;
      setProgress(ev);
    });
  }, [open, activeJobId]);

  const imageProjectAssets = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return projectAssets
      .filter((a) => IMAGE_EXT_REGEX.test(a.relPath))
      .filter(
        (a) =>
          !q ||
          a.title.toLowerCase().includes(q) ||
          a.fileName.toLowerCase().includes(q) ||
          a.tags.some((t) => t.toLowerCase().includes(q))
      );
  }, [projectAssets, pickerSearch]);

  const insertText = (snippet: string): void => {
    const el = promptRef.current;
    if (!el) {
      setPrompt((p) => (p ? `${p}${snippet}` : snippet));
      return;
    }
    const s = el.selectionStart ?? prompt.length;
    const e = el.selectionEnd ?? prompt.length;
    const next = `${prompt.slice(0, s)}${snippet}${prompt.slice(e)}`;
    setPrompt(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = s + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleAddProjectAsset = (asset: ProjectAssetRecord): void => {
    const kind: 'global' | 'project' = asset.source === 'global_link' ? 'global' : 'project';
    const id = `${kind}:${asset.relPath}`;
    setRefs((prev) => {
      if (prev.length >= maxRefs || prev.some((r) => r.id === id)) return prev;
      return [
        ...prev,
        {
          id,
          kind,
          relPath: asset.relPath,
          title: asset.title,
          fileName: asset.fileName,
          thumbUrl: makeMediaUrl(kind, asset.relPath, projectId, asset.sha256),
        },
      ];
    });
  };

  const handlePickLocalFiles = async (): Promise<void> => {
    if (!window.airDirector) return;
    const files = (await window.airDirector.selectFiles()).filter((f) => IMAGE_EXT_REGEX.test(f));
    if (files.length === 0) return;
    const previews = await Promise.all(
      files.slice(0, maxRefs).map(async (absPath) => ({
        absPath,
        thumbUrl: await window.airDirector!.readLocalImagePreview(absPath).catch(() => null),
      }))
    );
    setRefs((prev) => {
      const next = [...prev];
      for (const { absPath, thumbUrl } of previews) {
        if (next.length >= maxRefs) break;
        const id = `local:${absPath}`;
        if (next.some((r) => r.id === id)) continue;
        const fileName = absPath.split(/[\\/]/).pop() ?? absPath;
        next.push({
          id,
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

  const handleUseResultAsPrimaryRef = (res: GenerateAssetImg2ImgResult): void => {
    const thumbUrl = makeMediaUrl(res.scope, res.relPath, projectId, res.sha256);
    const primary: FrameRefItem = {
      id: `${res.scope}:${res.relPath}`,
      kind: res.scope,
      relPath: res.relPath,
      title: res.title,
      fileName: res.fileName,
      thumbUrl,
    };
    setRefs((prev) => [primary, ...prev.filter((r) => r.id !== primary.id).slice(0, maxRefs - 1)]);
    setPrompt(
      isZh
        ? '保持图1的场景、人物外貌与光影质感一致，按以下要求继续改图微调：'
        : 'Keep the exact scene, character identity, and lighting from <Picture 1>, refining only: '
    );
  };

  const handleGenerate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || generating) return;
    if (!prompt.trim()) {
      setErrorText(isZh ? '请输入首尾帧绘制或改图提示词。' : 'Please enter a prompt.');
      return;
    }
    const wsId = selectedWsId || workstations[0]?.id;
    if (!wsId) {
      setErrorText(
        isZh
          ? '未配置可用的远程算力节点，请先在「设置 → 算力工作站」中启用节点。'
          : 'No enabled remote workstation found.'
      );
      return;
    }

    const jobId = `frame-${target}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setActiveJobId(jobId);
    setGenerating(true);
    setErrorText(null);
    setProgress({
      jobId,
      stage: 'queued',
      percent: 4,
      message:
        engine === 'tela'
          ? isZh
            ? '正在准备 Tela H3-Image 首尾帧绘制…'
            : 'Preparing Tela H3-Image render…'
          : isZh
            ? '正在准备 ComfyUI Qwen 2.1 绘制…'
            : 'Preparing ComfyUI Qwen 2.1 render…',
    });

    const payloadRefs: AssetImg2ImgReference[] = refs.slice(0, maxRefs).map((r) =>
      r.kind === 'local_file'
        ? { kind: 'local_file', absPath: r.absPath!, fileName: r.fileName }
        : { kind: r.kind, relPath: r.relPath!, fileName: r.fileName }
    );

    const frameRoleZh = target === 'start' ? '首帧' : '尾帧';
    const frameRoleEn = target === 'start' ? 'Start Frame' : 'End Frame';

    try {
      const res = await bridge.generateAssetImg2Img({
        jobId,
        scope: 'project',
        workstationId: wsId,
        engine,
        category: 'camera_designs',
        prompt: prompt.trim(),
        references: payloadRefs,
        aspectRatio,
        upscale4k,
        ...(engine === 'tela' ? { steps: 6 } : { steps: 30 }),
        title: `${shotLabel} · ${isZh ? frameRoleZh : frameRoleEn}${intent === 'edit' ? (isZh ? '（改图）' : ' (Edit)') : ''}`,
        tags: [target === 'start' ? '首帧' : '尾帧', engine === 'tela' ? 'h3-image' : 'qwen21'],
      });
      setHistory((prev) => [res, ...prev.slice(0, 7)]);
      setSelectedResult(res);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const clean = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
      setErrorText(clean || raw);
    } finally {
      setGenerating(false);
    }
  };

  const handleCancel = async (): Promise<void> => {
    if (!window.airDirector || !activeJobId) return;
    await window.airDirector.cancelTask(activeJobId);
  };

  const handleApplySelected = async (): Promise<void> => {
    if (!selectedResult || applying) return;
    setApplying(true);
    try {
      await onApplyFrame(selectedResult, target);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const modalTitle =
    intent === 'edit'
      ? target === 'start'
        ? isZh
          ? '首帧改图微调'
          : 'Edit Start Frame'
        : isZh
          ? '尾帧改图微调'
          : 'Edit End Frame'
      : intent === 'derive_end'
        ? isZh
          ? '基于首帧改图生成尾帧'
          : 'Derive End Frame from Start Frame'
        : target === 'start'
          ? isZh
            ? '绘制首帧 (Start Frame)'
            : 'Draw Start Frame'
          : isZh
            ? '绘制尾帧 (End Frame)'
            : 'Draw End Frame';

  const selectedPreviewUrl = selectedResult
    ? makeMediaUrl(selectedResult.scope, selectedResult.relPath, projectId, selectedResult.sha256)
    : null;

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeDisabled={generating || applying}
      icon={<Wand2 className="h-4 w-4 text-blue-400" />}
      title={modalTitle}
      subtitle={`${shotLabel}${shotTitle ? ` · ${shotTitle}` : ''}`}
      badge={
        <span className="mono rounded-full border border-blue-500/35 bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
          {engine === 'tela' ? 'Tela · H3-Image (6-Step)' : 'ComfyUI · Qwen 2.1'}
        </span>
      }
      panelClassName="max-w-5xl max-h-[88vh] flex flex-col"
      bodyClassName="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-[1.05fr_1fr]"
    >
      {/* Left: Controls & Reference Inputs */}
      <div className="flex flex-col gap-3.5 overflow-y-auto border-b border-white/10 p-4 lg:border-b-0 lg:border-r">
        {/* Engine + Workstation + Resolution Row */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={generating}
            onClick={() => setEngine('tela')}
            className={`rounded-xl border px-3 py-2 text-left transition ${
              engine === 'tela'
                ? 'border-blue-500/60 bg-blue-500/15 text-blue-100'
                : 'border-white/10 bg-[#11151e] text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="text-xs font-semibold">Tela · H3-Image</div>
            <div className="mt-0.5 text-[10px] text-slate-400">
              {isZh ? '6步极速 · 多图融合/改图 · 共享32B编码器' : '6-step fast · Edit / Shared 32B TE'}
            </div>
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => setEngine('comfyui')}
            className={`rounded-xl border px-3 py-2 text-left transition ${
              engine === 'comfyui'
                ? 'border-blue-500/60 bg-blue-500/15 text-blue-100'
                : 'border-white/10 bg-[#11151e] text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="text-xs font-semibold">ComfyUI · Qwen 2.1</div>
            <div className="mt-0.5 text-[10px] text-slate-400">
              {isZh ? '内置胶片 LoRA · 适合从零构图' : 'Built-in Film LoRA · Ground-up stills'}
            </div>
          </button>
        </div>

        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <div className="space-y-1">
            <label className="text-[10px] font-medium text-slate-400">
              {isZh ? '算力节点' : 'Workstation'}
            </label>
            <SelectMenu
              value={selectedWsId}
              onChange={setSelectedWsId}
              className="block w-full"
              triggerClassName="w-full justify-between rounded-lg border border-white/10 bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-100"
              options={workstations.map((w) => ({
                value: w.id,
                label: `${w.name}${w.gpuModel ? ` · ${w.gpuModel}` : ''}`,
              }))}
            />
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0f131b] p-0.5">
            <button
              type="button"
              disabled={generating}
              onClick={() => setUpscale4k(false)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                !upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              1080p / 2K
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => setUpscale4k(true)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                upscale4k ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {engine === 'tela' ? (isZh ? '原生 4K' : 'Native 4K') : '4K'}
            </button>
          </div>
        </div>

        {/* Reference Images */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              {isZh ? `参考图 (${refs.length}/${maxRefs})` : `References (${refs.length}/${maxRefs})`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={generating || refs.length >= maxRefs}
                onClick={() => setShowPicker((v) => !v)}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-1 text-[10px] text-slate-200 hover:bg-[#23293a] disabled:opacity-40"
              >
                <FolderOpen className="h-3 w-3 text-blue-400" />
                <span>{isZh ? '从资产库添加' : 'From Library'}</span>
              </button>
              <button
                type="button"
                disabled={generating || refs.length >= maxRefs}
                onClick={() => void handlePickLocalFiles()}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a1f2b] px-2 py-1 text-[10px] text-slate-200 hover:bg-[#23293a] disabled:opacity-40"
              >
                <Upload className="h-3 w-3 text-emerald-400" />
                <span>{isZh ? '本地图片' : 'Local'}</span>
              </button>
            </div>
          </div>

          {refs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/15 bg-black/15 px-3 py-3 text-center text-[11px] text-slate-500">
              {isZh
                ? '可不选参考图直接文生图，或添加首帧 / 角色定妆 / 场景图作为 图1..图N 进行融合与改图。'
                : 'Leave empty for text-to-image, or add start frame / character / scene references as <Picture 1..N>.'}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {refs.map((r, idx) => (
                <div
                  key={r.id}
                  className="group relative overflow-hidden rounded-lg border border-white/10 bg-[#0d1017]"
                >
                  <div className="aspect-video w-full bg-black/30">
                    {r.thumbUrl ? (
                      <img src={r.thumbUrl} alt={r.title} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-slate-600">
                        <ImagePlus className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <span className="mono absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-blue-200">
                    {isZh ? `图${idx + 1}` : `P${idx + 1}`}
                  </span>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => setRefs((prev) => prev.filter((item) => item.id !== r.id))}
                    className="absolute right-1 top-1 rounded bg-black/75 p-0.5 text-slate-300 opacity-0 transition hover:text-rose-300 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                  <div className="truncate px-1.5 py-1 text-[9px] text-slate-400">{r.title}</div>
                </div>
              ))}
            </div>
          )}

          {/* Inline Asset Library Quick-Add Drawer */}
          {showPicker && (
            <div className="space-y-2 rounded-xl border border-blue-500/30 bg-[#0d1119] p-2.5">
              <div className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-slate-500" />
                <input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={isZh ? '搜索项目资产（角色/场景/首尾帧）…' : 'Search project images…'}
                  className="flex-1 bg-transparent text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPicker(false)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid max-h-36 grid-cols-4 gap-1.5 overflow-y-auto">
                {imageProjectAssets.map((asset) => {
                  const kind: 'global' | 'project' =
                    asset.source === 'global_link' ? 'global' : 'project';
                  const id = `${kind}:${asset.relPath}`;
                  const added = refs.some((r) => r.id === id);
                  const url = makeMediaUrl(kind, asset.relPath, projectId, asset.sha256);
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      disabled={added || refs.length >= maxRefs}
                      onClick={() => handleAddProjectAsset(asset)}
                      className={`relative overflow-hidden rounded-lg border text-left transition ${
                        added
                          ? 'border-emerald-500/50 opacity-50'
                          : 'border-white/10 hover:border-blue-500/60'
                      }`}
                    >
                      <div className="aspect-video bg-black/30">
                        {url && <img src={url} alt={asset.title} className="h-full w-full object-cover" />}
                      </div>
                      <div className="truncate px-1 py-0.5 text-[9px] text-slate-300">{asset.title}</div>
                      {added && (
                        <Check className="absolute right-1 top-1 h-3 w-3 rounded-full bg-emerald-600 p-0.5 text-white" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Prompt Editor */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <label className="text-[11px] font-medium text-slate-300">
              {isZh ? '绘制 / 改图提示词' : 'Frame Draw / Edit Prompt'}
            </label>
            {refs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {refs.map((r, idx) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => insertText(isZh ? `图${idx + 1}` : `<Picture ${idx + 1}>`)}
                    className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300 hover:bg-blue-500/30"
                  >
                    +{isZh ? `图${idx + 1}` : `Picture ${idx + 1}`}
                  </button>
                ))}
              </div>
            )}
          </div>
          <textarea
            ref={promptRef}
            rows={5}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isZh
                ? '用自然语言描述画面构成或改图指令（如：保持图1的客厅与两位演员外貌服装一致，改为两人并肩微笑看向镜头的中近景，35mm自然胶片质感…）'
                : 'Describe composition or editing instruction using <Picture 1..N>…'
            }
            className="w-full resize-none rounded-xl border border-white/10 bg-[#0f131b] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_EDIT_CHIPS.map((chip) => (
              <button
                key={chip.en}
                type="button"
                onClick={() => insertText(isZh ? chip.textZh : chip.textEn)}
                className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/15 hover:text-blue-200"
              >
                + {isZh ? chip.zh : chip.en}
              </button>
            ))}
          </div>
        </div>

        {errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="break-all">{errorText}</span>
          </div>
        )}

        {/* Generate / Cancel Button */}
        <div className="flex items-center gap-2 pt-1">
          {generating ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>{isZh ? '取消生成' : 'Cancel'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!prompt.trim() || workstations.length === 0}
              onClick={() => void handleGenerate()}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-lg shadow-blue-900/30 transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {engine === 'tela'
                  ? isZh
                    ? `Tela H3-Image 生成${target === 'start' ? '首帧' : '尾帧'}`
                    : `Generate ${target === 'start' ? 'Start' : 'End'} Frame (Tela)`
                  : isZh
                    ? `ComfyUI 生成${target === 'start' ? '首帧' : '尾帧'}`
                    : `Generate ${target === 'start' ? 'Start' : 'End'} Frame (ComfyUI)`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Right: Live Result Preview & Iterative Refine */}
      <div className="flex flex-col gap-3 overflow-y-auto bg-[#0b0e14] p-4">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
          <span>{isZh ? '生成结果预览' : 'Result Preview'}</span>
          {selectedResult && (
            <span className="mono text-[10px] text-slate-400">
              {selectedResult.width}×{selectedResult.height} · {(selectedResult.durationMs / 1000).toFixed(1)}s
            </span>
          )}
        </div>

        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/50">
          {selectedPreviewUrl ? (
            <img
              src={selectedPreviewUrl}
              alt={selectedResult?.title ?? 'Preview'}
              className="h-full w-full object-contain"
            />
          ) : generating ? (
            <div className="flex flex-col items-center gap-2.5 px-6 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
              <div className="text-xs font-medium text-slate-200">
                {progress?.message ?? (isZh ? '正在生成…' : 'Generating…')}
              </div>
              {progress && (
                <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-blue-500 transition-all duration-300"
                    style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 px-6 text-center text-slate-500">
              <ImagePlus className="h-8 w-8 text-slate-600" />
              <p className="text-xs">
                {isZh
                  ? '点击左侧生成按钮，结果将自动入库项目资产库并在此预览，可多轮改图后一键绑定。'
                  : 'Click Generate on the left. Results save to your project library and can be iteratively edited before binding.'}
              </p>
            </div>
          )}
          {generating && selectedPreviewUrl && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/65 backdrop-blur-[2px]">
              <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
              <span className="text-xs text-slate-100">
                {progress?.message ?? (isZh ? '正在生成新版…' : 'Generating new take…')}
              </span>
            </div>
          )}
        </div>

        {/* Apply or Continue Editing Actions */}
        {selectedResult && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={applying || generating}
              onClick={() => void handleApplySelected()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>
                {target === 'start'
                  ? isZh
                    ? '设为本镜首帧'
                    : 'Bind as Start Frame'
                  : isZh
                    ? '设为本镜尾帧'
                    : 'Bind as End Frame'}
              </span>
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleUseResultAsPrimaryRef(selectedResult)}
              className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#171c28] px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-[#222838] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '作为图1继续改图' : 'Refine as Picture 1'}</span>
            </button>
          </div>
        )}

        {/* Session History Strip */}
        {history.length > 0 && (
          <div className="space-y-1.5 border-t border-white/10 pt-3">
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>{isZh ? '本次绘制历史（已自动入库）' : 'Session History (Auto-Saved)'}</span>
              <span className="mono">{history.length}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {history.map((item) => {
                const url = makeMediaUrl(item.scope, item.relPath, projectId, item.sha256);
                const active = selectedResult?.jobId === item.jobId;
                return (
                  <button
                    key={`${item.jobId}-${item.sha256}`}
                    type="button"
                    onClick={() => setSelectedResult(item)}
                    className={`group overflow-hidden rounded-lg border text-left transition ${
                      active
                        ? 'border-blue-500 ring-1 ring-blue-500/50'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="aspect-video bg-black/40">
                      {url && <img src={url} alt={item.title} className="h-full w-full object-cover" />}
                    </div>
                    <div className="mono flex items-center justify-between px-1.5 py-1 text-[9px] text-slate-400">
                      <span>{item.workflowId === 'H3-IMAGE' ? 'H3-Img' : item.workflowId}</span>
                      <span>{(item.durationMs / 1000).toFixed(1)}s</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
