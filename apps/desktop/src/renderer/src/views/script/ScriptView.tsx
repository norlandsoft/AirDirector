import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpenText,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns2,
  Download,
  FileText,
  Film,
  FolderUp,
  History,
  Layers,
  Loader2,
  Lock,
  LockOpen,
  Merge,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  SCRIPT_PRESET_PROFILES,
  countNonWhitespaceChars,
  type AgentCliProvider,
  type AgentCliSettings,
  type ExpansionDimension,
  type ExpansionIntensity,
  type PresetId,
  type ProjectScriptIndexV2,
  type ScreenplayVoiceoverPolicy,
  type ScriptUnitContent,
  type ScriptUnitMeta,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';
import { ConvertStoryboardModal } from './ConvertStoryboardModal';
import { ImportNovelModal } from './ImportNovelModal';
import {
  EXPANSION_DIMENSION_LABELS,
  buildChapterExpandPrompt,
  buildScreenplayConvertPrompt,
  buildScriptPolishPrompt,
  buildScriptStressTestPrompt,
  buildSelectionExpandPrompt,
  buildStoryBibleExtractPrompt,
  buildSummarySnippet,
  extractJsonFromAgentOutput,
} from './scriptPrompts';

type StageTab = 'story' | 'script';
type StoryViewMode = 'expanded' | 'compare' | 'source';
type ScriptViewMode = 'edit' | 'compare_story';
type AiPreviewKind =
  | 'expand_chapter'
  | 'expand_selection'
  | 'convert_script'
  | 'polish_script'
  | 'stress_test';

const ALL_DIMENSIONS: ExpansionDimension[] = [
  'sensory_env',
  'psychology',
  'action_micro',
  'dialogue',
  'examples_logic',
  'hooks_pacing',
];

function formatDuration(sec: number): string {
  if (sec <= 0) return '0s';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

export function ScriptView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const zh = language === 'zh';

  const preset: PresetId = activeProject?.preset ?? 'film';
  const profile = SCRIPT_PRESET_PROFILES[preset];

  const [index, setIndex] = useState<ProjectScriptIndexV2 | null>(null);
  const [activeUnitId, setActiveUnitId] = useState<string | null>(null);
  const [unitContent, setUnitContent] = useState<ScriptUnitContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingUnit, setLoadingUnit] = useState(false);

  // Dirty draft buffers for current active unit + bible
  const [sourceDraft, setSourceDraft] = useState('');
  const [expandedDraft, setExpandedDraft] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  const [unitDirty, setUnitDirty] = useState<{
    source: boolean;
    expanded: boolean;
    script: boolean;
  }>({ source: false, expanded: false, script: false });
  const [bibleDirty, setBibleDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Historical version viewer for script
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [viewingVersionText, setViewingVersionText] = useState<string>('');

  // Layout & Stage
  const [stage, setStage] = useState<StageTab>('story');
  const [storyViewMode, setStoryViewMode] = useState<StoryViewMode>('expanded');
  const [scriptViewMode, setScriptViewMode] = useState<ScriptViewMode>('edit');
  const [leftOpen, setLeftOpen] = useState<boolean>(profile.supportsChaptersByDefault);
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [bibleOpen, setBibleOpen] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Selection state for targeted expansion & cursor split
  const storyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectionRange, setSelectionRange] = useState<{
    start: number;
    end: number;
    text: string;
  } | null>(null);

  // CLI Agent & Copilot config
  const [agentSettings, setAgentSettings] = useState<AgentCliSettings | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>('dsh');
  const [dimensions, setDimensions] = useState<ExpansionDimension[]>(profile.defaultDimensions);
  const [intensity, setIntensity] = useState<ExpansionIntensity>('standard');
  const [faithfulToSource, setFaithfulToSource] = useState<boolean>(true);
  const [voiceoverPolicy, setVoiceoverPolicy] =
    useState<ScreenplayVoiceoverPolicy>('visual_first');
  const [aiInstruction, setAiInstruction] = useState('');

  // AI run & batch state
  const [aiRunningId, setAiRunningId] = useState<string | null>(null);
  const [aiRunningLabel, setAiRunningLabel] = useState<string>('');
  const batchCancelRef = useRef<boolean>(false);
  const [aiPreview, setAiPreview] = useState<{
    kind: AiPreviewKind;
    text: string;
    sourceCharCount: number;
    selectionRange?: { start: number; end: number };
  } | null>(null);

  // Modals
  const [importOpen, setImportOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  const activeUnit: ScriptUnitMeta | null = useMemo(() => {
    if (!index || !activeUnitId) return index?.units[0] ?? null;
    return index.units.find((u) => u.id === activeUnitId) ?? index.units[0] ?? null;
  }, [index, activeUnitId]);

  const activeUnitIndex = useMemo(() => {
    if (!index || !activeUnit) return -1;
    return index.units.findIndex((u) => u.id === activeUnit.id);
  }, [index, activeUnit]);

  const hasAnyDirty = unitDirty.source || unitDirty.expanded || unitDirty.script || bibleDirty;

  // Load index & CLI agent settings on project switch
  useEffect(() => {
    let active = true;
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setAiPreview(null);
    setFeedback(null);
    setDimensions(SCRIPT_PRESET_PROFILES[preset].defaultDimensions);

    void Promise.all([bridge.getScriptIndex(), bridge.getAgentCliSettings()])
      .then(([loadedIndex, cliSettings]) => {
        if (!active) return;
        setIndex(loadedIndex);
        setAgentSettings(cliSettings);
        setSelectedAgentId(cliSettings.defaultAgentId);
        if (loadedIndex) {
          setLeftOpen(loadedIndex.structureMode !== 'reel' || loadedIndex.units.length > 1);
          const firstUnit = loadedIndex.units[0];
          setActiveUnitId(firstUnit?.id ?? null);
          // Default to script tab only if script exists and story is empty
          if (firstUnit && firstUnit.scriptStatus !== 'empty' && firstUnit.storyStatus === 'empty') {
            setStage('script');
          } else {
            setStage('story');
          }
        }
        setBibleDirty(false);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [activeProject?.projectId, preset]);

  // Load unit content whenever activeUnitId changes
  useEffect(() => {
    let active = true;
    const bridge = window.airDirector;
    if (!bridge || !activeUnitId) {
      setUnitContent(null);
      setSourceDraft('');
      setExpandedDraft('');
      setScriptDraft('');
      return;
    }
    setLoadingUnit(true);
    setViewingVersion(null);
    setViewingVersionText('');
    setSelectionRange(null);

    void bridge
      .readScriptUnit(activeUnitId)
      .then((content) => {
        if (!active) return;
        setUnitContent(content);
        setSourceDraft(content.sourceText);
        setExpandedDraft(content.expandedText);
        setScriptDraft(content.scriptText);
        setUnitDirty({ source: false, expanded: false, script: false });
        // Automatically show compare view when source exists & expanded exists; or source if only raw imported
        if (content.sourceText.trim() && !content.expandedText.trim()) {
          setStoryViewMode('compare');
        } else if (content.expandedText.trim()) {
          setStoryViewMode('expanded');
        }
        setLoadingUnit(false);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
        setLoadingUnit(false);
      });

    return () => {
      active = false;
    };
  }, [activeUnitId]);

  const flushPendingSaves = useCallback(async (): Promise<ProjectScriptIndexV2 | null> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return index;

    let latestIndex = index;
    setSaving(true);
    try {
      if (bibleDirty) {
        latestIndex = await bridge.saveScriptIndex({
          title: latestIndex.title,
          structureMode: latestIndex.structureMode,
          bible: latestIndex.bible,
        });
        setBibleDirty(false);
      }

      if (activeUnit) {
        if (unitDirty.source && activeUnit.storyStatus !== 'locked') {
          const res = await bridge.saveScriptUnit({
            unitId: activeUnit.id,
            field: 'source',
            content: sourceDraft,
          });
          latestIndex = res.index;
          setUnitContent(res.content);
        }
        if (unitDirty.expanded && activeUnit.storyStatus !== 'locked') {
          const res = await bridge.saveScriptUnit({
            unitId: activeUnit.id,
            field: 'expanded',
            content: expandedDraft,
            storySummary: buildSummarySnippet(expandedDraft),
          });
          latestIndex = res.index;
          setUnitContent(res.content);
        }
        if (unitDirty.script && activeUnit.scriptStatus !== 'locked') {
          const res = await bridge.saveScriptUnit({
            unitId: activeUnit.id,
            field: 'script',
            content: scriptDraft,
          });
          latestIndex = res.index;
          setUnitContent(res.content);
        }
        setUnitDirty({ source: false, expanded: false, script: false });
      }

      setIndex(latestIndex);
      return latestIndex;
    } finally {
      setSaving(false);
    }
  }, [index, bibleDirty, activeUnit, unitDirty, sourceDraft, expandedDraft, scriptDraft]);

  const handleSave = useCallback(async (): Promise<void> => {
    setFeedback(null);
    try {
      await flushPendingSaves();
      setFeedback({
        type: 'ok',
        text: zh ? '已保存至 01_brief/（按章独立落盘）' : 'Saved chapter files under 01_brief/.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  }, [flushPendingSaves, zh]);

  // Cmd/Ctrl + S shortcut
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

  const handleSelectUnit = async (nextUnitId: string): Promise<void> => {
    if (nextUnitId === activeUnitId) return;
    if (hasAnyDirty) {
      try {
        await flushPendingSaves();
      } catch (err) {
        setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
    setAiPreview(null);
    setActiveUnitId(nextUnitId);
  };

  const handleCreateUnit = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    try {
      await flushPendingSaves();
      const nextNum = index.units.length + 1;
      const defaultTitle = zh
        ? `第 ${nextNum} ${profile.unitLabelZh}`
        : `${profile.unitLabelEn} ${nextNum}`;
      const res = await bridge.createScriptUnit({
        title: defaultTitle,
        ...(activeUnit ? { insertAfterId: activeUnit.id } : {}),
      });
      setIndex(res.index);
      setActiveUnitId(res.unitId);
      if (res.index.units.length > 1) setLeftOpen(true);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRenameUnit = async (unitId: string, title: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !title.trim()) return;
    try {
      const nextIndex = await bridge.updateScriptUnitMeta({ unitId, title: title.trim() });
      setIndex(nextIndex);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleMoveUnit = async (unitId: string, direction: -1 | 1): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    const ids = index.units.map((u) => u.id);
    const idx = ids.indexOf(unitId);
    const target = idx + direction;
    if (idx === -1 || target < 0 || target >= ids.length) return;
    [ids[idx], ids[target]] = [ids[target]!, ids[idx]!];
    try {
      const nextIndex = await bridge.reorderScriptUnits(ids);
      setIndex(nextIndex);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleMergeWithNext = async (unitId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    const idx = index.units.findIndex((u) => u.id === unitId);
    if (idx === -1 || idx + 1 >= index.units.length) return;
    const nextUnit = index.units[idx + 1]!;
    try {
      await flushPendingSaves();
      const updated = await bridge.mergeScriptUnits({
        firstUnitId: unitId,
        secondUnitId: nextUnit.id,
      });
      setIndex(updated);
      const refreshed = await bridge.readScriptUnit(unitId);
      setUnitContent(refreshed);
      setSourceDraft(refreshed.sourceText);
      setExpandedDraft(refreshed.expandedText);
      setScriptDraft(refreshed.scriptText);
      setFeedback({
        type: 'ok',
        text: zh ? `已将「${nextUnit.title}」合并至当前${profile.unitLabelZh}` : 'Merged chapters.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDeleteUnit = async (unitId: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || index.units.length <= 1) return;
    try {
      const nextIndex = await bridge.deleteScriptUnit(unitId);
      setIndex(nextIndex);
      if (activeUnitId === unitId) {
        setActiveUnitId(nextIndex.units[0]?.id ?? null);
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleSplitAtCursor = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeUnit) return;
    const textarea = stage === 'story' ? storyTextareaRef.current : scriptTextareaRef.current;
    if (!textarea) return;
    const offset = textarea.selectionStart;
    const currentText =
      stage === 'script'
        ? scriptDraft
        : expandedDraft.trim()
          ? expandedDraft
          : sourceDraft;
    if (offset <= 0 || offset >= currentText.length) {
      setFeedback({
        type: 'err',
        text: zh
          ? '请先将光标点击在正文中间需要拆分的位置，再点击「在光标处拆章」。'
          : 'Place cursor inside the text before splitting.',
      });
      return;
    }
    try {
      await flushPendingSaves();
      const res = await bridge.splitScriptUnit({
        unitId: activeUnit.id,
        stage,
        splitOffset: offset,
      });
      setIndex(res.index);
      const refreshed = await bridge.readScriptUnit(activeUnit.id);
      setUnitContent(refreshed);
      setSourceDraft(refreshed.sourceText);
      setExpandedDraft(refreshed.expandedText);
      setScriptDraft(refreshed.scriptText);
      setLeftOpen(true);
      setFeedback({
        type: 'ok',
        text: zh ? '已从光标位置拆分为两个独立章节' : 'Split chapter at cursor.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleToggleLock = async (targetStage: StageTab): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeUnit) return;
    const isCurrentlyLocked =
      targetStage === 'story'
        ? activeUnit.storyStatus === 'locked'
        : activeUnit.scriptStatus === 'locked';
    try {
      await flushPendingSaves();
      const res = await bridge.lockScriptUnit({
        unitId: activeUnit.id,
        stage: targetStage,
        locked: !isCurrentlyLocked,
      });
      setIndex(res.index);
      setUnitContent(res.content);
      setScriptDraft(res.content.scriptText);
      setViewingVersion(null);
      setFeedback({
        type: 'ok',
        text: !isCurrentlyLocked
          ? zh
            ? '已锁定为确认稿（只读保护）'
            : 'Locked as confirmed draft.'
          : targetStage === 'script'
            ? zh
              ? `已解锁并创建新版本 v${String(res.index.units.find((u) => u.id === activeUnit.id)?.scriptVersion ?? 2).padStart(3, '0')}（历史版本已留存）`
              : 'Unlocked and created new version snapshot.'
            : zh
              ? '已解锁故事章节'
              : 'Story chapter unlocked.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleViewScriptVersion = async (version: number | null): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !activeUnit || version === null || version === activeUnit.scriptVersion) {
      setViewingVersion(null);
      setViewingVersionText('');
      return;
    }
    try {
      const text = await bridge.readScriptUnitVersion(activeUnit.id, version);
      setViewingVersion(version);
      setViewingVersionText(text);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleToggleStructureMode = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    const nextMode =
      index.structureMode === 'reel'
        ? preset === 'film'
          ? 'episodic'
          : 'segmented'
        : 'reel';
    try {
      const updated = await bridge.saveScriptIndex({ structureMode: nextMode });
      setIndex(updated);
      if (nextMode !== 'reel') setLeftOpen(true);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleExportShootingJson = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      await flushPendingSaves();
      const res = await bridge.exportShootingScriptJson();
      setFeedback({
        type: 'ok',
        text: zh
          ? `已导出标准剧本 JSON：${res.relPath}（${res.groupCount} 组 / ${res.shotCount} 镜）`
          : `Exported ${res.relPath} (${res.groupCount} groups / ${res.shotCount} shots).`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  // Build Rolling Context for chapter N
  const buildRollingContextForIndex = async (
    targetIndex: ProjectScriptIndexV2,
    unitIdx: number
  ): Promise<{
    prevSummaries: Array<{ code: string; title: string; summary: string }>;
    prevTailText: string;
    nextPreview: string;
  }> => {
    const bridge = window.airDirector;
    const prevSummaries = targetIndex.units.slice(0, unitIdx).map((u) => ({
      code: u.code,
      title: u.title,
      summary: u.storySummary,
    }));

    let prevTailText = '';
    if (bridge && unitIdx > 0) {
      const prevUnit = targetIndex.units[unitIdx - 1]!;
      const prevContent = await bridge.readScriptUnit(prevUnit.id);
      prevTailText = prevContent.expandedText.trim() || prevContent.sourceText.trim();
    }

    let nextPreview = '';
    if (bridge && unitIdx + 1 < targetIndex.units.length) {
      const nextUnit = targetIndex.units[unitIdx + 1]!;
      const nextContent = await bridge.readScriptUnit(nextUnit.id);
      const nextRaw = nextContent.sourceText.trim() || nextContent.expandedText.trim();
      nextPreview = `${nextUnit.title}：${nextRaw.slice(0, 180)}`;
    }

    return { prevSummaries, prevTailText, nextPreview };
  };

  const handleExtractStoryBible = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    setFeedback(null);
    const runId = `extract-bible-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? '正在从小说中提取故事圣经...' : 'Extracting Story Bible...');

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const sampleParts: string[] = [];
      for (const u of latest.units.slice(0, 6)) {
        const c = await bridge.readScriptUnit(u.id);
        const text = c.expandedText.trim() || c.sourceText.trim();
        if (text) sampleParts.push(`## ${u.title}\n${text.slice(0, 2200)}`);
      }
      if (sampleParts.length === 0) {
        setFeedback({ type: 'err', text: zh ? '请先导入或输入小说内容后再提取。' : 'Import story first.' });
        return;
      }
      const prompt = buildStoryBibleExtractPrompt(latest.title, preset, sampleParts.join('\n\n'));
      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '提取失败' });
        return;
      }
      const parsed = extractJsonFromAgentOutput(res.stdout) as Partial<ProjectScriptIndexV2['bible']>;
      const updated = await bridge.saveScriptIndex({
        bible: {
          logline: typeof parsed.logline === 'string' ? parsed.logline : latest.bible.logline,
          styleNotes:
            typeof parsed.styleNotes === 'string' ? parsed.styleNotes : latest.bible.styleNotes,
          charactersNote:
            typeof parsed.charactersNote === 'string'
              ? parsed.charactersNote
              : latest.bible.charactersNote,
          worldNotes:
            typeof parsed.worldNotes === 'string' ? parsed.worldNotes : latest.bible.worldNotes,
        },
      });
      setIndex(updated);
      setBibleOpen(true);
      setFeedback({ type: 'ok', text: zh ? '已自动提炼并保存故事圣经' : 'Story Bible extracted.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleExpandCurrentChapter = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit) return;
    const baseText = expandedDraft.trim() || sourceDraft.trim();
    if (!baseText) {
      setFeedback({
        type: 'err',
        text: zh ? '当前章节没有可扩写的文本，请先导入小说或填写原文。' : 'No story text to expand.',
      });
      return;
    }

    const runId = `expand-ch-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? `正在深度扩写 ${activeUnit.code}...` : `Expanding ${activeUnit.code}...`);
    setAiPreview(null);
    setFeedback(null);

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const rolling = await buildRollingContextForIndex(latest, activeUnitIndex);
      const prompt = buildChapterExpandPrompt({
        index: latest,
        preset,
        unit: activeUnit,
        currentText: baseText,
        ...rolling,
        dimensions,
        intensity,
        faithfulToSource,
        customInstruction: aiInstruction,
      });

      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (res.ok && res.stdout.trim()) {
        setAiPreview({
          kind: 'expand_chapter',
          text: res.stdout.trim(),
          sourceCharCount: countNonWhitespaceChars(baseText),
        });
      } else {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '智能体扩写失败' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleExpandSelection = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit || !selectionRange || !selectionRange.text.trim()) return;
    const fullText = storyViewMode === 'source' ? sourceDraft : expandedDraft || sourceDraft;
    const runId = `expand-sel-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? '正在局部扩写选中片段...' : 'Expanding selection...');
    setAiPreview(null);
    setFeedback(null);

    try {
      const prompt = buildSelectionExpandPrompt({
        index,
        unit: activeUnit,
        fullText,
        selectedText: selectionRange.text,
        dimensions,
        customInstruction: aiInstruction,
      });
      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (res.ok && res.stdout.trim()) {
        setAiPreview({
          kind: 'expand_selection',
          text: res.stdout.trim(),
          sourceCharCount: countNonWhitespaceChars(selectionRange.text),
          selectionRange: { start: selectionRange.start, end: selectionRange.end },
        });
      } else {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '局部扩写失败' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleBatchExpand = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    let latest = (await flushPendingSaves()) ?? index;
    const targets = latest.units.filter((u) => u.storyStatus === 'raw');
    if (targets.length === 0) {
      setFeedback({
        type: 'err',
        text: zh
          ? '没有状态为「原稿待扩写」的章节（如需重扩请点「扩写当前章」）。'
          : 'No unexpanded raw chapters remaining.',
      });
      return;
    }

    batchCancelRef.current = false;
    setFeedback(null);
    let completed = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (batchCancelRef.current) break;
        const unit = targets[i]!;
        const unitIdx = latest.units.findIndex((u) => u.id === unit.id);
        const content = await bridge.readScriptUnit(unit.id);
        const rawText = content.sourceText.trim();
        if (!rawText) continue;

        const runId = `batch-exp-${unit.id}-${Date.now().toString(36)}`;
        setAiRunningId(runId);
        setAiRunningLabel(
          zh
            ? `批量扩写 (${i + 1}/${targets.length})：${unit.code} ${unit.title}`
            : `Batch expanding (${i + 1}/${targets.length}): ${unit.code}`
        );

        const rolling = await buildRollingContextForIndex(latest, unitIdx);
        const prompt = buildChapterExpandPrompt({
          index: latest,
          preset,
          unit,
          currentText: rawText,
          ...rolling,
          dimensions,
          intensity,
          faithfulToSource,
          customInstruction: aiInstruction,
        });

        const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
        if (batchCancelRef.current) break;
        if (!res.ok || !res.stdout.trim()) {
          setFeedback({
            type: 'err',
            text: `${unit.code} 扩写中止：${res.error || res.stderr.trim() || '未知错误'}`,
          });
          break;
        }

        const saved = await bridge.saveScriptUnit({
          unitId: unit.id,
          field: 'expanded',
          content: res.stdout.trim(),
          storySummary: buildSummarySnippet(res.stdout.trim()),
        });
        latest = saved.index;
        setIndex(latest);
        if (unit.id === activeUnitId) {
          setUnitContent(saved.content);
          setExpandedDraft(saved.content.expandedText);
          setUnitDirty((prev) => ({ ...prev, expanded: false }));
        }
        completed += 1;
      }

      if (completed > 0) {
        setFeedback({
          type: 'ok',
          text: zh
            ? `批量扩写完成：已成功扩写并落盘 ${completed} 个${profile.unitLabelZh}`
            : `Batch expanded ${completed} chapter(s).`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleConvertCurrentToScript = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit) return;
    if (activeUnit.scriptStatus === 'locked') {
      setFeedback({
        type: 'err',
        text: zh ? '本章剧本已锁定，请先解锁后再重新改编。' : 'Unlock script before converting.',
      });
      return;
    }

    const storyText = expandedDraft.trim() || sourceDraft.trim();
    if (!storyText) {
      setFeedback({
        type: 'err',
        text: zh ? '本章故事内容为空，请先导入或扩写故事。' : 'Write or import chapter story first.',
      });
      return;
    }

    const runId = `to-script-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(
      zh ? `正在将 ${activeUnit.code} 改编为${profile.scriptStageLabelZh}...` : `Adapting ${activeUnit.code}...`
    );
    setAiPreview(null);
    setFeedback(null);

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const rolling = await buildRollingContextForIndex(latest, activeUnitIndex);
      const prompt = buildScreenplayConvertPrompt({
        index: latest,
        preset,
        unit: activeUnit,
        storyText,
        prevSummaries: rolling.prevSummaries,
        voiceoverPolicy,
        customInstruction: aiInstruction,
      });

      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (res.ok && res.stdout.trim()) {
        setStage('script');
        setAiPreview({
          kind: 'convert_script',
          text: res.stdout.trim(),
          sourceCharCount: countNonWhitespaceChars(storyText),
        });
      } else {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '转剧本失败' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleBatchConvertScripts = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    let latest = (await flushPendingSaves()) ?? index;
    const targets = latest.units.filter(
      (u) =>
        u.storyStatus !== 'empty' &&
        (u.scriptStatus === 'empty' || u.scriptStatus === 'stale')
    );
    if (targets.length === 0) {
      setFeedback({
        type: 'err',
        text: zh ? '没有待转换或待同步的章节。' : 'No chapters pending screenplay adaptation.',
      });
      return;
    }

    batchCancelRef.current = false;
    setFeedback(null);
    let completed = 0;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (batchCancelRef.current) break;
        const unit = targets[i]!;
        const unitIdx = latest.units.findIndex((u) => u.id === unit.id);
        const content = await bridge.readScriptUnit(unit.id);
        const storyText = content.expandedText.trim() || content.sourceText.trim();
        if (!storyText) continue;

        const runId = `batch-scr-${unit.id}-${Date.now().toString(36)}`;
        setAiRunningId(runId);
        setAiRunningLabel(
          zh
            ? `批量转剧本 (${i + 1}/${targets.length})：${unit.code} ${unit.title}`
            : `Adapting (${i + 1}/${targets.length}): ${unit.code}`
        );

        const rolling = await buildRollingContextForIndex(latest, unitIdx);
        const prompt = buildScreenplayConvertPrompt({
          index: latest,
          preset,
          unit,
          storyText,
          prevSummaries: rolling.prevSummaries,
          voiceoverPolicy,
          customInstruction: aiInstruction,
        });

        const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
        if (batchCancelRef.current) break;
        if (!res.ok || !res.stdout.trim()) {
          setFeedback({
            type: 'err',
            text: `${unit.code} 转剧本中止：${res.error || res.stderr.trim() || '未知错误'}`,
          });
          break;
        }

        const saved = await bridge.saveScriptUnit({
          unitId: unit.id,
          field: 'script',
          content: res.stdout.trim(),
        });
        latest = saved.index;
        setIndex(latest);
        if (unit.id === activeUnitId) {
          setUnitContent(saved.content);
          setScriptDraft(saved.content.scriptText);
          setUnitDirty((prev) => ({ ...prev, script: false }));
        }
        completed += 1;
      }

      if (completed > 0) {
        setFeedback({
          type: 'ok',
          text: zh
            ? `批量转剧本完成：已转换并保存 ${completed} 个${profile.unitLabelZh}`
            : `Adapted ${completed} chapter(s) to screenplay.`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handlePolishOrStressTest = async (mode: 'polish_script' | 'stress_test'): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit || !scriptDraft.trim()) return;
    const runId = `${mode}-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(
      mode === 'polish_script'
        ? zh
          ? '正在润色本章剧本...'
          : 'Polishing screenplay...'
        : zh
          ? '正在执行剧本体检（只检不改）...'
          : 'Running script stress-test...'
    );
    setAiPreview(null);
    setFeedback(null);

    try {
      const prompt =
        mode === 'polish_script'
          ? buildScriptPolishPrompt({
              index,
              unit: activeUnit,
              scriptText: scriptDraft,
              customInstruction: aiInstruction,
            })
          : buildScriptStressTestPrompt({
              index,
              unit: activeUnit,
              storyText: expandedDraft.trim() || sourceDraft.trim(),
              scriptText: scriptDraft,
            });
      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (res.ok && res.stdout.trim()) {
        setAiPreview({
          kind: mode,
          text: res.stdout.trim(),
          sourceCharCount: countNonWhitespaceChars(scriptDraft),
        });
      } else {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '智能体执行失败' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleCancelAi = async (): Promise<void> => {
    batchCancelRef.current = true;
    if (aiRunningId) {
      await window.airDirector?.cancelAgentCliRun(aiRunningId);
    }
  };

  const handleApplyAiPreview = async (mode: 'replace' | 'append'): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !aiPreview || !activeUnit) return;
    if (aiPreview.kind === 'stress_test') return;

    try {
      if (aiPreview.kind === 'expand_selection' && aiPreview.selectionRange) {
        const base = expandedDraft.trim() ? expandedDraft : sourceDraft;
        const { start, end } = aiPreview.selectionRange;
        const nextText = `${base.slice(0, start)}${aiPreview.text}${base.slice(end)}`;
        setExpandedDraft(nextText);
        const res = await bridge.saveScriptUnit({
          unitId: activeUnit.id,
          field: 'expanded',
          content: nextText,
          storySummary: buildSummarySnippet(nextText),
        });
        setIndex(res.index);
        setUnitContent(res.content);
        setUnitDirty((prev) => ({ ...prev, expanded: false }));
        setStoryViewMode('expanded');
        setSelectionRange(null);
      } else if (aiPreview.kind === 'expand_chapter') {
        const nextText =
          mode === 'append' && expandedDraft.trim()
            ? `${expandedDraft.trim()}\n\n${aiPreview.text}`
            : aiPreview.text;
        setExpandedDraft(nextText);
        const res = await bridge.saveScriptUnit({
          unitId: activeUnit.id,
          field: 'expanded',
          content: nextText,
          storySummary: buildSummarySnippet(nextText),
        });
        setIndex(res.index);
        setUnitContent(res.content);
        setUnitDirty((prev) => ({ ...prev, expanded: false }));
        setStoryViewMode('compare');
      } else {
        const nextText =
          mode === 'append' && scriptDraft.trim()
            ? `${scriptDraft.trim()}\n\n${aiPreview.text}`
            : aiPreview.text;
        setScriptDraft(nextText);
        const res = await bridge.saveScriptUnit({
          unitId: activeUnit.id,
          field: 'script',
          content: nextText,
        });
        setIndex(res.index);
        setUnitContent(res.content);
        setUnitDirty((prev) => ({ ...prev, script: false }));
        setStage('script');
      }
      setAiPreview(null);
      setFeedback({ type: 'ok', text: zh ? '已采纳并自动保存' : 'Applied and saved.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const toggleDimension = (dim: ExpansionDimension): void => {
    setDimensions((prev) =>
      prev.includes(dim) ? prev.filter((d) => d !== dim) : [...prev, dim]
    );
  };

  const handleStorySelect = (): void => {
    const el = storyTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (end > start) {
      const selected = el.value.slice(start, end);
      if (selected.trim().length >= 4) {
        setSelectionRange({ start, end, text: selected });
        return;
      }
    }
    setSelectionRange(null);
  };

  const totals = useMemo(() => {
    if (!index) return { storyChars: 0, scriptChars: 0, estSec: 0, staleCount: 0, rawCount: 0 };
    return index.units.reduce(
      (acc, u) => {
        acc.storyChars += u.storyCharCount;
        acc.scriptChars += u.scriptCharCount;
        acc.estSec += u.estimatedDurationSec;
        if (
          u.scriptStatus === 'stale' ||
          (u.storyHash && u.derivedFromStoryHash && u.storyHash !== u.derivedFromStoryHash)
        ) {
          acc.staleCount += 1;
        }
        if (u.storyStatus === 'raw') acc.rawCount += 1;
        return acc;
      },
      { storyChars: 0, scriptChars: 0, estSec: 0, staleCount: 0, rawCount: 0 }
    );
  }, [index]);

  const isActiveUnitStale = Boolean(
    activeUnit &&
      (activeUnit.scriptStatus === 'stale' ||
        (activeUnit.storyHash &&
          activeUnit.derivedFromStoryHash &&
          activeUnit.storyHash !== activeUnit.derivedFromStoryHash))
  );

  if (loading || !index) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-400">
        {zh ? '正在加载剧本工作台...' : 'Loading Script Workbench...'}
      </div>
    );
  }

  const storyLocked = activeUnit?.storyStatus === 'locked';
  const scriptLocked = activeUnit?.scriptStatus === 'locked';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeroHeader
        themeKey="storyboard"
        icon={<BookOpenText className="h-5 w-5" />}
        title={zh ? '剧本' : 'Script'}
        subtitle={
          stage === 'story'
            ? zh
              ? profile.storyStageLabelZh
              : profile.storyStageLabelEn
            : zh
              ? profile.scriptStageLabelZh
              : profile.scriptStageLabelEn
        }
        actions={
          <>
            <HeroActionButton onClick={() => setImportOpen(true)}>
              <FolderUp className="h-3.5 w-3.5" />
              <span>{zh ? '导入小说' : 'Import Text'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={() => void handleExportShootingJson()}>
              <Download className="h-3.5 w-3.5" />
              <span>{zh ? '导出 JSON' : 'Export JSON'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={() => void handleSave()}>
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>
                {saving
                  ? zh
                    ? '保存中...'
                    : 'Saving...'
                  : hasAnyDirty
                    ? zh
                      ? '保存*'
                      : 'Save*'
                    : zh
                      ? '保存'
                      : 'Save'}
              </span>
            </HeroActionButton>
            <HeroActionButton variant="primary" onClick={() => setConvertOpen(true)}>
              <Layers className="h-3.5 w-3.5" />
              <span>{zh ? '转为分镜' : 'To Storyboard'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </HeroActionButton>
          </>
        }
      />

      {/* Two-Stage Pipeline Bar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            title={zh ? '展开/折叠章节目录与故事圣经' : 'Toggle chapters sidebar'}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#141821] px-2 py-1 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
          >
            {leftOpen ? (
              <PanelLeftClose className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            )}
            <span>
              {index.structureMode === 'reel' && index.units.length <= 1
                ? zh
                  ? '单篇模式'
                  : 'Single Unit'
                : zh
                  ? `${index.units.length} ${profile.unitLabelZh}`
                  : `${index.units.length} Units`}
            </span>
          </button>

          {/* Stage Switcher */}
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d1017] p-0.5">
            <button
              type="button"
              onClick={() => setStage('story')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                stage === 'story'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>
                ① {zh ? profile.storyStageLabelZh : profile.storyStageLabelEn}
              </span>
              <span className="mono text-[10px] opacity-80">{totals.storyChars}</span>
            </button>
            <ArrowRight className="h-3 w-3 text-slate-600" />
            <button
              type="button"
              onClick={() => setStage('script')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition ${
                stage === 'script'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              <span>
                ② {zh ? profile.scriptStageLabelZh : profile.scriptStageLabelEn}
              </span>
              <span className="mono text-[10px] opacity-80">{totals.scriptChars}</span>
              {totals.staleCount > 0 && (
                <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[10px] text-amber-300">
                  {totals.staleCount} ⚠
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <span className="mono hidden sm:inline">
            {zh ? `预估片长 ≈ ${formatDuration(totals.estSec)}` : `Est. ${formatDuration(totals.estSec)}`}
          </span>
          <span className="hidden text-slate-600 sm:inline">·</span>
          <span className="hidden text-slate-500 md:inline">⌘/Ctrl + S</span>
          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#141821] px-2 py-1 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
          >
            <Bot className="h-3.5 w-3.5 text-blue-400" />
            <span>{zh ? '智能体副驾' : 'AI Copilot'}</span>
            {rightOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`mx-4 mt-2.5 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Three-Column Adaptive Workbench */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Column: Chapter Tree + Story Bible */}
        {leftOpen && (
          <aside
            className="flex w-64 shrink-0 flex-col overflow-hidden border-r"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex shrink-0 items-center justify-between border-b px-3 py-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="text-[11px] font-semibold tracking-wider text-slate-400">
                {zh ? `${profile.unitLabelZh}目录` : `${profile.unitLabelEn.toUpperCase()}S`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleToggleStructureMode()}
                  title={zh ? profile.chapterAdviceZh : profile.chapterAdviceEn}
                  className="rounded border border-white/10 bg-[#141821] px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-slate-200"
                >
                  {index.structureMode === 'reel'
                    ? zh
                      ? '单篇'
                      : 'Reel'
                    : zh
                      ? '分章'
                      : 'Multi'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateUnit()}
                  className="inline-flex items-center gap-0.5 rounded bg-blue-600/20 px-1.5 py-0.5 text-[10px] font-medium text-blue-300 hover:bg-blue-600/30"
                >
                  <Plus className="h-3 w-3" />
                  {zh ? '新章' : 'Add'}
                </button>
              </div>
            </div>

            {/* Genre chapter advice hint */}
            <div className="border-b px-3 py-2 text-[10px] leading-relaxed text-slate-400" style={{ borderColor: 'var(--border-subtle)' }}>
              {zh ? profile.chapterAdviceZh : profile.chapterAdviceEn}
            </div>

            {/* Chapter list */}
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {index.units.map((u, idx) => {
                const isSelected = u.id === activeUnit?.id;
                const stale =
                  u.scriptStatus === 'stale' ||
                  Boolean(u.storyHash && u.derivedFromStoryHash && u.storyHash !== u.derivedFromStoryHash);

                return (
                  <div
                    key={u.id}
                    onClick={() => void handleSelectUnit(u.id)}
                    className={`group cursor-pointer rounded-lg border px-2.5 py-2 transition ${
                      isSelected
                        ? 'border-blue-500/45 bg-blue-500/12'
                        : 'border-transparent bg-transparent hover:border-white/10 hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="mono shrink-0 text-[10px] font-semibold text-blue-400">
                          {u.code}
                        </span>
                        <span className="truncate text-xs font-medium text-slate-100">
                          {u.title}
                        </span>
                      </div>
                      <span className="mono shrink-0 text-[10px] text-slate-500">
                        {stage === 'story' ? u.storyCharCount : u.scriptCharCount}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <span
                          className={`rounded px-1 py-0.2 ${
                            u.storyStatus === 'locked'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : u.storyStatus === 'expanded'
                                ? 'bg-teal-500/15 text-teal-300'
                                : u.storyStatus === 'raw'
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-white/5 text-slate-500'
                          }`}
                        >
                          {zh
                            ? u.storyStatus === 'locked'
                              ? '故事🔒'
                              : u.storyStatus === 'expanded'
                                ? '已扩写'
                                : u.storyStatus === 'raw'
                                  ? '原稿'
                                  : '空故事'
                            : u.storyStatus}
                        </span>
                        <span
                          className={`rounded px-1 py-0.2 ${
                            stale
                              ? 'bg-amber-500/20 text-amber-300'
                              : u.scriptStatus === 'locked'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : u.scriptStatus === 'draft'
                                  ? 'bg-blue-500/15 text-blue-300'
                                  : 'bg-white/5 text-slate-500'
                          }`}
                        >
                          {zh
                            ? stale
                              ? '剧本⚠待同步'
                              : u.scriptStatus === 'locked'
                                ? `剧本🔒v${u.scriptVersion}`
                                : u.scriptStatus === 'draft'
                                  ? `剧本v${u.scriptVersion}`
                                  : '待转剧本'
                            : stale
                              ? 'stale'
                              : u.scriptStatus}
                        </span>
                      </div>

                      {isSelected && (
                        <div
                          className="flex items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {idx > 0 && (
                            <button
                              type="button"
                              title={zh ? '上移' : 'Move up'}
                              onClick={() => void handleMoveUnit(u.id, -1)}
                              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                          )}
                          {idx + 1 < index.units.length && (
                            <>
                              <button
                                type="button"
                                title={zh ? '下移' : 'Move down'}
                                onClick={() => void handleMoveUnit(u.id, 1)}
                                className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                title={zh ? '与下一章合并' : 'Merge with next'}
                                onClick={() => void handleMergeWithNext(u.id)}
                                className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                              >
                                <Merge className="h-3 w-3" />
                              </button>
                            </>
                          )}
                          {index.units.length > 1 && (
                            <button
                              type="button"
                              title={zh ? '删除章节' : 'Delete unit'}
                              onClick={() => void handleDeleteUnit(u.id)}
                              className="rounded p-0.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Collapsible Story Bible */}
            <div className="shrink-0 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                onClick={() => setBibleOpen((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[11px] font-semibold tracking-wider text-slate-300 hover:bg-white/[0.03]"
              >
                <span className="inline-flex items-center gap-1.5">
                  {bibleOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  {zh ? '故事圣经 (全剧共享)' : 'STORY BIBLE'}
                </span>
                {bibleDirty && <span className="text-[10px] text-amber-400">●</span>}
              </button>

              {bibleOpen && (
                <div className="max-h-72 space-y-2.5 overflow-y-auto px-3 pb-3">
                  <button
                    type="button"
                    disabled={aiRunningId !== null}
                    onClick={() => void handleExtractStoryBible()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 px-2.5 py-1.5 text-[11px] font-medium text-blue-300 hover:bg-blue-500/20 disabled:opacity-50"
                  >
                    <Sparkles className="h-3 w-3" />
                    {zh ? 'AI 从导入小说自动提取' : 'AI Extract from Novel'}
                  </button>

                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      {zh ? '一句话梗概' : 'Logline'}
                    </label>
                    <textarea
                      rows={2}
                      value={index.bible.logline}
                      onChange={(e) => {
                        setIndex((prev) =>
                          prev
                            ? { ...prev, bible: { ...prev.bible, logline: e.target.value } }
                            : prev
                        );
                        setBibleDirty(true);
                      }}
                      className="w-full resize-y rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      {zh ? '视觉风格与基调' : 'Style & Tone'}
                    </label>
                    <input
                      type="text"
                      value={index.bible.styleNotes}
                      onChange={(e) => {
                        setIndex((prev) =>
                          prev
                            ? { ...prev, bible: { ...prev.bible, styleNotes: e.target.value } }
                            : prev
                        );
                        setBibleDirty(true);
                      }}
                      className="w-full rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      {zh ? '人物与核心设定' : 'Characters & Locations'}
                    </label>
                    <textarea
                      rows={3}
                      value={index.bible.charactersNote}
                      onChange={(e) => {
                        setIndex((prev) =>
                          prev
                            ? {
                                ...prev,
                                bible: { ...prev.bible, charactersNote: e.target.value },
                              }
                            : prev
                        );
                        setBibleDirty(true);
                      }}
                      className="w-full resize-y rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      {zh ? '世界观 / 背景约束' : 'World & Rules'}
                    </label>
                    <textarea
                      rows={2}
                      value={index.bible.worldNotes}
                      onChange={(e) => {
                        setIndex((prev) =>
                          prev
                            ? { ...prev, bible: { ...prev.bible, worldNotes: e.target.value } }
                            : prev
                        );
                        setBibleDirty(true);
                      }}
                      className="w-full resize-y rounded-md border border-white/10 bg-[#11141b] px-2 py-1.5 text-[11px] text-slate-100 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Center Column: Immersive Editor & Side-by-Side Comparison */}
        <section className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[#0f1115]">
          {activeUnit && (
            <div
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
              style={{ background: '#131720', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="mono rounded bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-blue-300">
                  {activeUnit.code}
                </span>
                <input
                  type="text"
                  defaultValue={activeUnit.title}
                  key={`${activeUnit.id}-${activeUnit.title}`}
                  onBlur={(e) => {
                    if (e.target.value.trim() && e.target.value.trim() !== activeUnit.title) {
                      void handleRenameUnit(activeUnit.id, e.target.value);
                    }
                  }}
                  className="min-w-[140px] max-w-[260px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-slate-100 outline-none hover:border-white/10 focus:border-blue-500 focus:bg-[#0d1017]"
                />
                <span className="mono text-[11px] text-slate-400">
                  {stage === 'story'
                    ? zh
                      ? `原稿 ${countNonWhitespaceChars(sourceDraft)} 字 · 扩写 ${countNonWhitespaceChars(expandedDraft)} 字`
                      : `Raw ${countNonWhitespaceChars(sourceDraft)} · Exp ${countNonWhitespaceChars(expandedDraft)}`
                    : zh
                      ? `${countNonWhitespaceChars(scriptDraft)} 字 · v${String(activeUnit.scriptVersion).padStart(3, '0')}`
                      : `${countNonWhitespaceChars(scriptDraft)} chars · v${String(activeUnit.scriptVersion).padStart(3, '0')}`}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {stage === 'story' ? (
                  <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#0d1017] p-0.5 text-[11px]">
                    {(
                      [
                        ['expanded', zh ? '扩写稿' : 'Expanded'],
                        ['compare', zh ? '原稿对照' : 'Compare'],
                        ['source', zh ? '原稿' : 'Raw Source'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setStoryViewMode(mode)}
                        className={`rounded-md px-2 py-0.5 transition ${
                          storyViewMode === mode
                            ? 'bg-blue-600/25 text-blue-200'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setScriptViewMode((m) => (m === 'edit' ? 'compare_story' : 'edit'))
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                        scriptViewMode === 'compare_story'
                          ? 'border-blue-500/40 bg-blue-500/15 text-blue-200'
                          : 'border-white/10 bg-[#171c27] text-slate-300 hover:text-white'
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      {zh ? '对照小说' : 'Compare Story'}
                    </button>

                    {unitContent && unitContent.scriptVersions.length > 1 && (
                      <div className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#171c27] px-2 py-0.5 text-[11px] text-slate-300">
                        <History className="h-3 w-3 text-slate-400" />
                        <select
                          value={viewingVersion ?? activeUnit.scriptVersion}
                          onChange={(e) => void handleViewScriptVersion(Number(e.target.value))}
                          className="mono bg-transparent text-[11px] text-slate-200 outline-none"
                        >
                          {unitContent.scriptVersions.map((ver) => (
                            <option key={ver} value={ver} className="bg-[#141821]">
                              v{String(ver).padStart(3, '0')}
                              {ver === activeUnit.scriptVersion ? (zh ? ' (当前)' : ' (current)') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}

                {!(stage === 'story' ? storyLocked : scriptLocked) && (
                  <button
                    type="button"
                    onClick={() => void handleSplitAtCursor()}
                    title={zh ? '在光标处拆分为两个章节' : 'Split chapter at cursor'}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#171c27] px-2 py-1 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
                  >
                    <Scissors className="h-3 w-3" />
                    <span className="hidden xl:inline">{zh ? '拆章' : 'Split'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleToggleLock(stage)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                    (stage === 'story' ? storyLocked : scriptLocked)
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                      : 'border-white/10 bg-[#171c27] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {(stage === 'story' ? storyLocked : scriptLocked) ? (
                    <>
                      <Lock className="h-3 w-3" />
                      <span>{zh ? '已锁定 · 解锁' : 'Locked · Unlock'}</span>
                    </>
                  ) : (
                    <>
                      <LockOpen className="h-3 w-3" />
                      <span>{zh ? '锁定确认稿' : 'Lock Draft'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Contextual banners inside editor */}
          {stage === 'script' && isActiveUnitStale && activeUnit && (
            <div className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                {zh
                  ? '本章上游故事内容已更新，当前剧本可能滞后。可仅重新改编本章，不影响其他章节。'
                  : 'Upstream story changed; this screenplay chapter may be out of sync.'}
              </span>
              {!scriptLocked && (
                <button
                  type="button"
                  disabled={aiRunningId !== null}
                  onClick={() => void handleConvertCurrentToScript()}
                  className="shrink-0 rounded-md bg-amber-500/25 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/35 disabled:opacity-50"
                >
                  {zh ? '重新改编本章' : 'Re-adapt Chapter'}
                </button>
              )}
            </div>
          )}

          {stage === 'story' && selectionRange && !storyLocked && (
            <div className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-blue-500/35 bg-blue-500/10 px-3 py-1.5 text-xs text-blue-200">
              <span>
                {zh
                  ? `已选中 ${countNonWhitespaceChars(selectionRange.text)} 字片段，可原地加入细节与心理活动`
                  : `Selected ${countNonWhitespaceChars(selectionRange.text)} chars for targeted expansion`}
              </span>
              <button
                type="button"
                disabled={aiRunningId !== null}
                onClick={() => void handleExpandSelection()}
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3" />
                {zh ? '划词扩写选中段' : 'Expand Selection'}
              </button>
            </div>
          )}

          {stage === 'story' && !sourceDraft.trim() && !expandedDraft.trim() && (
            <div className="mx-4 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-blue-500/30 bg-blue-500/[0.06] px-4 py-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-medium text-slate-200">
                  {zh ? '从 Gemini / 豆包导入纯文字小说开始创作' : 'Start by importing your external novel or short story'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {zh
                    ? '支持上传 .txt/.md 或一键粘贴，自动识别分章、留存原始底稿并由智能体深度扩写细节与心理活动。'
                    : 'Upload .txt/.md or paste plain text; auto-splits chapters while keeping raw source read-only.'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
              >
                <FolderUp className="h-3.5 w-3.5" />
                {zh ? '导入小说 / 粘贴纯文本' : 'Import / Paste Text'}
              </button>
            </div>
          )}

          {stage === 'story' && sourceDraft.trim() && !expandedDraft.trim() && !storyLocked && (
            <div className="mx-4 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
              <span>
                {zh
                  ? `已载入外部原稿（${countNonWhitespaceChars(sourceDraft)} 字）。点击右侧「AI 扩写当前章」自动加入环境细节与人物心理活动。`
                  : `Raw source loaded (${countNonWhitespaceChars(sourceDraft)} chars). Run AI Expand on the right.`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setExpandedDraft(sourceDraft);
                  setUnitDirty((prev) => ({ ...prev, expanded: true }));
                  setStoryViewMode('expanded');
                }}
                className="rounded-md border border-sky-400/30 bg-sky-500/15 px-2.5 py-1 text-[11px] text-sky-100 hover:bg-sky-500/25"
              >
                {zh ? '复制原稿到扩写区手改' : 'Copy Raw to Expanded'}
              </button>
            </div>
          )}

          {/* Main Editor Area */}
          <div className="flex-1 min-h-0 overflow-hidden p-4">
            {loadingUnit ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                {zh ? '加载章节内容...' : 'Loading chapter...'}
              </div>
            ) : stage === 'story' ? (
              storyViewMode === 'compare' ? (
                <div className="grid h-full grid-cols-1 gap-3 lg:grid-cols-2">
                  <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#11151e]">
                    <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-slate-400">
                      <span>{zh ? '外部原始底稿 (参考基准)' : 'Original Source'}</span>
                      <span className="mono">{countNonWhitespaceChars(sourceDraft)} 字</span>
                    </div>
                    <textarea
                      readOnly={storyLocked}
                      value={sourceDraft}
                      onChange={(e) => {
                        setSourceDraft(e.target.value);
                        setUnitDirty((prev) => ({ ...prev, source: true }));
                      }}
                      placeholder={zh ? '外部导入的小说原稿将显示在这里...' : 'Imported raw source...'}
                      className="flex-1 resize-none bg-transparent p-4 text-[13px] leading-7 text-slate-300 placeholder:text-slate-600 outline-none"
                    />
                  </div>
                  <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-blue-500/25 bg-[#141821]">
                    <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-blue-300">
                      <span>{zh ? '扩写定稿 (细节 · 心理 · 动作)' : 'Expanded Story'}</span>
                      <span className="mono">{countNonWhitespaceChars(expandedDraft)} 字</span>
                    </div>
                    <textarea
                      ref={storyTextareaRef}
                      readOnly={storyLocked}
                      value={expandedDraft}
                      onSelect={handleStorySelect}
                      onChange={(e) => {
                        setExpandedDraft(e.target.value);
                        setUnitDirty((prev) => ({ ...prev, expanded: true }));
                      }}
                      placeholder={
                        zh
                          ? '点击右侧「AI 扩写当前章」，或在左侧对照原稿直接在此扩写故事细节与心理活动...'
                          : 'Run AI Expand or write expanded story here...'
                      }
                      className="flex-1 resize-none bg-transparent p-4 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none"
                    />
                  </div>
                </div>
              ) : storyViewMode === 'source' ? (
                <textarea
                  ref={storyTextareaRef}
                  readOnly={storyLocked}
                  value={sourceDraft}
                  onSelect={handleStorySelect}
                  onChange={(e) => {
                    setSourceDraft(e.target.value);
                    setUnitDirty((prev) => ({ ...prev, source: true }));
                  }}
                  placeholder={zh ? '原始小说文本（可从顶部「导入小说」载入或直接粘贴）...' : 'Raw source text...'}
                  className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
                />
              ) : (
                <textarea
                  ref={storyTextareaRef}
                  readOnly={storyLocked}
                  value={expandedDraft}
                  onSelect={handleStorySelect}
                  onChange={(e) => {
                    setExpandedDraft(e.target.value);
                    setUnitDirty((prev) => ({ ...prev, expanded: true }));
                  }}
                  placeholder={
                    zh
                      ? '在这里精修扩写后的章节正文（选中任意段落可触发「划词扩写」）...\n\n若刚导入原始小说，可切换到「原稿对照」视图，或直接点击右侧「AI 扩写当前章」。'
                      : 'Edit expanded chapter story here...'
                  }
                  className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
                />
              )
            ) : scriptViewMode === 'compare_story' ? (
              <div className="grid h-full grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#11151e]">
                  <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-slate-400">
                    <span>{zh ? '本章小说正文 (只读对照)' : 'Chapter Story (Read-only)'}</span>
                    <span className="mono">
                      {countNonWhitespaceChars(expandedDraft.trim() || sourceDraft.trim())} 字
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto whitespace-pre-wrap p-4 text-[13px] leading-7 text-slate-300">
                    {expandedDraft.trim() || sourceDraft.trim() || (
                      <span className="text-slate-600">{zh ? '本章暂无故事内容' : 'Empty story'}</span>
                    )}
                  </div>
                </div>
                <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-blue-500/25 bg-[#141821]">
                  <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-blue-300">
                    <span>
                      {viewingVersion
                        ? zh
                          ? `历史快照 v${String(viewingVersion).padStart(3, '0')} (只读)`
                          : `Snapshot v${String(viewingVersion).padStart(3, '0')}`
                        : zh
                          ? `${profile.scriptStageLabelZh}正文`
                          : profile.scriptStageLabelEn}
                    </span>
                    <span className="mono">
                      {countNonWhitespaceChars(viewingVersion ? viewingVersionText : scriptDraft)} 字
                    </span>
                  </div>
                  <textarea
                    ref={scriptTextareaRef}
                    readOnly={scriptLocked || viewingVersion !== null}
                    value={viewingVersion !== null ? viewingVersionText : scriptDraft}
                    onChange={(e) => {
                      setScriptDraft(e.target.value);
                      setUnitDirty((prev) => ({ ...prev, script: true }));
                    }}
                    placeholder={
                      zh
                        ? '点击右侧「将本章小说转为剧本」，自动将环境细节与心理活动外化为可拍的分场剧本...'
                        : 'Convert chapter story into screenplay...'
                    }
                    className="flex-1 resize-none bg-transparent p-4 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none"
                  />
                </div>
              </div>
            ) : (
              <textarea
                ref={scriptTextareaRef}
                readOnly={scriptLocked || viewingVersion !== null}
                value={viewingVersion !== null ? viewingVersionText : scriptDraft}
                onChange={(e) => {
                  setScriptDraft(e.target.value);
                  setUnitDirty((prev) => ({ ...prev, script: true }));
                }}
                placeholder={
                  zh
                    ? `在这里编写或审阅${profile.scriptStageLabelZh}（推荐使用 ## SC01 场次标题，写清 [画面]、[动作]、[对白]、[音效]）...\n\n也可以直接点击右侧「将本章小说转为剧本」，由智能体一键改编。`
                    : 'Write or review chapter screenplay here...'
                }
                className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
            )}
          </div>
        </section>

        {/* Right Column: AI Director Copilot */}
        {rightOpen && (
          <aside
            className="flex w-80 shrink-0 flex-col gap-3.5 overflow-y-auto border-l p-4"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-300">
                <Bot className="h-3.5 w-3.5 text-blue-400" />
                {stage === 'story'
                  ? zh
                    ? '故事扩写智能体'
                    : 'STORY EXPANSION AI'
                  : zh
                    ? '剧本改编智能体'
                    : 'SCREENPLAY AI'}
              </div>
              <SelectMenu
                value={selectedAgentId}
                onChange={(val) => setSelectedAgentId(val as AgentCliProvider)}
                ariaLabel={zh ? '选择智能体' : 'Select CLI Agent'}
                align="right"
                minMenuWidth={150}
                options={AGENT_CLI_PROVIDERS.map((id) => ({
                  value: id,
                  label: agentSettings?.agents[id].name ?? id.toUpperCase(),
                }))}
                triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-200 hover:border-white/20"
              />
            </div>

            {/* Rolling context indicator */}
            <div className="rounded-lg border border-white/10 bg-[#11151e] px-2.5 py-2 text-[11px] text-slate-400">
              <div className="flex items-center gap-1.5 font-medium text-slate-300">
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                {zh ? '连贯上下文自动注入' : 'Rolling Context Active'}
              </div>
              <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">
                {zh
                  ? `已挂载故事圣经${activeUnitIndex > 0 ? ` + 前 ${activeUnitIndex} 章提要与上章尾段` : ''}，防止长篇扩写串戏遗忘。`
                  : `Injecting Story Bible${activeUnitIndex > 0 ? ` + ${activeUnitIndex} prior chapter summaries` : ''}.`}
              </p>
            </div>

            {stage === 'story' ? (
              <div className="space-y-3">
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-slate-300">
                    {zh ? '扩写重点维度（多选）' : 'Expansion Dimensions'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_DIMENSIONS.map((dim) => {
                      const active = dimensions.includes(dim);
                      return (
                        <button
                          key={dim}
                          type="button"
                          onClick={() => toggleDimension(dim)}
                          className={`rounded-md border px-2 py-1 text-[11px] transition ${
                            active
                              ? 'border-blue-500/50 bg-blue-500/20 text-blue-200'
                              : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {zh ? EXPANSION_DIMENSION_LABELS[dim].zh : EXPANSION_DIMENSION_LABELS[dim].en}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-slate-300">
                    {zh ? '扩写幅度' : 'Expansion Intensity'}
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['light', zh ? '微调 ~1.2x' : 'Light'],
                        ['standard', zh ? '标准 ~2x' : 'Standard'],
                        ['deep', zh ? '深度 ~3x' : 'Deep'],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setIntensity(k)}
                        className={`rounded-md border py-1 text-[11px] transition ${
                          intensity === k
                            ? 'border-blue-500/50 bg-blue-500/20 text-blue-200'
                            : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#141821] px-2.5 py-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={faithfulToSource}
                    onChange={(e) => setFaithfulToSource(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>{zh ? '严守原著主线与结局（仅丰富细节）' : 'Stay faithful to source plot'}</span>
                </label>

                <input
                  type="text"
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  placeholder={zh ? '补充指令（如：加强悬疑压迫感、慢节奏）' : 'Optional instruction...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    disabled={aiRunningId !== null || storyLocked}
                    onClick={() => void handleExpandCurrentChapter()}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {zh ? 'AI 扩写当前章' : 'Expand Current Chapter'}
                  </button>
                  {index.units.length > 1 && (
                    <button
                      type="button"
                      disabled={aiRunningId !== null || totals.rawCount === 0}
                      onClick={() => void handleBatchExpand()}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-200 disabled:opacity-50"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {zh
                        ? `批量逐章扩写 (${totals.rawCount} 章待扩)`
                        : `Batch Expand (${totals.rawCount})`}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {preset === 'film' && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-slate-300">
                      {zh ? '小说心理活动改编策略' : 'Psychology Adaptation'}
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setVoiceoverPolicy('visual_first')}
                        className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition ${
                          voiceoverPolicy === 'visual_first'
                            ? 'border-blue-500/50 bg-blue-500/15 text-blue-200'
                            : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <div className="font-medium">
                          {zh ? '动作与微表情外化优先（推荐）' : 'Visual Externalization First'}
                        </div>
                        <div className="mt-0.5 text-[10px] opacity-75">
                          {zh ? 'Show, Don\'t Tell：将内心戏转为可拍画面与潜台词' : 'Convert thoughts into shootable actions'}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setVoiceoverPolicy('allow_vo')}
                        className={`rounded-lg border px-2.5 py-2 text-left text-[11px] transition ${
                          voiceoverPolicy === 'allow_vo'
                            ? 'border-blue-500/50 bg-blue-500/15 text-blue-200'
                            : 'border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <div className="font-medium">
                          {zh ? '外化为主 + 允许关键画外音 (V.O.)' : 'Visual + Selective Voiceover'}
                        </div>
                        <div className="mt-0.5 text-[10px] opacity-75">
                          {zh ? '适合文艺片、悬疑独白或第一人称视角' : 'Preserve key inner monologues as V.O.'}
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  placeholder={zh ? '改编指令（如：控制在3场内、快剪节奏）' : 'Optional adaptation instruction...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    disabled={aiRunningId !== null || scriptLocked}
                    onClick={() => void handleConvertCurrentToScript()}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <Film className="h-3.5 w-3.5" />
                    {zh ? `将本章转为${profile.scriptStageLabelZh}` : 'Adapt Chapter to Screenplay'}
                  </button>
                  {index.units.length > 1 && (
                    <button
                      type="button"
                      disabled={aiRunningId !== null}
                      onClick={() => void handleBatchConvertScripts()}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-200 disabled:opacity-50"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {zh ? '批量转换待改编章节' : 'Batch Adapt Pending'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={aiRunningId !== null || scriptLocked || !scriptDraft.trim()}
                    onClick={() => void handlePolishOrStressTest('polish_script')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-200 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {zh ? '润色优化本章节奏与对白' : 'Polish Pacing & Dialogue'}
                  </button>
                  <button
                    type="button"
                    disabled={aiRunningId !== null || !scriptDraft.trim()}
                    onClick={() => void handlePolishOrStressTest('stress_test')}
                    className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {zh ? '剧本体检（只检不改）' : 'Script Stress-Test (Read-only)'}
                  </button>
                </div>
              </div>
            )}

            {/* Running status banner */}
            {aiRunningId && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-500/35 bg-blue-500/10 px-2.5 py-2 text-[11px] text-blue-200">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span className="truncate">{aiRunningLabel || (zh ? '智能体处理中...' : 'Working...')}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCancelAi()}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/25"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  {zh ? '停止' : 'Stop'}
                </button>
              </div>
            )}

            {/* AI Output Preview / Stress-Test Report Card */}
            {aiPreview && (
              <div className="space-y-2 rounded-xl border border-blue-500/35 bg-[#0d1017] p-3">
                <div className="flex items-center justify-between text-[11px] font-medium text-blue-300">
                  <span>
                    {aiPreview.kind === 'stress_test'
                      ? zh
                        ? '剧本体检报告（只检不改）'
                        : 'Diagnostic Report'
                      : zh
                        ? 'AI 结果预览'
                        : 'AI Result Preview'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAiPreview(null)}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    ✕
                  </button>
                </div>

                {aiPreview.kind !== 'stress_test' && (
                  <div className="mono text-[10px] text-slate-400">
                    {zh
                      ? `原 ${aiPreview.sourceCharCount} 字 → 新 ${countNonWhitespaceChars(aiPreview.text)} 字`
                      : `${aiPreview.sourceCharCount} → ${countNonWhitespaceChars(aiPreview.text)} chars`}
                  </div>
                )}

                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-200">
                  {aiPreview.text}
                </pre>

                {aiPreview.kind !== 'stress_test' && (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleApplyAiPreview('replace')}
                      className="flex-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500"
                    >
                      {aiPreview.kind === 'expand_selection'
                        ? zh
                          ? '原位替换选中段'
                          : 'Replace Selection'
                        : zh
                          ? '采纳并保存'
                          : 'Apply & Save'}
                    </button>
                    {aiPreview.kind !== 'expand_selection' && (
                      <button
                        type="button"
                        onClick={() => void handleApplyAiPreview('append')}
                        className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-[#242a38]"
                      >
                        {zh ? '追加' : 'Append'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* External Novel Import & Split Modal */}
      <ImportNovelModal
        open={importOpen}
        zh={zh}
        unitLabel={zh ? profile.unitLabelZh : profile.unitLabelEn}
        selectedAgentId={selectedAgentId}
        hasExistingContent={totals.storyChars > 0}
        onClose={() => setImportOpen(false)}
        onCommitted={(nextIndex) => {
          setIndex(nextIndex);
          const firstImported = nextIndex.units[0];
          if (firstImported) {
            setActiveUnitId(firstImported.id);
          }
          if (nextIndex.units.length > 1) setLeftOpen(true);
          setStage('story');
          setStoryViewMode('compare');
          setFeedback({
            type: 'ok',
            text: zh
              ? `导入成功：当前共 ${nextIndex.units.length} 个${profile.unitLabelZh}，原稿已安全归档`
              : `Imported ${nextIndex.units.length} unit(s).`,
          });
        }}
      />

      {/* Convert Script -> Storyboard Modal */}
      <ConvertStoryboardModal
        open={convertOpen}
        zh={zh}
        preset={preset}
        index={index}
        activeUnit={activeUnit}
        selectedAgentId={selectedAgentId}
        agentDisplayName={agentSettings?.agents[selectedAgentId].name ?? selectedAgentId}
        onBeforeImport={async () => {
          await flushPendingSaves();
        }}
        onClose={() => setConvertOpen(false)}
        onImported={() => {
          setConvertOpen(false);
          setActiveRoute('workbench');
        }}
      />
    </div>
  );
}
