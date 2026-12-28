import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Box,
  Check,
  CheckCircle2,
  Loader2,
  MapPin,
  PenTool,
  Plus,
  Sparkles,
  Square,
  Trash2,
  UserRound,
} from 'lucide-react';
import {
  buildCharacterClayPrompt,
  buildCharacterClaySheetPanelPrompts,
  buildSceneSketchPrompt,
  buildStoryVisualPlanExtractPrompt,
  formatScriptBibleDocument,
  parseStoryVisualPlan,
  type AgentCliProvider,
  type AssetAspectRatio,
  type CharacterClayLayout,
  type ImageGenerationEngine,
  type ProjectScriptIndexV2,
  type StoryCharacterConcept,
  type StorySceneConcept,
  type WorkstationRecord,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';

interface EditableSceneItem extends StorySceneConcept {
  localId: string;
  selected: boolean;
  jobId?: string;
}

interface EditableCharacterItem extends StoryCharacterConcept {
  localId: string;
  selected: boolean;
  clayLayout: CharacterClayLayout;
  jobId?: string;
}

interface StoryConceptModalProps {
  open: boolean;
  isZh: boolean;
  onClose: () => void;
  onBatchSubmitted?: (count: number) => void;
  onJumpToAssets?: () => void;
}

const SCENE_ASPECT_OPTIONS: Array<{ value: AssetAspectRatio; label: string }> = [
  { value: '16:9', label: '16:9' },
  { value: '21:9', label: '21:9' },
  { value: '4:3', label: '4:3' },
  { value: '9:16', label: '9:16' },
];

function nextLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function StoryConceptModal({
  open,
  isZh,
  onClose,
  onBatchSubmitted,
  onJumpToAssets,
}: StoryConceptModalProps): React.JSX.Element {
  const activeProject = useAppStore((s) => s.activeProject);
  const promptSettings = useAppStore((s) => s.promptSettings);
  const defaultAgentId = useAppStore((s) => s.defaultAgentId);
  const globalTasks = useAppStore((s) => s.tasks);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [loadingInit, setLoadingInit] = useState(false);
  const [scriptIndex, setScriptIndex] = useState<ProjectScriptIndexV2 | null>(null);
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [selectedWorkstationId, setSelectedWorkstationId] = useState('');
  const [imageEngine, setImageEngine] = useState<ImageGenerationEngine>('tela');
  const [agentId, setAgentId] = useState<AgentCliProvider>(defaultAgentId);

  const [includeBible, setIncludeBible] = useState(true);
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);

  const [extracting, setExtracting] = useState(false);
  const [extractRunId, setExtractRunId] = useState<string | null>(null);
  const extractCancelledRef = useRef(false);

  const [scenes, setScenes] = useState<EditableSceneItem[]>([]);
  const [characters, setCharacters] = useState<EditableCharacterItem[]>([]);

  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [submittedCount, setSubmittedCount] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);

  const bibleText = useMemo(
    () => (scriptIndex ? formatScriptBibleDocument(scriptIndex.bible).trim() : ''),
    [scriptIndex]
  );

  const nonEmptyUnits = useMemo(
    () =>
      (scriptIndex?.units ?? []).filter(
        (u) => u.scriptStatus !== 'empty' || u.storyStatus !== 'empty'
      ),
    [scriptIndex]
  );

  // Hydrate script index, workstations & default agent whenever modal opens
  useEffect(() => {
    if (!open) return;
    let active = true;
    const bridge = window.airDirector;
    if (!bridge) return;

    setLoadingInit(true);
    setErrorText(null);
    setSubmittedCount(0);

    void Promise.all([
      bridge.getScriptIndex().catch(() => null),
      bridge.listWorkstations().catch(() => []),
      bridge.getAgentCliSettings().catch(() => null),
    ])
      .then(([idx, wsList, cliSettings]) => {
        if (!active) return;
        setScriptIndex(idx);
        const enabledWs = wsList.filter((w) => w.enabled);
        setWorkstations(enabledWs);
        setSelectedWorkstationId((prev) => {
          if (prev && enabledWs.some((w) => w.id === prev)) return prev;
          return (enabledWs.find((w) => w.isDefault) ?? enabledWs[0])?.id ?? '';
        });
        if (cliSettings?.defaultAgentId) {
          setAgentId(cliSettings.defaultAgentId);
        }
        if (idx) {
          const hasBible = Boolean(formatScriptBibleDocument(idx.bible).trim());
          setIncludeBible(hasBible);
          const readyUnits = idx.units
            .filter((u) => u.scriptStatus !== 'empty' || u.storyStatus !== 'empty')
            .map((u) => u.id);
          setSelectedUnitIds(readyUnits);
        } else {
          setIncludeBible(false);
          setSelectedUnitIds([]);
        }
      })
      .finally(() => {
        if (active) setLoadingInit(false);
      });

    return () => {
      active = false;
    };
  }, [open, activeProject?.projectId]);

  const toggleUnitSelection = (unitId: string): void => {
    setSelectedUnitIds((prev) =>
      prev.includes(unitId) ? prev.filter((id) => id !== unitId) : [...prev, unitId]
    );
  };

  const handleExtractPlan = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;

    if (extracting && extractRunId) {
      extractCancelledRef.current = true;
      await bridge.cancelAgentCliRun(extractRunId);
      setExtracting(false);
      setExtractRunId(null);
      return;
    }

    if (!includeBible && selectedUnitIds.length === 0) {
      setErrorText(
        isZh
          ? '请至少选择一个剧情章节或勾选「全局故事圣经」，或直接手动添加场景/人物条目。'
          : 'Select at least one story chapter or Story Bible, or add items manually.'
      );
      return;
    }

    setErrorText(null);
    extractCancelledRef.current = false;
    const runId = `concept-plan-${Date.now().toString(36)}`;
    setExtractRunId(runId);
    setExtracting(true);

    try {
      const unitBlocks: string[] = [];
      for (const unitId of selectedUnitIds) {
        const meta = scriptIndex?.units.find((u) => u.id === unitId);
        if (!meta) continue;
        const content = await bridge.readScriptUnit(unitId);
        const text =
          content.scriptText.trim() || content.expandedText.trim() || content.sourceText.trim();
        if (!text) continue;
        unitBlocks.push(`### ${meta.code} ${meta.title}\n${text}`);
      }

      const storyText = unitBlocks.join('\n\n');
      if (!storyText && !bibleText) {
        throw new Error(
          isZh
            ? '所选范围内暂无正文内容，请先在「创作」页录入剧情/剧本，或手动添加条目。'
            : 'No story text found in the selected scope. Add script content first or create items manually.'
        );
      }

      const prompt = buildStoryVisualPlanExtractPrompt({
        projectTitle: activeProject?.title ?? scriptIndex?.title ?? '未命名项目',
        preset: activeProject?.preset ?? 'film',
        bibleDocument: includeBible ? bibleText : '',
        storyText: storyText || bibleText,
        options: {
          promptSettings,
          videoType: activeProject?.preset ?? 'film',
          agentId,
        },
      });

      const res = await bridge.runAgentCliTask({
        runId,
        agentId,
        prompt,
        timeoutSec: 120,
      });

      if (res.cancelled || extractCancelledRef.current) return;
      if (!res.ok) {
        throw new Error(
          res.error ||
            res.stderr?.trim() ||
            (isZh
              ? '智能体提取失败，请检查「设置 → 智能体设置」中的默认配置。'
              : 'Agent extraction failed. Please check Settings → Agents.')
        );
      }

      const plan = parseStoryVisualPlan(res.stdout);
      if (plan.scenes.length === 0 && plan.characters.length === 0) {
        throw new Error(
          isZh
            ? '智能体未从当前剧情中识别出可绘制的场景或人物，请补充剧情细节或手动添加条目。'
            : 'No scenes or characters were extracted from the selected text.'
        );
      }

      setScenes(
        plan.scenes.map((s) => ({
          ...s,
          localId: nextLocalId('sc'),
          selected: true,
        }))
      );
      setCharacters(
        plan.characters.map((c) => ({
          ...c,
          localId: nextLocalId('ch'),
          selected: true,
          clayLayout: c.clayLayout ?? (c.roleTier === 'lead' ? 'sheet_3zone' : 'single'),
        }))
      );
      setSubmittedCount(0);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
      setExtractRunId(null);
    }
  };

  const addManualScene = (): void => {
    const idx = scenes.length + 1;
    setScenes((prev) => [
      ...prev,
      {
        localId: nextLocalId('sc'),
        key: `scene_manual_${idx}`,
        name: isZh ? `场景 ${idx}` : `Scene ${idx}`,
        sourceUnits: [],
        spaceType: isZh ? '室内' : 'Interior',
        eraStyle: '',
        layoutElements: '',
        cameraComposition: '',
        lightingHint: '',
        sketchPrompt: '',
        aspectRatio: '16:9',
        selected: true,
      },
    ]);
  };

  const addManualCharacter = (): void => {
    const idx = characters.length + 1;
    setCharacters((prev) => [
      ...prev,
      {
        localId: nextLocalId('ch'),
        key: `char_manual_${idx}`,
        name: isZh ? `角色 ${idx}` : `Character ${idx}`,
        roleTier: 'lead',
        clayLayout: 'sheet_3zone',
        sourceUnits: [],
        genderAge: '',
        heightBuild: '',
        facialStructure: '',
        hairSilhouette: '',
        outfitSilhouette: '',
        clayPrompt: '',
        selected: true,
      },
    ]);
  };

  const selectedScenes = useMemo(
    () => scenes.filter((s) => s.selected && s.name.trim() && s.sketchPrompt.trim()),
    [scenes]
  );
  const selectedCharacters = useMemo(
    () => characters.filter((c) => c.selected && c.name.trim() && c.clayPrompt.trim()),
    [characters]
  );
  const totalSelectedCount = selectedScenes.length + selectedCharacters.length;

  const taskById = useMemo(() => {
    const map = new Map<string, (typeof globalTasks)[number]>();
    for (const t of globalTasks) {
      map.set(t.taskId, t);
    }
    return map;
  }, [globalTasks]);

  const handleBatchGenerate = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || submittingBatch || totalSelectedCount === 0) return;

    const wsId =
      selectedWorkstationId ||
      (workstations.find((w) => w.isDefault) ?? workstations[0])?.id ||
      '';
    if (!wsId) {
      setErrorText(
        isZh
          ? '未找到可用的远程算力节点，请先在「设置 → 工作站」中启用 ComfyUI 算力节点。'
          : 'No enabled ComfyUI workstation found. Enable one in Settings → Workstations.'
      );
      return;
    }

    setErrorText(null);
    setSubmittingBatch(true);

    const videoType = activeProject?.preset ?? 'default';
    const sceneJobMap = new Map<string, string>();
    const charJobMap = new Map<string, string>();
    const dispatches: Array<Promise<unknown>> = [];

    for (const item of selectedScenes) {
      const jobId = `sketch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      sceneJobMap.set(item.localId, jobId);
      const { prompt, negativePrompt } = buildSceneSketchPrompt({
        sceneName: item.name,
        sketchPrompt: item.sketchPrompt,
        aspectRatio: item.aspectRatio,
        cameraComposition: item.cameraComposition,
        lightingHint: item.lightingHint,
        options: { promptSettings, videoType },
      });

      dispatches.push(
        bridge
          .generateAssetImg2Img({
            jobId,
            scope: 'project',
            workstationId: wsId,
            engine: imageEngine,
            category: 'concept_drafts',
            prompt,
            negativePrompt,
            references: [],
            aspectRatio: item.aspectRatio,
            upscale4k: false,
            ...(imageEngine === 'tela' ? { steps: 6 } : {}),
            title: `${item.name.trim()} · ${isZh ? '场景素描' : 'Scene Sketch'}`,
            tags: ['场景素描', '概念线稿', ...item.sourceUnits.map((u) => u.toLowerCase())],
            conceptMeta: {
              conceptRole: 'scene_sketch',
              conceptKey: item.key,
              sourceScriptUnitIds: item.sourceUnits,
            },
          })
          .catch(() => undefined)
      );
    }

    for (const item of selectedCharacters) {
      const is3Zone = item.clayLayout === 'sheet_3zone';
      const jobId = `${is3Zone ? 'clay3z' : 'clay'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      charJobMap.set(item.localId, jobId);

      if (is3Zone) {
        const sheetPrompts = buildCharacterClaySheetPanelPrompts({
          characterName: item.name,
          clayPrompt: item.clayPrompt,
          isZh,
          options: { promptSettings, videoType },
        });
        dispatches.push(
          bridge
            .generateAssetImg2Img({
              jobId,
              scope: 'project',
              workstationId: wsId,
              engine: imageEngine,
              category: 'concept_drafts',
              prompt: item.clayPrompt.trim(),
              negativePrompt: sheetPrompts.negative,
              references: [],
              aspectRatio: '16:9',
              upscale4k: true,
              portraitSheetMode: true,
              portraitSheetPrompts: sheetPrompts,
              ...(imageEngine === 'tela' ? { steps: 6 } : {}),
              title: `${item.name.trim()} · ${isZh ? '人物白模(4K三视图)' : 'Clay Model (4K 3-View)'}`,
              tags: [
                '人物白模',
                '三视图白模',
                ...item.sourceUnits.map((u) => u.toLowerCase()),
              ],
              conceptMeta: {
                conceptRole: 'character_clay',
                conceptKey: item.key,
                clayLayout: 'sheet_3zone',
                sourceScriptUnitIds: item.sourceUnits,
              },
            })
            .catch(() => undefined)
        );
      } else {
        const { prompt, negativePrompt } = buildCharacterClayPrompt({
          characterName: item.name,
          clayPrompt: item.clayPrompt,
          aspectRatio: '9:16',
          isZh,
          options: { promptSettings, videoType },
        });
        dispatches.push(
          bridge
            .generateAssetImg2Img({
              jobId,
              scope: 'project',
              workstationId: wsId,
              engine: imageEngine,
              category: 'concept_drafts',
              prompt,
              negativePrompt,
              references: [],
              aspectRatio: '9:16',
              upscale4k: false,
              ...(imageEngine === 'tela' ? { steps: 6 } : {}),
              title: `${item.name.trim()} · ${isZh ? '人物白模' : 'Clay Model'}`,
              tags: [
                '人物白模',
                '单视图白模',
                ...item.sourceUnits.map((u) => u.toLowerCase()),
              ],
              conceptMeta: {
                conceptRole: 'character_clay',
                conceptKey: item.key,
                clayLayout: 'single',
                sourceScriptUnitIds: item.sourceUnits,
              },
            })
            .catch(() => undefined)
        );
      }
    }

    setScenes((prev) =>
      prev.map((s) => (sceneJobMap.has(s.localId) ? { ...s, jobId: sceneJobMap.get(s.localId) } : s))
    );
    setCharacters((prev) =>
      prev.map((c) => (charJobMap.has(c.localId) ? { ...c, jobId: charJobMap.get(c.localId) } : c))
    );

    const count = dispatches.length;
    setSubmittedCount(count);
    setSubmittingBatch(false);
    setGlobalToast({
      tone: 'ok',
      text: isZh
        ? `已将 ${count} 项场景素描/人物白模任务加入后台生成队列，完成后自动入库至「素描与白模」。`
        : `Queued ${count} sketch/clay generation jobs in the background.`,
    });
    onBatchSubmitted?.(count);

    // Jobs run independently in the main-process GPU queue; no need to block modal close.
    void Promise.allSettled(dispatches);
  };

  const renderTaskBadge = (jobId?: string): React.JSX.Element | null => {
    if (!jobId) return null;
    const task = taskById.get(jobId);
    if (!task) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          {isZh ? '已入队' : 'Queued'}
        </span>
      );
    }
    if (task.status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
          <CheckCircle2 className="h-2.5 w-2.5" />
          {isZh ? '已入库' : 'Saved'}
        </span>
      );
    }
    if (task.status === 'failed' || task.status === 'cancelled') {
      return (
        <span
          title={task.error || task.message}
          className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300"
        >
          <AlertTriangle className="h-2.5 w-2.5" />
          {task.status === 'cancelled'
            ? isZh
              ? '已取消'
              : 'Cancelled'
            : isZh
              ? '失败'
              : 'Failed'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        {task.status === 'running'
          ? `${Math.max(5, Math.min(99, Math.round(task.percent)))}%`
          : isZh
            ? '排队中'
            : 'Queued'}
      </span>
    );
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeLabel={isZh ? '关闭' : 'Close'}
      panelClassName="max-w-5xl"
      bodyClassName="flex max-h-[82vh] flex-col overflow-hidden p-0"
      title={
        <div className="flex items-center gap-2">
          <PenTool className="h-4 w-4 text-blue-400" />
          <span>
            {isZh ? '从剧情生成场景素描与人物白模' : 'Story → Scene Sketches & Character Clay'}
          </span>
        </div>
      }
      subtitle={
        isZh
          ? '先由智能体拆解剧情中的空间结构与人物廓形，再批量生成黑白建筑素描与中性灰黏土白模，供后续一键派生写实场景与定妆照。'
          : 'Extract locations & character silhouettes from the script, batch-render monochrome sketches & neutral clay models, then derive final scenes & casting portraits.'
      }
    >
      {/* Top Extraction & Scope Bar */}
      <div
        className="shrink-0 space-y-3 border-b px-5 py-3.5"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[11px] font-medium text-slate-400">
              {isZh ? '提取范围：' : 'Story Scope:'}
            </span>
            {bibleText && (
              <button
                type="button"
                onClick={() => setIncludeBible((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                  includeBible
                    ? 'border-blue-500/45 bg-blue-500/15 text-blue-300'
                    : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                }`}
              >
                {includeBible && <Check className="h-3 w-3" />}
                <span>{isZh ? '全局故事圣经' : 'Story Bible'}</span>
              </button>
            )}
            {nonEmptyUnits.map((unit) => {
              const checked = selectedUnitIds.includes(unit.id);
              return (
                <button
                  key={unit.id}
                  type="button"
                  onClick={() => toggleUnitSelection(unit.id)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                    checked
                      ? 'border-blue-500/45 bg-blue-500/15 text-blue-300'
                      : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {checked && <Check className="h-3 w-3" />}
                  <span className="max-w-[140px] truncate">
                    {unit.code} {unit.title}
                  </span>
                </button>
              );
            })}
            {!loadingInit && !bibleText && nonEmptyUnits.length === 0 && (
              <span className="text-[11px] text-amber-300/90">
                {isZh
                  ? '当前项目尚未录入剧情/剧本，可在下方手动添加场景或人物条目。'
                  : 'No script content yet — add scenes or characters manually below.'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-white/10 bg-[#10141d] p-0.5 text-[11px]"
              title={isZh ? '选择生图推理引擎' : 'Select image generation engine'}
            >
              <button
                type="button"
                onClick={() => setImageEngine('tela')}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  imageEngine === 'tela'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tela · H3
              </button>
              <button
                type="button"
                onClick={() => setImageEngine('comfyui')}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  imageEngine === 'comfyui'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                ComfyUI
              </button>
            </div>
            {workstations.length > 0 && (
              <div className="w-44">
                <SelectMenu
                  value={selectedWorkstationId}
                  onChange={setSelectedWorkstationId}
                  options={workstations.map((w) => ({
                    value: w.id,
                    label: w.name,
                  }))}
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleExtractPlan()}
              disabled={loadingInit}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                extracting
                  ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                  : 'bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50'
              }`}
            >
              {extracting ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>{isZh ? '停止提取' : 'Stop'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? 'AI 提取素描/白模清单' : 'Extract Visual Plan'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {extracting && (
          <div className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
            <span>
              {isZh
                ? `正在使用智能体（${agentId}）分析剧情结构并拆解无人物场景素描与人物白模清单…`
                : `Analyzing script with ${agentId} to extract scene sketches & character clay blueprints…`}
            </span>
          </div>
        )}

        {errorText && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>{errorText}</span>
          </div>
        )}
      </div>

      {/* Main Split Blueprint Review Area */}
      <div className="grid flex-1 min-h-0 grid-cols-1 divide-y divide-white/8 overflow-y-auto lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {/* Left Column: Scene Sketches */}
        <section className="flex flex-col p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-sky-400" />
              <h3 className="text-xs font-semibold text-slate-100">
                {isZh ? '场景素描图清单（黑白建筑线稿）' : 'Scene Sketches (Monochrome Line-Art)'}
              </h3>
              <span className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-300">
                {selectedScenes.length}/{scenes.length}
              </span>
            </div>
            <button
              type="button"
              onClick={addManualScene}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? '添加场景' : 'Add Scene'}</span>
            </button>
          </div>

          {scenes.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-6 text-center text-xs text-slate-400">
              <MapPin className="mb-2 h-6 w-6 text-slate-600" />
              <p>
                {isZh
                  ? '点击右上角「AI 提取素描/白模清单」自动拆解剧情场景，或点击「添加场景」手动录入。'
                  : 'Click "Extract Visual Plan" to auto-discover scenes or add one manually.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {scenes.map((scene) => (
                <div
                  key={scene.localId}
                  className={`rounded-xl border p-3 transition ${
                    scene.selected
                      ? 'border-sky-500/35 bg-[#141925]'
                      : 'border-white/8 bg-[#10141d] opacity-60'
                  }`}
                >
                  <div className="mb-2 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={scene.selected}
                      onChange={(e) =>
                        setScenes((prev) =>
                          prev.map((s) =>
                            s.localId === scene.localId ? { ...s, selected: e.target.checked } : s
                          )
                        )
                      }
                      className="h-3.5 w-3.5 accent-blue-500"
                    />
                    <input
                      type="text"
                      value={scene.name}
                      onChange={(e) =>
                        setScenes((prev) =>
                          prev.map((s) =>
                            s.localId === scene.localId ? { ...s, name: e.target.value } : s
                          )
                        )
                      }
                      placeholder={isZh ? '场景名称' : 'Scene name'}
                      className="min-w-0 flex-1 rounded-md border border-white/10 bg-[#0c1018] px-2 py-1 text-xs font-medium text-slate-100 outline-none focus:border-blue-500/50"
                    />
                    <select
                      value={scene.aspectRatio}
                      onChange={(e) =>
                        setScenes((prev) =>
                          prev.map((s) =>
                            s.localId === scene.localId
                              ? { ...s, aspectRatio: e.target.value as AssetAspectRatio }
                              : s
                          )
                        )
                      }
                      className="rounded-md border border-white/10 bg-[#0c1018] px-1.5 py-1 text-[11px] text-slate-300 outline-none"
                    >
                      {SCENE_ASPECT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {renderTaskBadge(scene.jobId)}
                    <button
                      type="button"
                      onClick={() =>
                        setScenes((prev) => prev.filter((s) => s.localId !== scene.localId))
                      }
                      title={isZh ? '移除' : 'Remove'}
                      className="rounded p-1 text-slate-500 hover:bg-white/5 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {(scene.spaceType || scene.eraStyle || scene.sourceUnits.length > 0) && (
                    <div className="mb-2 flex flex-wrap items-center gap-1 text-[10px]">
                      {scene.spaceType && (
                        <span className="rounded bg-white/8 px-1.5 py-0.5 text-slate-300">
                          {scene.spaceType}
                        </span>
                      )}
                      {scene.eraStyle && (
                        <span className="rounded bg-white/8 px-1.5 py-0.5 text-slate-300">
                          {scene.eraStyle}
                        </span>
                      )}
                      {scene.sourceUnits.map((u) => (
                        <span
                          key={u}
                          className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300"
                        >
                          {u}
                        </span>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={3}
                    value={scene.sketchPrompt}
                    onChange={(e) =>
                      setScenes((prev) =>
                        prev.map((s) =>
                          s.localId === scene.localId ? { ...s, sketchPrompt: e.target.value } : s
                        )
                      )
                    }
                    placeholder={
                      isZh
                        ? '描述无人物的建筑结构、陈设布局、透视与明暗方向…'
                        : 'Describe architecture, layout, perspective, and shading (no people)...'
                    }
                    className="w-full resize-y rounded-lg border border-white/10 bg-[#0b0e15] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200 outline-none focus:border-blue-500/50"
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Column: Character Clay Models */}
        <section className="flex flex-col p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-violet-400" />
              <h3 className="text-xs font-semibold text-slate-100">
                {isZh ? '人物白模清单（中性灰黏土素模）' : 'Character Clay Models (Neutral Grey)'}
              </h3>
              <span className="rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-slate-300">
                {selectedCharacters.length}/{characters.length}
              </span>
            </div>
            <button
              type="button"
              onClick={addManualCharacter}
              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
            >
              <Plus className="h-3 w-3" />
              <span>{isZh ? '添加人物' : 'Add Character'}</span>
            </button>
          </div>

          {characters.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-white/10 bg-white/[0.015] p-6 text-center text-xs text-slate-400">
              <Box className="mb-2 h-6 w-6 text-slate-600" />
              <p>
                {isZh
                  ? '点击「AI 提取素描/白模清单」自动拆解主要人物体态与服饰廓形，主角默认推荐 4K 三视图白模，配角默认单张全身白模。'
                  : 'Extract characters automatically; leads default to 4K 3-view clay sheets and supporting roles default to single full-body clay renders.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {characters.map((char) => (
                <div
                  key={char.localId}
                  className={`rounded-xl border p-3 transition ${
                    char.selected
                      ? 'border-violet-500/35 bg-[#141925]'
                      : 'border-white/8 bg-[#10141d] opacity-60'
                  }`}
                >
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={char.selected}
                      onChange={(e) =>
                        setCharacters((prev) =>
                          prev.map((c) =>
                            c.localId === char.localId ? { ...c, selected: e.target.checked } : c
                          )
                        )
                      }
                      className="h-3.5 w-3.5 accent-violet-500"
                    />
                    <input
                      type="text"
                      value={char.name}
                      onChange={(e) =>
                        setCharacters((prev) =>
                          prev.map((c) =>
                            c.localId === char.localId ? { ...c, name: e.target.value } : c
                          )
                        )
                      }
                      placeholder={isZh ? '角色名' : 'Character name'}
                      className="min-w-0 flex-1 rounded-md border border-white/10 bg-[#0c1018] px-2 py-1 text-xs font-medium text-slate-100 outline-none focus:border-violet-500/50"
                    />
                    <div className="flex items-center rounded-md border border-white/10 bg-[#0c1018] p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setCharacters((prev) =>
                            prev.map((c) =>
                              c.localId === char.localId ? { ...c, clayLayout: 'single' } : c
                            )
                          )
                        }
                        className={`rounded px-1.5 py-0.5 transition ${
                          char.clayLayout === 'single'
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {isZh ? '单张全身' : 'Single'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCharacters((prev) =>
                            prev.map((c) =>
                              c.localId === char.localId ? { ...c, clayLayout: 'sheet_3zone' } : c
                            )
                          )
                        }
                        className={`rounded px-1.5 py-0.5 transition ${
                          char.clayLayout === 'sheet_3zone'
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {isZh ? '4K三视图' : '4K 3-View'}
                      </button>
                    </div>
                    {renderTaskBadge(char.jobId)}
                    <button
                      type="button"
                      onClick={() =>
                        setCharacters((prev) => prev.filter((c) => c.localId !== char.localId))
                      }
                      title={isZh ? '移除' : 'Remove'}
                      className="rounded p-1 text-slate-500 hover:bg-white/5 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {(char.genderAge || char.heightBuild || char.sourceUnits.length > 0) && (
                    <div className="mb-2 flex flex-wrap items-center gap-1 text-[10px]">
                      <span
                        className={`rounded px-1.5 py-0.5 ${
                          char.roleTier === 'lead'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-white/8 text-slate-300'
                        }`}
                      >
                        {char.roleTier === 'lead'
                          ? isZh
                            ? '主角'
                            : 'Lead'
                          : isZh
                            ? '配角'
                            : 'Supporting'}
                      </span>
                      {char.genderAge && (
                        <span className="rounded bg-white/8 px-1.5 py-0.5 text-slate-300">
                          {char.genderAge}
                        </span>
                      )}
                      {char.heightBuild && (
                        <span className="max-w-[200px] truncate rounded bg-white/8 px-1.5 py-0.5 text-slate-300">
                          {char.heightBuild}
                        </span>
                      )}
                      {char.sourceUnits.map((u) => (
                        <span
                          key={u}
                          className="rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300"
                        >
                          {u}
                        </span>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={3}
                    value={char.clayPrompt}
                    onChange={(e) =>
                      setCharacters((prev) =>
                        prev.map((c) =>
                          c.localId === char.localId ? { ...c, clayPrompt: e.target.value } : c
                        )
                      )
                    }
                    placeholder={
                      isZh
                        ? '描述头身比、体型姿态、骨相轮廓、发型大块面与服装剪裁廓形（不含色彩花纹）…'
                        : 'Describe body proportions, facial structure, hair mass, and garment silhouette (no color)...'
                    }
                    className="w-full resize-y rounded-lg border border-white/10 bg-[#0b0e15] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-200 outline-none focus:border-violet-500/50"
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Footer Actions */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-5 py-3"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="text-[11px] text-slate-400">
          {totalSelectedCount > 0 ? (
            <span>
              {isZh
                ? `已选 ${selectedScenes.length} 个场景素描 + ${selectedCharacters.length} 个人物白模（单卡串行自动复用模型，生成后入库「素描与白模」）。`
                : `${selectedScenes.length} scene sketches + ${selectedCharacters.length} character clay models selected (queued into "Sketches & Clay").`}
            </span>
          ) : (
            <span>
              {isZh
                ? '完成提取并勾选条目后即可一键批量入队生成。'
                : 'Extract or add items, then batch-queue generation.'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {submittedCount > 0 && onJumpToAssets && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onJumpToAssets();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25"
            >
              <span>{isZh ? '前往「素描与白模」查看' : 'View in Sketches & Clay'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#242a38]"
          >
            {isZh ? '关闭' : 'Close'}
          </button>
          <button
            type="button"
            disabled={totalSelectedCount === 0 || submittingBatch || extracting}
            onClick={() => void handleBatchGenerate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
          >
            {submittingBatch ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh
                ? `批量加入生成队列 (${totalSelectedCount})`
                : `Queue Batch (${totalSelectedCount})`}
            </span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
