import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  Columns2,
  Feather,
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
  PenTool,
  Plus,
  Quote,
  Save,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  SCRIPT_PRESET_PROFILES,
  StoryboardImportPayloadSchema,
  countNonWhitespaceChars,
  formatScriptBibleDocument,
  parseScriptBibleDocument,
  type AgentCliProvider,
  type AgentCliSettings,
  type PresetId,
  type ProjectScriptIndexV2,
  type ScreenplayVoiceoverPolicy,
  type ScriptUnitContent,
  type ScriptUnitMeta,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';
import { StoryConceptModal } from '../asset-pool/StoryConceptModal';
import { ImportNovelModal } from './ImportNovelModal';
import {
  buildAiStoryboardPrompt,
  buildChapterExpandPrompt,
  buildScreenplayConvertPrompt,
  buildScriptPolishPrompt,
  buildScriptStressTestPrompt,
  buildSelectionExpandPrompt,
  buildSmartSegmentPrompt,
  buildStoryBibleExtractPrompt,
  buildSummarySnippet,
  extractJsonFromAgentOutput,
  resolveSmartSegments,
} from './scriptPrompts';

type StageTab = 'story' | 'script';
type ScriptViewMode = 'edit' | 'compare_story';
type AiPreviewKind =
  | 'expand_chapter'
  | 'expand_selection'
  | 'polish_script'
  | 'stress_test';

export function ScriptView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setChapters = useAppStore((s) => s.setChapters);
  const setShots = useAppStore((s) => s.setShots);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const setPreferredProjectAssetCategory = useAppStore((s) => s.setPreferredProjectAssetCategory);
  const zh = language === 'zh';

  const preset: PresetId = activeProject?.preset ?? 'film';
  const profile = SCRIPT_PRESET_PROFILES[preset];

  const [index, setIndex] = useState<ProjectScriptIndexV2 | null>(null);
  const [activeUnitId, setActiveUnitId] = useState<string | null>(null);
  const [unitContent, setUnitContent] = useState<ScriptUnitContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingUnit, setLoadingUnit] = useState(false);

  // Dirty draft buffers for current active unit + bible
  const [expandedDraft, setExpandedDraft] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  const [unitDirty, setUnitDirty] = useState<{
    expanded: boolean;
    script: boolean;
  }>({ expanded: false, script: false });
  const [bibleDirty, setBibleDirty] = useState(false);
  const [bibleDocDraft, setBibleDocDraft] = useState('');
  const [saving, setSaving] = useState(false);

  // Historical version viewer for script
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [viewingVersionText, setViewingVersionText] = useState<string>('');

  // Layout & Stage
  const [stage, setStage] = useState<StageTab>('story');
  const [scriptViewMode, setScriptViewMode] = useState<ScriptViewMode>('edit');
  const [leftOpen, setLeftOpen] = useState<boolean>(profile.supportsChaptersByDefault);
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [bibleOpen, setBibleOpen] = useState<boolean>(false);
  const setFeedback = useCallback(
    (next: { type: 'ok' | 'err'; text: string } | null): void => {
      useAppStore.getState().setGlobalToast(next ? { tone: next.type, text: next.text } : null);
    },
    []
  );

  // Selection state for targeted optimization, quote-to-copilot & cursor split
  const storyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const aiPromptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectionRange, setSelectionRange] = useState<{
    stage: StageTab;
    start: number;
    end: number;
    text: string;
  } | null>(null);
  const [quotedSelection, setQuotedSelection] = useState<{
    stage: StageTab;
    start: number;
    end: number;
    text: string;
  } | null>(null);

  // CLI Agent & Copilot config
  const [agentSettings, setAgentSettings] = useState<AgentCliSettings | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>('dsh');
  const [faithfulToSource, setFaithfulToSource] = useState<boolean>(true);
  const [voiceoverPolicy, setVoiceoverPolicy] =
    useState<ScreenplayVoiceoverPolicy>('visual_first');
  const [aiInstruction, setAiInstruction] = useState('');

  // AI run & batch state (synced with global store so tasks survive route switches)
  const activeAiTask = useAppStore((s) => s.activeAiTask);
  const aiRunningId = activeAiTask?.runId ?? null;
  const aiRunningLabel = activeAiTask?.label ?? '';
  const setAiRunningId = useCallback((runId: string | null): void => {
    const prev = useAppStore.getState().activeAiTask;
    if (!runId) {
      useAppStore.getState().setActiveAiTask(null);
      return;
    }
    const isCopilotPromptTask =
      runId.startsWith('expand-ch-') ||
      runId.startsWith('expand-sel-') ||
      runId.startsWith('polish_script-') ||
      runId.startsWith('stress_test-');
    useAppStore.getState().setActiveAiTask({
      runId,
      label: prev?.label ?? '',
      scope: isCopilotPromptTask ? 'copilot' : 'global',
    });
  }, []);
  const setAiRunningLabel = useCallback((label: string): void => {
    const prev = useAppStore.getState().activeAiTask;
    if (prev) {
      useAppStore.getState().setActiveAiTask({ runId: prev.runId, label, scope: prev.scope });
    }
  }, []);
  const batchCancelRef = useRef<boolean>(false);
  const [aiPreview, setAiPreview] = useState<{
    kind: AiPreviewKind;
    text: string;
    sourceCharCount: number;
    selectionRange?: { stage: StageTab; start: number; end: number };
  } | null>(null);

  // Modals
  const [importOpen, setImportOpen] = useState(false);
  const [conceptModalOpen, setConceptModalOpen] = useState(false);
  const [pendingOverwriteUnit, setPendingOverwriteUnit] = useState<ScriptUnitMeta | null>(null);

  const activeUnit: ScriptUnitMeta | null = useMemo(() => {
    if (!index || !activeUnitId) return index?.units[0] ?? null;
    return index.units.find((u) => u.id === activeUnitId) ?? index.units[0] ?? null;
  }, [index, activeUnitId]);

  const activeUnitIndex = useMemo(() => {
    if (!index || !activeUnit) return -1;
    return index.units.findIndex((u) => u.id === activeUnit.id);
  }, [index, activeUnit]);

  const hasAnyDirty = unitDirty.expanded || unitDirty.script || bibleDirty;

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
    setQuotedSelection(null);

    void Promise.all([bridge.getScriptIndex(), bridge.getAgentCliSettings()])
      .then(([loadedIndex, cliSettings]) => {
        if (!active) return;
        setIndex(loadedIndex);
        setAgentSettings(cliSettings);
        setSelectedAgentId(cliSettings.defaultAgentId);
        if (loadedIndex) {
          setBibleDocDraft(formatScriptBibleDocument(loadedIndex.bible));
          setLeftOpen(true);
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
        setExpandedDraft(content.expandedText || content.sourceText);
        setScriptDraft(content.scriptText);
        setUnitDirty({ expanded: false, script: false });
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
          bible: parseScriptBibleDocument(bibleDocDraft),
        });
        setBibleDirty(false);
      }

      if (activeUnit) {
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
        setUnitDirty({ expanded: false, script: false });
      }

      setIndex(latestIndex);
      return latestIndex;
    } finally {
      setSaving(false);
    }
  }, [index, bibleDirty, bibleDocDraft, activeUnit, unitDirty, expandedDraft, scriptDraft]);

  const handleSaveStory = useCallback(async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit) return;
    setFeedback(null);
    setSaving(true);
    try {
      let latestIndex = index;
      if (bibleDirty) {
        latestIndex = await bridge.saveScriptIndex({
          title: latestIndex.title,
          structureMode: latestIndex.structureMode,
          bible: parseScriptBibleDocument(bibleDocDraft),
        });
        setBibleDirty(false);
      }
      if (activeUnit.storyStatus !== 'locked') {
        const res = await bridge.saveScriptUnit({
          unitId: activeUnit.id,
          field: 'expanded',
          content: expandedDraft,
          storySummary: buildSummarySnippet(expandedDraft),
        });
        latestIndex = res.index;
        setUnitContent(res.content);
        setUnitDirty((prev) => ({ ...prev, expanded: false }));
      }
      setIndex(latestIndex);
      setFeedback({
        type: 'ok',
        text: zh ? '已保存故事内容' : 'Story saved.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }, [index, bibleDirty, bibleDocDraft, activeUnit, expandedDraft, zh]);

  const handleSaveGlobalBrief = useCallback(async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    setFeedback(null);
    setSaving(true);
    try {
      const updated = await bridge.saveScriptIndex({
        title: index.title,
        structureMode: index.structureMode,
        bible: parseScriptBibleDocument(bibleDocDraft),
      });
      setIndex(updated);
      setBibleDocDraft(formatScriptBibleDocument(updated.bible));
      setBibleDirty(false);
      setFeedback({
        type: 'ok',
        text: zh ? '已保存全局设定' : 'Global brief saved.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }, [index, bibleDocDraft, zh]);

  const handleSaveScript = useCallback(async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit) return;
    setFeedback(null);
    setSaving(true);
    try {
      if (activeUnit.scriptStatus !== 'locked') {
        const res = await bridge.saveScriptUnit({
          unitId: activeUnit.id,
          field: 'script',
          content: scriptDraft,
        });
        setIndex(res.index);
        setUnitContent(res.content);
        setUnitDirty((prev) => ({ ...prev, script: false }));
      }
      setFeedback({
        type: 'ok',
        text: zh ? '已保存剧本内容' : 'Script saved.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }, [index, activeUnit, scriptDraft, zh]);

  // Cmd/Ctrl + S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (stage === 'story') {
          void handleSaveStory();
        } else {
          void handleSaveScript();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, handleSaveStory, handleSaveScript]);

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
    setQuotedSelection(null);
    setActiveUnitId(nextUnitId);
  };

  const handleCreateUnit = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    try {
      await flushPendingSaves();
      const nextNum = index.units.length + 1;
      const defaultTitle = zh ? `第 ${nextNum} 段` : `Section ${nextNum}`;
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
      setExpandedDraft(refreshed.expandedText || refreshed.sourceText);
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
    const currentText = stage === 'script' ? scriptDraft : expandedDraft;
    if (offset <= 0 || offset >= currentText.length) {
      setFeedback({
        type: 'err',
        text: zh
          ? '请先将光标点击在正文中间需要拆分的位置，再点击「拆分」。'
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
      setExpandedDraft(refreshed.expandedText || refreshed.sourceText);
      setScriptDraft(refreshed.scriptText);
      setLeftOpen(true);
      setFeedback({
        type: 'ok',
        text: zh ? '已从光标位置拆分为两个段落' : 'Split section at cursor.',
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

  const handleSmartSegmentAll = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    setFeedback(null);

    const defaultAgent = agentSettings?.defaultAgentId ?? selectedAgentId;
    const runId = `smart-segment-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? '正在智能分段并提炼标题...' : 'Smart segmenting & titling...');

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const allParts: string[] = [];
      for (const u of latest.units) {
        const c = await bridge.readScriptUnit(u.id);
        const text = (c.expandedText.trim() || c.sourceText.trim()).trim();
        if (text) allParts.push(text);
      }

      const fullText = allParts.join('\n\n').trim();
      const paragraphs = fullText
        .split(/\r?\n+/)
        .map((p) => p.trim())
        .filter(Boolean);

      if (paragraphs.length === 0) {
        setFeedback({
          type: 'err',
          text: zh ? '当前没有可供分段的故事正文，请先输入或导入内容。' : 'No story text to segment.',
        });
        return;
      }

      const prompt = buildSmartSegmentPrompt(paragraphs, latest.title, {
        promptSettings: useAppStore.getState().promptSettings,
        videoType: preset,
        agentId: defaultAgent,
      });
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: defaultAgent,
        prompt,
      });

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || res.stderr.trim() || (zh ? '智能分段失败' : 'Smart segmentation failed.'),
        });
        return;
      }

      const parsed = extractJsonFromAgentOutput(res.stdout) as {
        segments?: Array<{ title?: unknown; startParagraph?: unknown; endParagraph?: unknown }>;
      };
      const rawSegments = Array.isArray(parsed?.segments) ? parsed.segments : [];
      const segments = resolveSmartSegments(paragraphs, rawSegments);

      if (segments.length === 0) {
        setFeedback({
          type: 'err',
          text: zh ? '智能体未返回有效的分段结果，请重试。' : 'Agent returned no valid segments.',
        });
        return;
      }

      const nextIndex = await bridge.commitSplitScriptUnits({
        mode: 'replace',
        units: segments.map((seg) => ({
          title: seg.title,
          sourceText: seg.text,
        })),
      });

      setIndex(nextIndex);
      const firstUnit = nextIndex.units[0] ?? null;
      setActiveUnitId(firstUnit?.id ?? null);
      if (firstUnit) {
        const refreshed = await bridge.readScriptUnit(firstUnit.id);
        setUnitContent(refreshed);
        setExpandedDraft(refreshed.expandedText || refreshed.sourceText);
        setScriptDraft(refreshed.scriptText);
        setUnitDirty({ expanded: false, script: false });
      }
      setStage('story');
      setFeedback({
        type: 'ok',
        text: zh
          ? `智能分段完成：已划分为 ${nextIndex.units.length} 个段落并提炼标题`
          : `Smart segmented into ${nextIndex.units.length} titled sections.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleExtractStoryBible = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    setFeedback(null);
    const runId = `extract-bible-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? '正在从正文提炼全局设定...' : 'Extracting Global Brief...');

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const sampleParts: string[] = [];
      for (const u of latest.units.slice(0, 6)) {
        const c = await bridge.readScriptUnit(u.id);
        const text = c.expandedText.trim() || c.sourceText.trim();
        if (text) sampleParts.push(`## ${u.title}\n${text.slice(0, 2200)}`);
      }
      if (sampleParts.length === 0) {
        setFeedback({ type: 'err', text: zh ? '请先导入或输入故事内容后再提取。' : 'Import story first.' });
        return;
      }
      const prompt = buildStoryBibleExtractPrompt(latest.title, preset, sampleParts.join('\n\n'), {
        promptSettings: useAppStore.getState().promptSettings,
        videoType: preset,
        agentId: selectedAgentId,
      });
      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '提取失败' });
        return;
      }
      const parsed = extractJsonFromAgentOutput(res.stdout) as Partial<ProjectScriptIndexV2['bible']>;
      const mergedFields = {
        logline: typeof parsed.logline === 'string' ? parsed.logline : latest.bible.logline,
        styleNotes:
          typeof parsed.styleNotes === 'string' ? parsed.styleNotes : latest.bible.styleNotes,
        charactersNote:
          typeof parsed.charactersNote === 'string'
            ? parsed.charactersNote
            : latest.bible.charactersNote,
        worldNotes:
          typeof parsed.worldNotes === 'string' ? parsed.worldNotes : latest.bible.worldNotes,
      };
      const formattedDoc = formatScriptBibleDocument({ ...mergedFields, document: '' });
      const updated = await bridge.saveScriptIndex({
        bible: {
          ...mergedFields,
          document: formattedDoc,
        },
      });
      setIndex(updated);
      setBibleDocDraft(formatScriptBibleDocument(updated.bible));
      setBibleDirty(false);
      setBibleOpen(true);
      setFeedback({ type: 'ok', text: zh ? '已自动提炼并保存全局设定' : 'Global brief extracted.' });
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
    const baseText = expandedDraft.trim();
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
        dimensions: profile.defaultDimensions,
        intensity: 'standard',
        faithfulToSource,
        customInstruction: aiInstruction,
        promptSettings: useAppStore.getState().promptSettings,
        agentId: selectedAgentId,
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

  const handleExpandSelection = async (
    target?: { stage: StageTab; start: number; end: number; text: string } | null
  ): Promise<void> => {
    const sel = target ?? quotedSelection ?? selectionRange;
    const bridge = window.airDirector;
    if (!bridge || !index || !activeUnit || !sel || !sel.text.trim()) return;
    const fullText = sel.stage === 'script' ? scriptDraft : expandedDraft;
    const runId = `expand-sel-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiRunningLabel(zh ? '正在优化引用片段...' : 'Refining quoted selection...');
    setAiPreview(null);
    setFeedback(null);

    try {
      const prompt = buildSelectionExpandPrompt({
        index,
        unit: activeUnit,
        fullText,
        selectedText: sel.text,
        dimensions: profile.defaultDimensions,
        customInstruction: aiInstruction,
        preset,
        promptSettings: useAppStore.getState().promptSettings,
        agentId: selectedAgentId,
      });
      const res = await bridge.runAgentCliTask({ runId, agentId: selectedAgentId, prompt });
      if (res.ok && res.stdout.trim()) {
        setAiPreview({
          kind: 'expand_selection',
          text: res.stdout.trim(),
          sourceCharCount: countNonWhitespaceChars(sel.text),
          selectionRange: { stage: sel.stage, start: sel.start, end: sel.end },
        });
      } else {
        setFeedback({ type: 'err', text: res.error || res.stderr.trim() || '局部优化失败' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleQuoteSelectionToSidebar = (): void => {
    if (!selectionRange || !selectionRange.text.trim()) return;
    setQuotedSelection({ ...selectionRange });
    setRightOpen(true);
    setSelectionRange(null);
    window.requestAnimationFrame(() => {
      aiPromptTextareaRef.current?.focus();
    });
  };

  const requestConvertUnit = (unit: ScriptUnitMeta): void => {
    if (unit.scriptStatus === 'locked') {
      setFeedback({
        type: 'err',
        text: zh ? '该段剧本已锁定，请先解锁后再转换。' : 'Unlock script before converting.',
      });
      return;
    }
    const hasExistingScript =
      unit.scriptStatus !== 'empty' ||
      unit.scriptCharCount > 0 ||
      (unit.id === activeUnitId && scriptDraft.trim().length > 0);
    if (hasExistingScript) {
      setPendingOverwriteUnit(unit);
      return;
    }
    void handleConvertUnitDirectly(unit);
  };

  const handleConvertUnitDirectly = async (unit: ScriptUnitMeta): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;
    if (unit.scriptStatus === 'locked') {
      setFeedback({
        type: 'err',
        text: zh ? '该段剧本已锁定，请先解锁后再转换。' : 'Unlock script before converting.',
      });
      return;
    }

    const runId = `direct-to-script-${unit.id}`;
    setAiRunningId(runId);
    setAiRunningLabel(
      zh ? `正在将「${unit.title}」转换为剧本...` : `Converting "${unit.title}" to script...`
    );
    setFeedback(null);

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const unitIdx = latest.units.findIndex((u) => u.id === unit.id);
      const content = await bridge.readScriptUnit(unit.id);
      const storyText = (content.expandedText.trim() || content.sourceText.trim()).trim();
      if (!storyText) {
        setFeedback({
          type: 'err',
          text: zh ? '该段故事内容为空，请先编写或导入故事。' : 'Section story is empty.',
        });
        return;
      }

      const rolling = await buildRollingContextForIndex(latest, Math.max(0, unitIdx));
      const targetAgent = agentSettings?.defaultAgentId ?? selectedAgentId;
      const prompt = buildScreenplayConvertPrompt({
        index: latest,
        preset,
        unit,
        storyText,
        prevSummaries: rolling.prevSummaries,
        voiceoverPolicy,
        customInstruction: aiInstruction,
        promptSettings: useAppStore.getState().promptSettings,
        agentId: targetAgent,
      });

      const res = await bridge.runAgentCliTask({
        runId,
        agentId: targetAgent,
        prompt,
      });
      if (!res.ok || !res.stdout.trim()) {
        setFeedback({
          type: 'err',
          text: res.error || res.stderr.trim() || (zh ? '转剧本失败' : 'Script conversion failed.'),
        });
        return;
      }

      const saved = await bridge.saveScriptUnit({
        unitId: unit.id,
        field: 'script',
        content: res.stdout.trim(),
      });
      setIndex(saved.index);
      if (unit.id === activeUnitId) {
        setUnitContent(saved.content);
        setScriptDraft(saved.content.scriptText);
        setViewingVersion(null);
        setViewingVersionText('');
        setUnitDirty((prev) => ({ ...prev, script: false }));
      }
      setFeedback({
        type: 'ok',
        text: zh ? `已将「${unit.title}」生成为剧本` : `Generated script for "${unit.title}".`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
      setAiRunningLabel('');
    }
  };

  const handleGenerateStoryboardForUnit = async (unit: ScriptUnitMeta): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !index) return;

    const runId = `unit-to-sb-${unit.id}`;
    setAiRunningId(runId);
    setAiRunningLabel(
      zh ? `正在根据「${unit.title}」生成分镜场景...` : `Generating storyboard for "${unit.title}"...`
    );
    setFeedback(null);

    try {
      const latest = (await flushPendingSaves()) ?? index;
      const content = await bridge.readScriptUnit(unit.id);
      const scriptText = content.scriptText.trim();
      const storyText = (content.expandedText.trim() || content.sourceText.trim()).trim();
      if (!scriptText) {
        setFeedback({
          type: 'err',
          text: zh
            ? '该段尚未生成剧本，请先在「故事」页点击「转成剧本」。'
            : 'Convert this section to a script from the Story tab first.',
        });
        return;
      }

      const targetAgent = agentSettings?.defaultAgentId ?? selectedAgentId;
      const prompt = buildAiStoryboardPrompt(
        latest,
        [{ unit, storyText, scriptText }],
        preset,
        {
          promptSettings: useAppStore.getState().promptSettings,
          videoType: preset,
          agentId: targetAgent,
        }
      );
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: targetAgent,
        prompt,
      });
      if (!res.ok || !res.stdout.trim()) {
        setFeedback({
          type: 'err',
          text: res.error || res.stderr.trim() || (zh ? '生成分镜失败' : 'Storyboard generation failed.'),
        });
        return;
      }

      const rawJson = extractJsonFromAgentOutput(res.stdout);
      const parsed = StoryboardImportPayloadSchema.safeParse(rawJson);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        setFeedback({
          type: 'err',
          text: zh
            ? `智能体返回的分镜格式校验失败：${first?.path.join('.') || 'root'} ${first?.message ?? ''}`
            : `Invalid storyboard payload: ${first?.message ?? ''}`,
        });
        return;
      }

      // Allocate non-colliding scene codes so generating for different sections never overwrites existing scenes
      const existingChapters = await bridge.listChapters();
      const usedCodes = new Set(existingChapters.map((c) => c.code.toUpperCase()));
      const prefix = preset === 'film' ? 'SC' : SCRIPT_PRESET_PROFILES[preset].codePrefix;
      let seq = 1;
      const nextFreeCode = (): string => {
        while (usedCodes.has(`${prefix}${String(seq).padStart(2, '0')}`.toUpperCase())) {
          seq += 1;
        }
        const code = `${prefix}${String(seq).padStart(2, '0')}`;
        usedCodes.add(code.toUpperCase());
        seq += 1;
        return code;
      };

      const unitIdx = latest.units.findIndex((u) => u.id === unit.id);
      const sourceUnitLabel = `${String(Math.max(1, unitIdx + 1)).padStart(2, '0')} ${unit.title}`;

      const normalizedPayload = {
        ...parsed.data,
        chapters: parsed.data.chapters.map((ch) => ({
          ...ch,
          sourceUnitId: unit.id,
          sourceUnitTitle: sourceUnitLabel,
          code: usedCodes.has(ch.code.toUpperCase()) ? nextFreeCode() : (() => {
            usedCodes.add(ch.code.toUpperCase());
            return ch.code;
          })(),
        })),
      };

      const imported = await bridge.importStoryboard(normalizedPayload);
      const [nextChapters, nextShots] = await Promise.all([
        bridge.listChapters(),
        bridge.listAllShots(),
      ]);
      setChapters(nextChapters);
      setShots(nextShots);
      const lastCreated = nextChapters[nextChapters.length - 1];
      if (lastCreated) {
        setSelectedChapterId(lastCreated.id);
      }

      setFeedback({
        type: 'ok',
        text: zh
          ? `已根据「${unit.title}」生成 ${imported.chaptersUpserted} 个分镜场景，共 ${imported.shotsUpserted} 个镜头`
          : `Generated ${imported.chaptersUpserted} scene(s) and ${imported.shotsUpserted} shot(s) for "${unit.title}".`,
      });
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
      const promptSettings = useAppStore.getState().promptSettings;
      const prompt =
        mode === 'polish_script'
          ? buildScriptPolishPrompt({
              index,
              unit: activeUnit,
              scriptText: scriptDraft,
              customInstruction: aiInstruction,
              preset,
              promptSettings,
              agentId: selectedAgentId,
            })
          : buildScriptStressTestPrompt({
              index,
              unit: activeUnit,
              storyText: expandedDraft.trim(),
              scriptText: scriptDraft,
              preset,
              promptSettings,
              agentId: selectedAgentId,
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
        const { stage: selStage, start, end } = aiPreview.selectionRange;
        if (selStage === 'script') {
          const nextText = `${scriptDraft.slice(0, start)}${aiPreview.text}${scriptDraft.slice(end)}`;
          setScriptDraft(nextText);
          const res = await bridge.saveScriptUnit({
            unitId: activeUnit.id,
            field: 'script',
            content: nextText,
          });
          setIndex(res.index);
          setUnitContent(res.content);
          setUnitDirty((prev) => ({ ...prev, script: false }));
        } else {
          const nextText = `${expandedDraft.slice(0, start)}${aiPreview.text}${expandedDraft.slice(end)}`;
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
        }
        setSelectionRange(null);
        setQuotedSelection(null);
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
      setAiInstruction('');
      setFeedback({ type: 'ok', text: zh ? '已采纳并自动保存' : 'Applied and saved.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleStorySelect = (): void => {
    const el = storyTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (end > start) {
      const selected = el.value.slice(start, end);
      if (selected.trim().length >= 2) {
        setSelectionRange({ stage: 'story', start, end, text: selected });
        return;
      }
    }
    setSelectionRange(null);
  };

  const handleScriptSelect = (): void => {
    const el = scriptTextareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (end > start) {
      const selected = el.value.slice(start, end);
      if (selected.trim().length >= 2) {
        setSelectionRange({ stage: 'script', start, end, text: selected });
        return;
      }
    }
    setSelectionRange(null);
  };

  const totals = useMemo(() => {
    if (!index) return { storyChars: 0, scriptChars: 0, estSec: 0, staleCount: 0 };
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
        return acc;
      },
      { storyChars: 0, scriptChars: 0, estSec: 0, staleCount: 0 }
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
        icon={<Feather className="h-5 w-5" />}
        title={zh ? '创作' : 'Create'}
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
            <HeroActionButton onClick={() => setBibleOpen(true)}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{zh ? '全局设定' : 'Global Brief'}</span>
              {bibleDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
            </HeroActionButton>
            <HeroActionButton onClick={() => setConceptModalOpen(true)}>
              <PenTool className="h-3.5 w-3.5 text-violet-400" />
              <span>{zh ? '素描/白模' : 'Sketches & Clay'}</span>
            </HeroActionButton>
          </>
        }
      />

      {/* Two-Stage Pipeline Bar */}
      <div
        className="flex h-11 shrink-0 flex-nowrap items-center justify-between gap-2 border-b px-4"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            title={zh ? '展开/折叠段落目录' : 'Toggle sections sidebar'}
            aria-label={zh ? '展开/折叠段落目录' : 'Toggle sections sidebar'}
            className="inline-flex items-center justify-center rounded-md border border-white/10 bg-[#141821] p-1.5 text-slate-300 hover:border-white/20 hover:text-white"
          >
            {leftOpen ? (
              <PanelLeftClose className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            )}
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
              <span>{zh ? '故事' : 'Story'}</span>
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
              <span>{zh ? '剧本' : 'Script'}</span>
              {totals.staleCount > 0 && (
                <span
                  title={zh ? '有段落的故事已更新，剧本待同步' : 'Some scripts are out of sync'}
                  className="h-1.5 w-1.5 rounded-full bg-amber-400"
                />
              )}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setRightOpen((v) => !v)}
          title={zh ? '展开/折叠智能体副驾' : 'Toggle AI copilot sidebar'}
          aria-label={zh ? '展开/折叠智能体副驾' : 'Toggle AI copilot sidebar'}
          className="inline-flex items-center justify-center rounded-md border border-white/10 bg-[#141821] p-1.5 text-slate-300 hover:border-white/20 hover:text-white"
        >
          {rightOpen ? (
            <PanelRightClose className="h-3.5 w-3.5" />
          ) : (
            <PanelRightOpen className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Three-Column Adaptive Workbench */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Column: Chapter Tree + Story Bible */}
        {leftOpen && (
          <aside
            className="flex w-64 shrink-0 flex-col overflow-hidden border-r"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex h-10 shrink-0 items-center justify-between border-b px-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <span className="text-[11px] font-semibold tracking-wider text-slate-400">
                {zh ? '段落目录' : 'SECTIONS'}
              </span>
              {stage === 'story' && (
                <button
                  type="button"
                  onClick={() => void handleCreateUnit()}
                  className="inline-flex items-center gap-0.5 rounded bg-blue-600/20 px-1.5 py-0.5 text-[10px] font-medium text-blue-300 hover:bg-blue-600/30"
                >
                  <Plus className="h-3 w-3" />
                  {zh ? '新增' : 'Add'}
                </button>
              )}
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
                    className={`group flex h-[60px] cursor-pointer flex-col justify-between rounded-lg border px-2.5 py-2 transition ${
                      isSelected
                        ? 'border-blue-500/45 bg-blue-500/12'
                        : 'border-transparent bg-transparent hover:border-white/10 hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex h-5 items-center gap-1.5">
                      <span className="mono shrink-0 text-[10px] font-semibold text-blue-400">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate text-xs font-medium text-slate-100">
                        {u.title}
                      </span>
                    </div>

                    <div className="flex h-5 items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 text-[10px] leading-none">
                        {u.storyStatus === 'locked' && (
                          <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-emerald-300">
                            {zh ? '故事🔒' : 'Story 🔒'}
                          </span>
                        )}
                        <span
                          className={`rounded px-1 py-0.5 ${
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

                      {isSelected &&
                        (stage === 'story' ? (
                          <div
                            className="flex h-5 items-center gap-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {idx > 0 && (
                              <button
                                type="button"
                                title={zh ? '上移' : 'Move up'}
                                onClick={() => void handleMoveUnit(u.id, -1)}
                                className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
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
                                  className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  title={zh ? '与下一段合并' : 'Merge with next'}
                                  onClick={() => void handleMergeWithNext(u.id)}
                                  className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white"
                                >
                                  <Merge className="h-3 w-3" />
                                </button>
                              </>
                            )}
                            {index.units.length > 1 && (
                              <button
                                type="button"
                                title={zh ? '删除段落' : 'Delete section'}
                                onClick={() => void handleDeleteUnit(u.id)}
                                className="flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <div
                            className="flex h-5 items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={
                                aiRunningId !== null ||
                                (u.scriptStatus === 'empty' &&
                                  u.scriptCharCount === 0 &&
                                  !(u.id === activeUnitId && scriptDraft.trim().length > 0))
                              }
                              title={
                                u.scriptStatus === 'empty' && u.scriptCharCount === 0
                                  ? zh
                                    ? '请先在故事页将本章转成剧本'
                                    : 'Convert this chapter to script from Story first'
                                  : zh
                                    ? '根据当前剧本生成分镜场景与镜头'
                                    : 'Generate storyboard scenes & shots from this script'
                              }
                              onClick={() => void handleGenerateStoryboardForUnit(u)}
                              className="inline-flex h-5 items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-45"
                            >
                              {aiRunningId === `unit-to-sb-${u.id}` ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Layers className="h-2.5 w-2.5" />
                              )}
                              <span>{zh ? '分镜' : 'Shots'}</span>
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Bottom Smart Segment Action (Story stage only) */}
            {stage === 'story' && (
              <div
                className="shrink-0 border-t p-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  disabled={aiRunningId !== null}
                  onClick={() => void handleSmartSegmentAll()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-300 transition hover:bg-blue-500/20 disabled:opacity-50"
                >
                  {aiRunningId?.startsWith('smart-segment-') ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {aiRunningId?.startsWith('smart-segment-')
                      ? zh
                        ? '智能分段中...'
                        : 'Segmenting...'
                      : zh
                        ? '智能分段'
                        : 'Smart Segment'}
                  </span>
                </button>
              </div>
            )}
          </aside>
        )}

        {/* Center Column: Immersive Editor & Side-by-Side Comparison */}
        <section className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[#0f1115]">
          {activeUnit && (
            <div
              className="flex h-10 shrink-0 flex-nowrap items-center justify-between gap-2 border-b px-4"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="mono rounded bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-blue-300">
                  {String(
                    Math.max(
                      1,
                      index.units.findIndex((u) => u.id === activeUnit.id) + 1
                    )
                  ).padStart(2, '0')}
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
              </div>

              <div className="flex items-center gap-1.5">
                {stage === 'script' && (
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
                      <SelectMenu
                        value={String(viewingVersion ?? activeUnit.scriptVersion)}
                        onChange={(val) => void handleViewScriptVersion(Number(val))}
                        ariaLabel={zh ? '剧本历史版本' : 'Script Versions'}
                        align="right"
                        minMenuWidth={140}
                        triggerClassName="mono rounded-md border border-white/10 bg-[#171c27] px-2 py-1 text-[11px] text-slate-200 hover:border-white/20"
                        options={unitContent.scriptVersions.map((ver) => ({
                          value: String(ver),
                          label: `v${String(ver).padStart(3, '0')}${
                            ver === activeUnit.scriptVersion ? (zh ? ' (当前)' : ' (current)') : ''
                          }`,
                          leading: <History className="h-3 w-3 shrink-0 text-slate-400" />,
                        }))}
                      />
                    )}
                  </>
                )}

                {stage === 'story' ? (
                  <>
                    {!storyLocked && (
                      <button
                        type="button"
                        onClick={() => void handleSplitAtCursor()}
                        title={zh ? '在光标处拆分为两段' : 'Split section at cursor'}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#171c27] px-2 py-1 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
                      >
                        <Scissors className="h-3 w-3" />
                        <span className="hidden xl:inline">{zh ? '拆分' : 'Split'}</span>
                      </button>
                    )}

                    <button
                      key="save-story"
                      type="button"
                      disabled={saving || storyLocked}
                      onClick={() => void handleSaveStory()}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        unitDirty.expanded || bibleDirty
                          ? 'border-blue-500/40 bg-blue-600 text-white hover:bg-blue-500'
                          : 'border-white/10 bg-[#171c27] text-slate-200 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {saving ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Save className="h-3 w-3" />
                      )}
                      <span>
                        {saving
                          ? zh
                            ? '保存中...'
                            : 'Saving...'
                          : unitDirty.expanded || bibleDirty
                            ? zh
                              ? '保存*'
                              : 'Save*'
                            : zh
                              ? '保存'
                              : 'Save'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleLock('story')}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                        storyLocked
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'border-white/10 bg-[#171c27] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {storyLocked ? (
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

                    <span className="mx-0.5 h-3.5 w-px bg-white/10" aria-hidden="true" />

                    <button
                      type="button"
                      disabled={
                        aiRunningId !== null ||
                        activeUnit.scriptStatus === 'locked' ||
                        !expandedDraft.trim()
                      }
                      title={
                        activeUnit.scriptStatus === 'locked'
                          ? zh
                            ? '该章剧本已锁定，请先在剧本页解锁后再转换'
                            : 'Unlock script in Script tab before converting'
                          : !expandedDraft.trim()
                            ? zh
                              ? '请先编写或导入本章故事内容'
                              : 'Write or import chapter story first'
                            : zh
                              ? '将当前故事章节转换为对应剧本章节'
                              : 'Convert this story chapter into its screenplay chapter'
                      }
                      onClick={() => requestConvertUnit(activeUnit)}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-45"
                    >
                      {aiRunningId === `direct-to-script-${activeUnit.id}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      <span>
                        {aiRunningId === `direct-to-script-${activeUnit.id}`
                          ? zh
                            ? '转换中...'
                            : 'Converting...'
                          : zh
                            ? '转成剧本'
                            : 'To Script'}
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      key="save-script"
                      type="button"
                      disabled={saving || scriptLocked || viewingVersion !== null}
                      onClick={() => void handleSaveScript()}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        unitDirty.script
                          ? 'border-blue-500/40 bg-blue-600 text-white hover:bg-blue-500'
                          : 'border-white/10 bg-[#171c27] text-slate-200 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {saving ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Save className="h-3 w-3" />
                      )}
                      <span>
                        {saving
                          ? zh
                            ? '保存中...'
                            : 'Saving...'
                          : unitDirty.script
                            ? zh
                              ? '保存*'
                              : 'Save*'
                            : zh
                              ? '保存'
                              : 'Save'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleLock('script')}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                        scriptLocked
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'border-white/10 bg-[#171c27] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      {scriptLocked ? (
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
                  </>
                )}
              </div>
            </div>
          )}

          {/* Contextual banners inside editor */}
          {stage === 'script' && isActiveUnitStale && activeUnit && (
            <div className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                {zh
                  ? '本章上游故事内容已更新，当前剧本可能滞后。请在「故事」页重新执行「转成剧本」。'
                  : 'Upstream story changed; this screenplay chapter may be out of sync. Re-convert it from the Story tab.'}
              </span>
              <button
                type="button"
                onClick={() => setStage('story')}
                className="shrink-0 rounded-md bg-amber-500/25 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/35"
              >
                {zh ? '前往故事页' : 'Go to Story'}
              </button>
            </div>
          )}

          {/* Main Editor Area */}
          <div className="relative flex-1 min-h-0 overflow-hidden p-4">
            {selectionRange &&
              ((stage === 'story' && !storyLocked) || (stage === 'script' && !scriptLocked && viewingVersion === null)) && (
                <div
                  className="toast-enter absolute bottom-7 right-7 z-20 flex items-center gap-2 rounded-xl border border-blue-500/40 px-3 py-1.5 text-xs backdrop-blur-xl"
                  style={{
                    background: 'var(--bg-elevated)',
                    color: 'var(--text-primary)',
                    boxShadow: 'var(--shadow-float)',
                  }}
                >
                  <span className="text-[11px] text-slate-400">
                    {zh
                      ? `已选 ${countNonWhitespaceChars(selectionRange.text)} 字`
                      : `${countNonWhitespaceChars(selectionRange.text)} chars`}
                  </span>
                  <button
                    type="button"
                    onClick={handleQuoteSelectionToSidebar}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-blue-500"
                  >
                    <Quote className="h-3 w-3" />
                    {zh ? '引用到智能体' : 'Quote to AI'}
                  </button>
                </div>
              )}
            {activeUnit && !loadingUnit && !selectionRange && (
              <div
                className="mono pointer-events-none select-none absolute bottom-7 right-7 z-10 rounded-full border px-2.5 py-0.5 text-[11px] text-slate-400 backdrop-blur-md"
                style={{
                  background: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  opacity: 0.85,
                }}
              >
                {stage === 'story'
                  ? zh
                    ? `${countNonWhitespaceChars(expandedDraft)} 字`
                    : `${countNonWhitespaceChars(expandedDraft)} chars`
                  : zh
                    ? `${countNonWhitespaceChars(viewingVersion !== null ? viewingVersionText : scriptDraft)} 字 · v${String(viewingVersion ?? activeUnit.scriptVersion).padStart(3, '0')}`
                    : `${countNonWhitespaceChars(viewingVersion !== null ? viewingVersionText : scriptDraft)} chars · v${String(viewingVersion ?? activeUnit.scriptVersion).padStart(3, '0')}`}
              </div>
            )}
            {loadingUnit ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                {zh ? '加载章节内容...' : 'Loading chapter...'}
              </div>
            ) : stage === 'story' ? (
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
                    ? '在这里编写或精修故事正文（选中任意段落可引用到右侧智能体进行修改或扩写）...'
                    : 'Write or refine your story here (select any passage to quote to the AI copilot)...'
                }
                className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 pb-12 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
            ) : scriptViewMode === 'compare_story' ? (
              <div className="grid h-full grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#11151e]">
                  <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3.5 py-2 text-[11px] text-slate-400">
                    <span>{zh ? '本章小说正文 (只读对照)' : 'Chapter Story (Read-only)'}</span>
                    <span className="mono">
                      {countNonWhitespaceChars(expandedDraft.trim())} 字
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto whitespace-pre-wrap p-4 text-[13px] leading-7 text-slate-300">
                    {expandedDraft.trim() || (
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
                    onSelect={handleScriptSelect}
                    onChange={(e) => {
                      setScriptDraft(e.target.value);
                      setUnitDirty((prev) => ({ ...prev, script: true }));
                    }}
                    placeholder={
                      zh
                        ? '请先在「故事」页点击「转成剧本」，或直接在此编写可拍的分场剧本...'
                        : 'Convert this chapter from the Story tab, or write the screenplay directly...'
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
                onSelect={handleScriptSelect}
                onChange={(e) => {
                  setScriptDraft(e.target.value);
                  setUnitDirty((prev) => ({ ...prev, script: true }));
                }}
                placeholder={
                  zh
                    ? `在这里编写或审阅${profile.scriptStageLabelZh}（推荐使用 ## SC01 场次标题，写清 [画面]、[动作]、[对白]、[音效]）...\n\n也可以在「故事」页点击「转成剧本」，由智能体一键转换。`
                    : 'Write or review chapter screenplay here, or convert it from the Story tab...'
                }
                className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 pb-12 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
            )}
          </div>
        </section>

        {/* Right Column: AI Director Copilot */}
        {rightOpen && (
          <aside
            className="flex w-80 shrink-0 flex-col overflow-hidden border-l"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-300">
                <Bot className="h-3.5 w-3.5 text-blue-400" />
                {stage === 'story'
                  ? zh
                    ? '故事智能体'
                    : 'STORY AI'
                  : zh
                    ? '剧本智能体'
                    : 'SCREENPLAY AI'}
              </div>
              <SelectMenu
                value={selectedAgentId}
                onChange={(val) => setSelectedAgentId(val as AgentCliProvider)}
                ariaLabel={zh ? '选择智能体' : 'Select Agent'}
                align="right"
                minMenuWidth={150}
                options={AGENT_CLI_PROVIDERS.map((id) => ({
                  value: id,
                  label: agentSettings?.agents[id].name ?? id.toUpperCase(),
                }))}
                triggerClassName="rounded-md border border-white/10 bg-[#11141b] px-2 py-1 text-[11px] text-slate-200 hover:border-white/20"
              />
            </div>

            <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden p-3.5">
              {/* Quoted Selection Context Card */}
              {quotedSelection && (
                <div className="shrink-0 rounded-xl border border-blue-500/35 bg-blue-500/[0.07] p-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-300">
                      <Quote className="h-3 w-3" />
                      {zh
                        ? `引用片段 · ${countNonWhitespaceChars(quotedSelection.text)} 字`
                        : `Quoted · ${countNonWhitespaceChars(quotedSelection.text)} chars`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuotedSelection(null)}
                      title={zh ? '移除引用' : 'Remove quote'}
                      className="flex h-4 w-4 items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-slate-200"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  <p className="line-clamp-3 border-l-2 border-blue-500/60 pl-2 text-[11px] leading-relaxed text-slate-300">
                    {quotedSelection.text}
                  </p>
                </div>
              )}

              {/* Primary Area: Prompt Input */}
              <div
                className={`flex flex-col ${
                  aiPreview ? 'h-28 shrink-0' : 'flex-1 min-h-[160px]'
                }`}
              >
                <textarea
                  ref={aiPromptTextareaRef}
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && aiRunningId === null) {
                      e.preventDefault();
                      if (quotedSelection) {
                        void handleExpandSelection(quotedSelection);
                      } else if (stage === 'story' && !storyLocked) {
                        void handleExpandCurrentChapter();
                      } else if (stage === 'script' && !scriptLocked && scriptDraft.trim()) {
                        void handlePolishOrStressTest('polish_script');
                      }
                    }
                  }}
                  placeholder={
                    quotedSelection
                      ? zh
                        ? '说明如何修改或优化上面的引用片段...\n例如：精简冗余描写、改成更紧张的对白、补充环境与微动作细节。'
                        : 'Describe how to refine the quoted selection...'
                      : stage === 'story'
                        ? zh
                          ? '输入扩写、润色或优化思路（⌘/Ctrl + Enter 执行）...\n例如：扩写至 2 倍篇幅并加强雨夜压迫感，或精简本段节奏、优化人物对白。'
                          : 'Describe how to expand, polish, or refine this section...'
                        : zh
                          ? '输入润色或优化要求（⌘/Ctrl + Enter 执行）...\n例如：控制在 3 个场次内，节奏紧凑，用动作与微表情替代内心独白。'
                          : 'Describe how to polish or refine this screenplay section...'
                  }
                  className="flex-1 w-full resize-none rounded-xl border border-white/10 bg-[#11141b] p-3 text-xs leading-6 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>

              {/* Minimal Auxiliary Options (Story stage) */}
              {stage === 'story' && (
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-0.5">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400 hover:text-slate-200">
                    <input
                      type="checkbox"
                      checked={faithfulToSource}
                      onChange={(e) => setFaithfulToSource(e.target.checked)}
                      className="accent-blue-500"
                    />
                    <span>{zh ? '严守原著主线与结局' : 'Stay faithful to source plot'}</span>
                  </label>
                  {preset === 'film' && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400 hover:text-slate-200">
                      <input
                        type="checkbox"
                        checked={voiceoverPolicy === 'allow_vo'}
                        onChange={(e) =>
                          setVoiceoverPolicy(e.target.checked ? 'allow_vo' : 'visual_first')
                        }
                        className="accent-blue-500"
                      />
                      <span>{zh ? '转剧本允许画外音 (V.O.)' : 'Allow voiceover (V.O.)'}</span>
                    </label>
                  )}
                </div>
              )}

              {/* Running status banner (Copilot prompt tasks only) */}
              {activeAiTask?.scope === 'copilot' && (
                <div className="flex shrink-0 items-center justify-between gap-2 rounded-lg border border-blue-500/35 bg-blue-500/10 px-2.5 py-2 text-[11px] text-blue-200">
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
                <div className="flex min-h-0 flex-1 flex-col gap-2 rounded-xl border border-blue-500/35 bg-[#0d1017] p-3">
                  <div className="flex shrink-0 items-center justify-between text-[11px] font-medium text-blue-300">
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
                    <div className="mono shrink-0 text-[10px] text-slate-400">
                      {zh
                        ? `原 ${aiPreview.sourceCharCount} 字 → 新 ${countNonWhitespaceChars(aiPreview.text)} 字`
                        : `${aiPreview.sourceCharCount} → ${countNonWhitespaceChars(aiPreview.text)} chars`}
                    </div>
                  )}

                  <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-200">
                    {aiPreview.text}
                  </pre>

                  {aiPreview.kind !== 'stress_test' && (
                    <div className="flex shrink-0 gap-1.5">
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

              {/* Bottom Action Footer */}
              <div
                className="shrink-0 space-y-1.5 border-t pt-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {quotedSelection ? (
                  <button
                    type="button"
                    disabled={aiRunningId !== null}
                    onClick={() => void handleExpandSelection(quotedSelection)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {zh ? 'AI 优化引用片段' : 'Refine Quoted Selection'}
                  </button>
                ) : stage === 'story' ? (
                  <button
                    type="button"
                    disabled={aiRunningId !== null || storyLocked}
                    onClick={() => void handleExpandCurrentChapter()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {zh ? 'AI 扩写 / 优化当前段' : 'Expand / Refine Section'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={aiRunningId !== null || scriptLocked || !scriptDraft.trim()}
                    onClick={() => void handlePolishOrStressTest('polish_script')}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {zh ? 'AI 润色当前段剧本' : 'Polish Current Script'}
                  </button>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Global Brief Slide-Over Sidebar */}
      {bibleOpen && (
        <div className="titlebar-no-drag fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
            onClick={() => setBibleOpen(false)}
          />
          <aside
            className="relative z-10 flex h-full w-full max-w-lg flex-col border-l shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-blue-400" />
                  <h2 className="text-sm font-semibold text-slate-100">
                    {zh ? '全局设定' : 'Global Brief'}
                  </h2>
                  {bibleDirty && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                      {zh ? '未保存' : 'Unsaved'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {zh
                    ? '全片共享的梗概、视觉风格、人物与世界观约束，AI 创作时自动引用。'
                    : 'Shared canon injected into every AI generation across all sections.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBibleOpen(false)}
                aria-label={zh ? '关闭全局设定' : 'Close global brief'}
                className="rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={aiRunningId !== null}
                  onClick={() => void handleExtractStoryBible()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/35 bg-blue-500/10 px-2.5 py-1.5 text-[11px] font-medium text-blue-300 hover:bg-blue-500/20 disabled:opacity-50"
                >
                  {aiRunningId?.startsWith('extract-bible-') ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>{zh ? 'AI 从正文自动提取' : 'AI Auto-Extract'}</span>
                </button>
                {!bibleDocDraft.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setBibleDocDraft(
                        zh
                          ? '## 故事梗概\n\n\n## 视觉风格与基调\n\n\n## 人物与核心设定\n\n\n## 世界观与背景约束\n'
                          : '## Logline\n\n\n## Visual Style & Tone\n\n\n## Characters & Core Setup\n\n\n## World & Rules\n'
                      );
                      setBibleDirty(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#171c27] px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
                  >
                    {zh ? '插入分段模板' : 'Insert Template'}
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveGlobalBrief()}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                  bibleDirty
                    ? 'border-blue-500/40 bg-blue-600 text-white hover:bg-blue-500'
                    : 'border-white/10 bg-[#171c27] text-slate-200 hover:border-white/25 hover:text-white'
                }`}
              >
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
                    : bibleDirty
                      ? zh
                        ? '保存设定*'
                        : 'Save*'
                      : zh
                        ? '保存设定'
                        : 'Save'}
                </span>
              </button>
            </div>

            <div className="flex flex-1 min-h-0 flex-col p-5">
              <textarea
                value={bibleDocDraft}
                onChange={(e) => {
                  setBibleDocDraft(e.target.value);
                  setBibleDirty(true);
                }}
                placeholder={
                  zh
                    ? '用分段文本统一描述全片设定，例如：\n\n## 故事梗概\n一句话或一段话概括核心主线与结局方向。\n\n## 视觉风格与基调\n画面气质、色调、光影、镜头语言与节奏。\n\n## 人物与核心设定\n主要角色姓名、外貌特征、性格与人物关系。\n\n## 世界观与背景约束\n时代背景、关键场景与不可违背的规则约束。'
                    : 'Describe shared project canon in structured paragraphs:\n\n## Logline\n...\n\n## Visual Style & Tone\n...\n\n## Characters & Core Setup\n...\n\n## World & Rules\n...'
                }
                className="flex-1 w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-4 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  {zh ? '支持使用 ## 标题分段落组织内容' : 'Use ## headings to organize sections'}
                </span>
                <span className="mono">
                  {zh
                    ? `${countNonWhitespaceChars(bibleDocDraft)} 字`
                    : `${countNonWhitespaceChars(bibleDocDraft)} chars`}
                </span>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Overwrite Existing Script Confirmation Modal */}
      <ModalDialog
        open={Boolean(pendingOverwriteUnit)}
        onClose={() => setPendingOverwriteUnit(null)}
        closeLabel={zh ? '关闭' : 'Close'}
        panelClassName="max-w-md"
        icon={
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <AlertTriangle className="h-4 w-4" />
          </span>
        }
        title={zh ? '覆盖已有剧本？' : 'Overwrite Existing Script?'}
        bodyClassName="p-5"
      >
        {pendingOverwriteUnit && (
          <>
            <p className="text-xs leading-5 text-slate-400">
              {zh
                ? `段落「${pendingOverwriteUnit.title}」已存在剧本（v${String(pendingOverwriteUnit.scriptVersion).padStart(3, '0')}），重新转换将用新生成的内容覆盖当前剧本。是否继续？`
                : `Section "${pendingOverwriteUnit.title}" already has a script (v${String(pendingOverwriteUnit.scriptVersion).padStart(3, '0')}). Re-converting will overwrite the current script. Continue?`}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingOverwriteUnit(null)}
                className="rounded-lg border border-white/10 bg-[#171c27] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-white/20 hover:text-white"
              >
                {zh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingOverwriteUnit;
                  setPendingOverwriteUnit(null);
                  void handleConvertUnitDirectly(target);
                }}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500"
              >
                {zh ? '确认覆盖并转换' : 'Overwrite & Convert'}
              </button>
            </div>
          </>
        )}
      </ModalDialog>

      {/* Story -> Scene Sketches & Character Clay Modal */}
      <StoryConceptModal
        open={conceptModalOpen}
        isZh={zh}
        onClose={() => setConceptModalOpen(false)}
        onJumpToAssets={() => {
          setPreferredProjectAssetCategory('concept_drafts');
          setActiveRoute('project-assets');
        }}
      />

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
          setFeedback({
            type: 'ok',
            text: zh
              ? `导入成功：当前共 ${nextIndex.units.length} 个${profile.unitLabelZh}`
              : `Imported ${nextIndex.units.length} unit(s).`,
          });
        }}
      />
    </div>
  );
}
