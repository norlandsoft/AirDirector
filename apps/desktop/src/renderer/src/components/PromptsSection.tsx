import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Copy,
  Cpu,
  Eye,
  Feather,
  Film,
  FolderKanban,
  Layers,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  DEFAULT_AGENT_ADAPTERS,
  DEFAULT_AGENT_CLI_PROFILES,
  DEFAULT_VIDEO_TYPE_GUIDANCE,
  GENRE_PRESETS,
  PROMPT_AGENT_SCOPES,
  PROMPT_VIDEO_TYPE_SCOPES,
  PROMPT_WORK_ITEM_CATALOG,
  PROMPT_WORK_ITEM_GROUPS,
  PROMPT_WORK_ITEM_IDS,
  countPromptCustomizations,
  findMissingTemplateVariables,
  getEffectiveAgentAdapter,
  getEffectiveVideoTypeGuidance,
  makePromptOverrideKey,
  resolvePromptTemplate,
  type AgentCliProvider,
  type PresetId,
  type PromptAgentScope,
  type PromptOutputFormat,
  type PromptSettingsAction,
  type PromptTemplateSettings,
  type PromptVideoTypeScope,
  type PromptWorkItemGroup,
  type PromptWorkItemId,
  type VideoTypePromptGuidance,
} from '@airdirector/shared';
import { useAppStore } from '../stores/useAppStore';
import { FloatingToast } from './FloatingToast';
import { PanelSplitter } from './PanelSplitter';
import { SelectMenu } from './SelectMenu';

type PromptTab = 'work_items' | 'video_types' | 'agents';
type DetailsDrawerPanel = 'adaptations' | 'variables' | null;

const PRESET_IDS: readonly PresetId[] = ['film', 'nature', 'podcast', 'vlog', 'tutorial', 'ad'];

const LEFT_PANE_STORAGE_KEY = 'airdirector.prompts.leftPaneWidth';
const DEFAULT_LEFT_WIDTH = 268;
const MIN_LEFT_WIDTH = 180;
const MAX_LEFT_WIDTH = 520;
const MIN_RIGHT_WIDTH = 340;

const GROUP_META: Record<
  PromptWorkItemGroup,
  {
    stepNo: string;
    zh: string;
    en: string;
    icon: typeof Feather;
  }
> = {
  script: { stepNo: '01', zh: '创作阶段', en: 'Create / Script', icon: Feather },
  asset: { stepNo: '02', zh: '筹备阶段', en: 'Prep / Assets', icon: FolderKanban },
  storyboard: { stepNo: '03', zh: '分镜阶段', en: 'Storyboard', icon: Layers },
  video: { stepNo: '04', zh: '拍摄阶段', en: 'Shoot / Video', icon: Clapperboard },
};

const FORMAT_BADGE: Record<PromptOutputFormat, { zh: string; en: string }> = {
  json: { zh: 'JSON 输出', en: 'JSON' },
  h3_sections: { zh: 'H3 结构化分段', en: 'H3 Sections' },
  markdown: { zh: 'Markdown 正文', en: 'Markdown' },
  python: { zh: 'Python (bpy)', en: 'Python (bpy)' },
  plain: { zh: '纯文本', en: 'Plain Text' },
};

function readInitialLeftWidth(): number {
  try {
    const raw = window.localStorage.getItem(LEFT_PANE_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= MIN_LEFT_WIDTH && parsed <= MAX_LEFT_WIDTH) {
      return Math.round(parsed);
    }
  } catch {
    // ignore storage access issues
  }
  return DEFAULT_LEFT_WIDTH;
}

function renderHighlightedTemplate(text: string): React.JSX.Element {
  const parts = text.split(/(\{\{[a-zA-Z0-9_]+\}\})/g);
  return (
    <>
      {parts.map((part, idx) =>
        /^\{\{[a-zA-Z0-9_]+\}\}$/.test(part) ? (
          <span
            key={idx}
            className="mx-0.5 inline-block rounded bg-blue-500/20 px-1 py-0.2 font-mono text-[11px] font-medium text-blue-300"
          >
            {part}
          </span>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}

export function PromptsSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const defaultAgentId = useAppStore((s) => s.defaultAgentId);
  const storePromptSettings = useAppStore((s) => s.promptSettings);
  const setStorePromptSettings = useAppStore((s) => s.setPromptSettings);
  const zh = language === 'zh';

  const [tab, setTab] = useState<PromptTab>('work_items');
  const [settings, setSettings] = useState<PromptTemplateSettings>(storePromptSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  // Tab 1: Resizable split-pane state
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [leftPaneWidth, setLeftPaneWidth] = useState<number>(readInitialLeftWidth);
  const [resizingLeft, setResizingLeft] = useState(false);

  // Tab 1: Work items state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedWorkItemId, setSelectedWorkItemId] = useState<PromptWorkItemId>(
    PROMPT_WORK_ITEM_IDS[0]
  );
  const [selectedVideoType, setSelectedVideoType] = useState<PromptVideoTypeScope>(
    activeProject?.preset ?? 'default'
  );
  const [selectedAgent, setSelectedAgent] = useState<PromptAgentScope>(defaultAgentId);
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [templateDraft, setTemplateDraft] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [drawerPanel, setDrawerPanel] = useState<DetailsDrawerPanel>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Tab 2: Video type guidance state
  const [selectedPresetTab, setSelectedPresetTab] = useState<PresetId>(
    activeProject?.preset ?? 'film'
  );
  const [editingGuidance, setEditingGuidance] = useState(false);
  const [guidanceDraft, setGuidanceDraft] = useState<VideoTypePromptGuidance>(() =>
    getEffectiveVideoTypeGuidance(storePromptSettings, activeProject?.preset ?? 'film')
  );

  // Tab 3: Agent CLI adapters state
  const [editingAgentId, setEditingAgentId] = useState<AgentCliProvider | null>(null);
  const [agentAdapterDraft, setAgentAdapterDraft] = useState('');

  // Clamp split pane width against available container width on resize
  const clampLeftWidth = useCallback((candidate: number): number => {
    const containerWidth = splitContainerRef.current?.clientWidth ?? 0;
    const dynamicMax =
      containerWidth > MIN_LEFT_WIDTH + MIN_RIGHT_WIDTH
        ? Math.min(MAX_LEFT_WIDTH, containerWidth - MIN_RIGHT_WIDTH)
        : MAX_LEFT_WIDTH;
    return Math.round(Math.max(MIN_LEFT_WIDTH, Math.min(dynamicMax, candidate)));
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(LEFT_PANE_STORAGE_KEY, String(leftPaneWidth));
    } catch {
      // ignore storage errors
    }
  }, [leftPaneWidth]);

  useEffect(() => {
    const handleResize = (): void => {
      setLeftPaneWidth((prev) => clampLeftWidth(prev));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [clampLeftWidth]);

  const handleStartResize = useCallback(
    (e: React.MouseEvent<HTMLDivElement>): void => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = leftPaneWidth;
      setResizingLeft(true);
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const handleMouseMove = (ev: MouseEvent): void => {
        const delta = ev.clientX - startX;
        setLeftPaneWidth(clampLeftWidth(startWidth + delta));
      };

      const handleMouseUp = (): void => {
        setResizingLeft(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [clampLeftWidth, leftPaneWidth]
  );

  const handleResetLeftWidth = useCallback((): void => {
    setLeftPaneWidth(clampLeftWidth(DEFAULT_LEFT_WIDTH));
  }, [clampLeftWidth]);

  useEffect(() => {
    let active = true;
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    void bridge
      .getPromptSettings()
      .then((loaded) => {
        if (!active) return;
        setSettings(loaded);
        setStorePromptSettings(loaded);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          tone: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setStorePromptSettings]);

  const applyUpdate = useCallback(
    async (action: PromptSettingsAction, successText: string): Promise<boolean> => {
      const bridge = window.airDirector;
      if (!bridge) {
        setFeedback({
          tone: 'err',
          text: zh
            ? '当前处于浏览器预览模式，请在 Electron 桌面端保存提示词修改。'
            : 'Saving prompt changes requires the Electron desktop app.',
        });
        return false;
      }
      setSaving(true);
      setFeedback(null);
      try {
        const next = await bridge.updatePromptSettings(action);
        setSettings(next);
        setStorePromptSettings(next);
        setFeedback({ tone: 'ok', text: successText });
        return true;
      } catch (err) {
        setFeedback({
          tone: 'err',
          text: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [setStorePromptSettings, zh]
  );

  const stats = useMemo(() => countPromptCustomizations(settings), [settings]);

  const workItemOverrideCounts = useMemo(() => {
    const map: Partial<Record<PromptWorkItemId, number>> = {};
    for (const ov of Object.values(settings.overrides)) {
      map[ov.workItemId] = (map[ov.workItemId] ?? 0) + 1;
    }
    return map;
  }, [settings.overrides]);

  const filteredGroupedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const groups: Array<{
      group: PromptWorkItemGroup;
      items: Array<{ id: PromptWorkItemId; orderInGroup: number }>;
    }> = PROMPT_WORK_ITEM_GROUPS.map((group) => ({ group, items: [] }));

    const orderByGroup: Record<PromptWorkItemGroup, number> = {
      script: 0,
      asset: 0,
      storyboard: 0,
      video: 0,
    };

    for (const id of PROMPT_WORK_ITEM_IDS) {
      const def = PROMPT_WORK_ITEM_CATALOG[id];
      orderByGroup[def.group] += 1;
      const orderInGroup = orderByGroup[def.group];
      if (q) {
        const meta = GROUP_META[def.group];
        const haystack =
          `${meta.zh} ${meta.en} ${def.titleZh} ${def.titleEn} ${def.descZh} ${def.descEn} ${def.targetModelZh} ${def.targetModelEn} ${def.id}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      const bucket = groups.find((g) => g.group === def.group);
      bucket?.items.push({ id, orderInGroup });
    }
    return groups.filter((g) => g.items.length > 0);
  }, [searchQuery]);

  const currentDef = PROMPT_WORK_ITEM_CATALOG[selectedWorkItemId];
  const currentGroupMeta = GROUP_META[currentDef.group];
  const effectiveAgentScope: PromptAgentScope = currentDef.skipAgentAdapter
    ? 'default'
    : selectedAgent;
  const resolved = useMemo(
    () =>
      resolvePromptTemplate(selectedWorkItemId, {
        settings,
        videoType: selectedVideoType,
        agentId: effectiveAgentScope,
      }),
    [selectedWorkItemId, settings, selectedVideoType, effectiveAgentScope]
  );

  const missingVars = useMemo(
    () =>
      editingTemplate
        ? findMissingTemplateVariables(selectedWorkItemId, templateDraft)
        : [],
    [editingTemplate, selectedWorkItemId, templateDraft]
  );

  const getVideoTypeLabel = useCallback(
    (vt: PromptVideoTypeScope): string => {
      if (vt === 'default') return zh ? '通用默认' : 'Default (All)';
      const preset = GENRE_PRESETS[vt];
      return zh ? preset.label : `${preset.label} (${vt})`;
    },
    [zh]
  );

  const getAgentLabel = useCallback(
    (ag: PromptAgentScope): string => {
      if (ag === 'default') return zh ? '全部智能体通用' : 'All Agents (Default)';
      const prof = DEFAULT_AGENT_CLI_PROFILES[ag];
      return `${prof.name} (${prof.executable})`;
    },
    [zh]
  );

  const handleSelectWorkItem = (id: PromptWorkItemId): void => {
    setSelectedWorkItemId(id);
    setEditingTemplate(false);
    setTemplateDraft('');
  };

  const handleScopeChange = (
    nextVideoType: PromptVideoTypeScope,
    nextAgent: PromptAgentScope
  ): void => {
    setSelectedVideoType(nextVideoType);
    setSelectedAgent(nextAgent);
    setEditingTemplate(false);
    setTemplateDraft('');
  };

  const handleStartEditTemplate = (): void => {
    setTemplateDraft(resolved.template);
    setEditingTemplate(true);
  };

  const handleSaveTemplate = async (): Promise<void> => {
    const trimmed = templateDraft.trim();
    if (!trimmed) {
      setFeedback({
        tone: 'err',
        text: zh ? '提示词内容不能为空。' : 'Prompt template cannot be empty.',
      });
      return;
    }
    const ok = await applyUpdate(
      {
        action: 'set_override',
        workItemId: selectedWorkItemId,
        videoType: selectedVideoType,
        agentId: effectiveAgentScope,
        template: trimmed,
      },
      zh ? '提示词调整已保存并立即生效。' : 'Prompt adjustment saved.'
    );
    if (ok) {
      setEditingTemplate(false);
    }
  };

  const handleResetCurrentScope = async (): Promise<void> => {
    const ok = await applyUpdate(
      {
        action: 'delete_override',
        workItemId: selectedWorkItemId,
        videoType: selectedVideoType,
        agentId: effectiveAgentScope,
      },
      zh ? '已恢复该维度为默认提示词。' : 'Reset this scope to default.'
    );
    if (ok) {
      setEditingTemplate(false);
    }
  };

  const handleInsertVariable = (varName: string): void => {
    const token = `{{${varName}}}`;
    const el = textareaRef.current;
    if (!el) {
      setTemplateDraft((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? templateDraft.length;
    const end = el.selectionEnd ?? templateDraft.length;
    const next = `${templateDraft.slice(0, start)}${token}${templateDraft.slice(end)}`;
    setTemplateDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleCopyEffective = async (): Promise<void> => {
    const blocks: string[] = [resolved.template];
    if (resolved.videoTypeGuidance) {
      blocks.push(`--- [${getVideoTypeLabel(selectedVideoType)}] ---\n${resolved.videoTypeGuidance}`);
    }
    if (resolved.agentAdaptation) {
      blocks.push(resolved.agentAdaptation);
    }
    try {
      await navigator.clipboard.writeText(blocks.join('\n\n'));
      setCopiedKey('effective');
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  // Tab 2 handlers
  const activePresetGuidance = useMemo(
    () => getEffectiveVideoTypeGuidance(settings, selectedPresetTab),
    [settings, selectedPresetTab]
  );
  const isPresetCustomized = Boolean(settings.videoTypeGuidance[selectedPresetTab]);

  const handleSelectPresetTab = (preset: PresetId): void => {
    setSelectedPresetTab(preset);
    setEditingGuidance(false);
    setGuidanceDraft(getEffectiveVideoTypeGuidance(settings, preset));
  };

  const handleSaveGuidance = async (): Promise<void> => {
    const ok = await applyUpdate(
      {
        action: 'set_video_type_guidance',
        videoType: selectedPresetTab,
        patch: guidanceDraft,
      },
      zh
        ? `已保存「${GENRE_PRESETS[selectedPresetTab].label}」视频类型适配提示词。`
        : `Saved video type guidance for ${selectedPresetTab}.`
    );
    if (ok) {
      setEditingGuidance(false);
    }
  };

  const handleResetGuidance = async (): Promise<void> => {
    const ok = await applyUpdate(
      {
        action: 'reset_video_type_guidance',
        videoType: selectedPresetTab,
      },
      zh
        ? `已恢复「${GENRE_PRESETS[selectedPresetTab].label}」默认视频类型适配。`
        : `Reset video type guidance for ${selectedPresetTab}.`
    );
    if (ok) {
      setEditingGuidance(false);
      setGuidanceDraft(DEFAULT_VIDEO_TYPE_GUIDANCE[selectedPresetTab]);
    }
  };

  // Tab 3 handlers
  const handleStartEditAgent = (agentId: AgentCliProvider): void => {
    setEditingAgentId(agentId);
    setAgentAdapterDraft(getEffectiveAgentAdapter(settings, agentId));
  };

  const handleSaveAgentAdapter = async (agentId: AgentCliProvider): Promise<void> => {
    const ok = await applyUpdate(
      {
        action: 'set_agent_adapter',
        agentId,
        adapter: agentAdapterDraft.trim(),
      },
      zh
        ? `已保存 ${DEFAULT_AGENT_CLI_PROFILES[agentId].name} 智能体适配提示词。`
        : `Saved adapter for ${DEFAULT_AGENT_CLI_PROFILES[agentId].name}.`
    );
    if (ok) {
      setEditingAgentId(null);
    }
  };

  const handleResetAgentAdapter = async (agentId: AgentCliProvider): Promise<void> => {
    const ok = await applyUpdate(
      {
        action: 'reset_agent_adapter',
        agentId,
      },
      zh
        ? `已恢复 ${DEFAULT_AGENT_CLI_PROFILES[agentId].name} 默认适配提示词。`
        : `Reset adapter for ${DEFAULT_AGENT_CLI_PROFILES[agentId].name}.`
    );
    if (ok && editingAgentId === agentId) {
      setEditingAgentId(null);
    }
  };

  const handleResetAll = async (): Promise<void> => {
    const ok = await applyUpdate(
      { action: 'reset_all' },
      zh ? '已重置全部提示词与适配配置为内置默认。' : 'Reset all prompts and adapters to built-in defaults.'
    );
    if (ok) {
      setConfirmResetAll(false);
      setEditingTemplate(false);
      setEditingGuidance(false);
      setEditingAgentId(null);
    }
  };

  if (loading) {
    return (
      <div className="py-10 text-center text-xs text-slate-400">
        {zh ? '正在加载提示词配置...' : 'Loading prompt settings...'}
      </div>
    );
  }

  const adaptationCount =
    (resolved.videoTypeGuidance ? 1 : 0) + (resolved.agentAdaptation ? 1 : 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <FloatingToast
        message={feedback ? { tone: feedback.tone, text: feedback.text } : null}
        onDismiss={() => setFeedback(null)}
      />

      {/* Top Sub-Tab Bar & Global Summary */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg border p-0.5"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              {
                id: 'work_items' as const,
                label: zh ? '工作项提示词' : 'Work Items',
                icon: Layers,
                count: stats.overrideCount,
              },
              {
                id: 'video_types' as const,
                label: zh ? '视频类型适配' : 'Video Types',
                icon: Film,
                count: stats.videoTypeCount,
              },
              {
                id: 'agents' as const,
                label: zh ? '智能体 CLI 适配' : 'Agent CLIs',
                icon: Bot,
                count: stats.agentAdapterCount,
              },
            ] as const
          ).map(({ id, label, icon: Icon, count }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/5 hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-blue-500/20 text-blue-300'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {stats.total > 0 ? (
            confirmResetAll ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200">
                <span>{zh ? `确认重置全部 ${stats.total} 项自定义？` : `Reset all ${stats.total} edits?`}</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleResetAll()}
                  className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {zh ? '确认' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(false)}
                  className="rounded px-1.5 py-0.5 text-slate-300 hover:bg-white/10"
                >
                  {zh ? '取消' : 'Cancel'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetAll(true)}
                className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300 hover:border-rose-500/40 hover:text-rose-300"
              >
                <RotateCcw className="h-3 w-3" />
                {zh ? `重置全部 (${stats.total})` : `Reset All (${stats.total})`}
              </button>
            )
          ) : (
            <span className="text-[11px] text-slate-500">
              {zh
                ? `共 ${PROMPT_WORK_ITEM_IDS.length} 项 · 全部使用内置默认提示词`
                : `${PROMPT_WORK_ITEM_IDS.length} items · All using built-in defaults`}
            </span>
          )}
        </div>
      </div>

      {/* TAB 1: WORK ITEM PROMPTS (Stage-Grouped Master-Detail with Draggable Split Pane) */}
      {tab === 'work_items' && (
        <div
          ref={splitContainerRef}
          className="flex flex-1 min-h-0 overflow-hidden rounded-lg border"
          style={{
            background: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {/* Left: Stage-Grouped Ordered Work Item Directory */}
          <div
            className="flex shrink-0 min-h-0 flex-col border-r"
            style={{
              width: `${leftPaneWidth}px`,
              background: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="shrink-0 px-2.5 pt-2.5 pb-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={zh ? '搜索工作项、阶段或模型...' : 'Filter by item, stage, or model...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 space-y-3.5 overflow-y-auto px-2 pb-2.5">
              {filteredGroupedItems.map(({ group, items }) => {
                const meta = GROUP_META[group];
                const GroupIcon = meta.icon;
                return (
                  <div key={group}>
                    <div className="mb-1 flex items-center justify-between gap-1.5 px-2 pt-1">
                      <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-100">
                        <GroupIcon className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                        <span className="truncate">{zh ? meta.zh : meta.en}</span>
                      </div>
                      <span className="shrink-0 rounded-full bg-white/5 px-1.5 py-0.2 font-mono text-[10px] text-slate-400">
                        {items.length}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {items.map(({ id, orderInGroup }) => {
                        const def = PROMPT_WORK_ITEM_CATALOG[id];
                        const active = selectedWorkItemId === id;
                        const customCount = workItemOverrideCounts[id] ?? 0;
                        const titleText = zh ? def.titleZh : def.titleEn;
                        return (
                          <button
                            key={id}
                            type="button"
                            title={`${titleText}\n${zh ? def.descZh : def.descEn}`}
                            onClick={() => handleSelectWorkItem(id)}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition ${
                              active
                                ? 'border-blue-500/40 bg-blue-500/15 font-medium text-blue-200'
                                : 'border-transparent text-slate-300 hover:bg-white/5'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span
                                className={`shrink-0 font-mono text-[10px] ${
                                  active ? 'text-blue-400' : 'text-slate-500'
                                }`}
                              >
                                {String(orderInGroup).padStart(2, '0')}
                              </span>
                              <span className="truncate">{titleText}</span>
                            </div>
                            {customCount > 0 && (
                              <span
                                title={
                                  zh
                                    ? `有 ${customCount} 个维度已调整`
                                    : `${customCount} custom scope(s)`
                                }
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {filteredGroupedItems.length === 0 && (
                <div className="py-6 text-center text-xs text-slate-500">
                  {zh ? '无匹配的工作项' : 'No matching work items'}
                </div>
              )}
            </div>
          </div>

          {/* Draggable Vertical Splitter */}
          <PanelSplitter
            orientation="vertical"
            active={resizingLeft}
            ariaLabel={zh ? '拖动调整左侧目录与右侧提示词宽度' : 'Resize prompt directory and viewer'}
            title={zh ? '左右拖动调整宽度（双击重置）' : 'Drag to resize (double-click to reset)'}
            onMouseDown={handleStartResize}
            onDoubleClick={handleResetLeftWidth}
          />

          {/* Right: Maximized Prompt Viewer & Simple Editor */}
          <div
            className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
            style={{ background: 'var(--bg-card)' }}
          >
            {/* Compact Header + Scope Bar */}
            <div
              className="shrink-0 space-y-2 border-b px-4 py-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                    {zh ? currentGroupMeta.zh : currentGroupMeta.en}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {zh ? currentDef.titleZh : currentDef.titleEn}
                  </h3>
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-300">
                    <Cpu className="h-2.5 w-2.5" />
                    {zh ? currentDef.targetModelZh : currentDef.targetModelEn}
                  </span>
                  <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
                    {zh
                      ? FORMAT_BADGE[currentDef.outputFormat].zh
                      : FORMAT_BADGE[currentDef.outputFormat].en}
                  </span>
                  {currentDef.usesReferenceImages && (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                      {zh ? '支持参考图' : 'Vision / Refs'}
                    </span>
                  )}
                </div>

                {/* Quick Actions */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {!editingTemplate ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopyEffective()}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5"
                      >
                        {copiedKey === 'effective' ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedKey === 'effective'
                          ? zh
                            ? '已复制'
                            : 'Copied'
                          : zh
                            ? '复制'
                            : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={handleStartEditTemplate}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-500/25"
                      >
                        <Pencil className="h-3 w-3" />
                        {zh ? '简单调整' : 'Edit'}
                      </button>
                      {resolved.hasExactOverride && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleResetCurrentScope()}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {zh ? '恢复默认' : 'Reset'}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingTemplate(false)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5"
                      >
                        <X className="h-3 w-3" />
                        {zh ? '取消' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveTemplate()}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        <Save className="h-3 w-3" />
                        {saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存调整' : 'Save'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <p className="text-[11px] leading-snug text-slate-400">
                {zh ? currentDef.descZh : currentDef.descEn}
              </p>

              {/* Scope Selectors Row */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">
                    {zh ? '视频类型：' : 'Video Type:'}
                  </span>
                  <SelectMenu
                    value={selectedVideoType}
                    onChange={(val) =>
                      handleScopeChange(val as PromptVideoTypeScope, selectedAgent)
                    }
                    ariaLabel={zh ? '视频类型' : 'Video Type'}
                    minMenuWidth={168}
                    options={PROMPT_VIDEO_TYPE_SCOPES.map((vt) => {
                      const hasOv = Boolean(
                        settings.overrides[
                          makePromptOverrideKey(selectedWorkItemId, vt, effectiveAgentScope)
                        ]
                      );
                      const isProjectPreset = activeProject?.preset === vt;
                      const suffix = [
                        isProjectPreset ? (zh ? '当前项目' : 'Active') : '',
                        hasOv ? '●' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');
                      return {
                        value: vt,
                        label: suffix
                          ? `${getVideoTypeLabel(vt)} (${suffix})`
                          : getVideoTypeLabel(vt),
                      };
                    })}
                    triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-100 hover:border-white/20"
                  />
                </div>

                {!currentDef.skipAgentAdapter && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">
                      {zh ? '智能体 CLI：' : 'Agent CLI:'}
                    </span>
                    <SelectMenu
                      value={selectedAgent}
                      onChange={(val) =>
                        handleScopeChange(selectedVideoType, val as PromptAgentScope)
                      }
                      ariaLabel={zh ? '智能体 CLI' : 'Agent CLI'}
                      minMenuWidth={180}
                      options={PROMPT_AGENT_SCOPES.map((ag) => {
                        const hasOv = Boolean(
                          settings.overrides[
                            makePromptOverrideKey(selectedWorkItemId, selectedVideoType, ag)
                          ]
                        );
                        const isDefAgent = ag !== 'default' && ag === defaultAgentId;
                        const suffix = [
                          isDefAgent ? (zh ? '默认' : 'Default') : '',
                          hasOv ? '●' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');
                        return {
                          value: ag,
                          label: suffix
                            ? `${getAgentLabel(ag)} (${suffix})`
                            : getAgentLabel(ag),
                        };
                      })}
                      triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-100 hover:border-white/20"
                    />
                  </div>
                )}

                <div className="ml-auto flex items-center gap-2">
                  <span className="font-mono text-[10px] text-slate-500">
                    {(editingTemplate ? templateDraft : resolved.template).length}{' '}
                    {zh ? '字' : 'chars'}
                  </span>
                  {resolved.hasExactOverride ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                      <Sparkles className="h-2.5 w-2.5" />
                      {zh ? '当前维度已自定义' : 'Customized'}
                    </span>
                  ) : resolved.matchedScope.source === 'override' ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/35 bg-blue-500/10 px-2 py-0.5 text-[10px] text-blue-300">
                      <Eye className="h-2.5 w-2.5" />
                      {zh
                        ? `继承（${getVideoTypeLabel(resolved.matchedScope.videoType)} · ${getAgentLabel(resolved.matchedScope.agentId)}）`
                        : `Inherited (${getVideoTypeLabel(resolved.matchedScope.videoType)} · ${getAgentLabel(resolved.matchedScope.agentId)})`}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                      <Eye className="h-2.5 w-2.5" />
                      {zh ? '内置默认模板' : 'Built-in Default'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Maximized Prompt Text Area */}
            {!editingTemplate ? (
              <div className="flex flex-1 min-h-0 flex-col">
                <pre
                  className="flex-1 min-h-0 overflow-y-auto whitespace-pre-wrap break-words px-4 py-3 font-sans text-xs leading-relaxed text-slate-200"
                  style={{ background: 'var(--bg-strip)' }}
                >
                  {renderHighlightedTemplate(resolved.template)}
                </pre>

                {/* Compact Collapsible Bottom Bar for Adaptations & Variables */}
                <div
                  className="shrink-0 border-t"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-card)' }}
                >
                  <div className="flex flex-wrap items-center gap-2 px-3.5 py-1.5">
                    {adaptationCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDrawerPanel((p) => (p === 'adaptations' ? null : 'adaptations'))
                        }
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition ${
                          drawerPanel === 'adaptations'
                            ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <Bot className="h-3 w-3 text-emerald-400" />
                        <span>
                          {zh
                            ? `已自动附加适配 (${adaptationCount})`
                            : `Active Adaptations (${adaptationCount})`}
                        </span>
                        {drawerPanel === 'adaptations' ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronUp className="h-3 w-3" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setDrawerPanel((p) => (p === 'variables' ? null : 'variables'))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] transition ${
                        drawerPanel === 'variables'
                          ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <span>
                        {zh
                          ? `占位变量说明 (${currentDef.variables.length})`
                          : `Template Variables (${currentDef.variables.length})`}
                      </span>
                      {drawerPanel === 'variables' ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronUp className="h-3 w-3" />
                      )}
                    </button>

                    {resolved.videoTypeGuidance && (
                      <span className="truncate text-[10px] text-slate-500">
                        {zh ? '含视频类型适配' : 'Video type adapted'}
                      </span>
                    )}
                    {resolved.agentAdaptation && (
                      <span className="truncate text-[10px] text-slate-500">
                        · {getAgentLabel(selectedAgent)}
                      </span>
                    )}
                  </div>

                  {drawerPanel === 'adaptations' && adaptationCount > 0 && (
                    <div
                      className="max-h-44 space-y-2 overflow-y-auto border-t px-4 py-2.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {resolved.videoTypeGuidance && (
                        <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-2.5">
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-300">
                              <Film className="h-3.5 w-3.5" />
                              {zh
                                ? `视频类型适配（${getVideoTypeLabel(selectedVideoType)}）`
                                : `Video Type Guidance (${getVideoTypeLabel(selectedVideoType)})`}
                            </span>
                            {selectedVideoType !== 'default' && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleSelectPresetTab(selectedVideoType);
                                  setTab('video_types');
                                }}
                                className="text-[11px] text-blue-300 hover:underline"
                              >
                                {zh ? '去调整 →' : 'Adjust →'}
                              </button>
                            )}
                          </div>
                          <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">
                            {resolved.videoTypeGuidance}
                          </p>
                        </div>
                      )}

                      {resolved.agentAdaptation && (
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2.5">
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                              <Bot className="h-3.5 w-3.5" />
                              {zh
                                ? `智能体 CLI 适配（${getAgentLabel(selectedAgent)}）`
                                : `Agent CLI Adapter (${getAgentLabel(selectedAgent)})`}
                            </span>
                            <button
                              type="button"
                              onClick={() => setTab('agents')}
                              className="text-[11px] text-emerald-300 hover:underline"
                            >
                              {zh ? '去调整 →' : 'Adjust →'}
                            </button>
                          </div>
                          <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-300">
                            {resolved.agentAdaptation}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {drawerPanel === 'variables' && (
                    <div
                      className="max-h-36 overflow-y-auto border-t px-4 py-2.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex flex-wrap gap-1.5">
                        {currentDef.variables.map((v) => (
                          <span
                            key={v.name}
                            title={zh ? v.descZh : v.descEn}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#0d1017] px-2 py-0.5 text-[10px] text-slate-300"
                          >
                            <code className="text-blue-300">{`{{${v.name}}}`}</code>
                            <span className="text-slate-500">·</span>
                            <span>{zh ? v.descZh : v.descEn}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Full-Height Simple Edit Mode */
              <div className="flex flex-1 min-h-0 flex-col">
                <div
                  className="shrink-0 border-b bg-blue-500/10 px-4 py-1.5 text-[11px] text-blue-200"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {selectedVideoType === 'default' &&
                  (currentDef.skipAgentAdapter || selectedAgent === 'default')
                    ? zh
                      ? '正在调整「通用默认」基线模板（特定视频类型/智能体若无独立覆盖将继承此版本）。'
                      : 'Editing the global default template for this work item.'
                    : currentDef.skipAgentAdapter
                      ? zh
                        ? `正在编辑「${getVideoTypeLabel(selectedVideoType)}」专属版本，仅在该视频类型下生效。`
                        : `Editing override for ${getVideoTypeLabel(selectedVideoType)}.`
                      : zh
                        ? `正在编辑「${getVideoTypeLabel(selectedVideoType)} · ${getAgentLabel(selectedAgent)}」专属版本，仅在该组合下生效。`
                        : `Editing scope override for ${getVideoTypeLabel(selectedVideoType)} · ${getAgentLabel(selectedAgent)}.`}
                </div>

                {missingVars.length > 0 && (
                  <div
                    className="flex shrink-0 items-center gap-2 border-b bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-200"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>
                      {zh
                        ? `提示：缺少必要占位变量 ${missingVars.map((v) => `{{${v.name}}}`).join('、')}`
                        : `Warning: Missing required variables: ${missingVars.map((v) => `{{${v.name}}}`).join(', ')}`}
                    </span>
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  value={templateDraft}
                  onChange={(e) => setTemplateDraft(e.target.value)}
                  spellCheck={false}
                  className="flex-1 min-h-0 w-full resize-none overflow-y-auto px-4 py-3 font-mono text-xs leading-relaxed text-slate-100 outline-none"
                  style={{ background: 'var(--bg-strip)' }}
                />

                <div
                  className="shrink-0 border-t px-3.5 py-2"
                  style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-card)' }}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold text-slate-400">
                      {zh ? '插入变量：' : 'Insert:'}
                    </span>
                    {currentDef.variables.map((v) => (
                      <button
                        key={v.name}
                        type="button"
                        onClick={() => handleInsertVariable(v.name)}
                        title={zh ? v.descZh : v.descEn}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2 py-0.5 text-[10px] text-slate-300 hover:border-blue-500/40 hover:text-blue-200"
                      >
                        <code className="text-blue-300">{`{{${v.name}}}`}</code>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: VIDEO TYPE ADAPTATION PROFILES */}
      {tab === 'video_types' && (
        <div className="flex flex-1 min-h-0 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {PRESET_IDS.map((pid) => {
              const meta = GENRE_PRESETS[pid];
              const active = selectedPresetTab === pid;
              const customized = Boolean(settings.videoTypeGuidance[pid]);
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSelectPresetTab(pid)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                      : 'border-white/10 bg-[#11141b] text-slate-300 hover:border-white/20'
                  }`}
                >
                  <span>{meta.label}</span>
                  {activeProject?.preset === pid && (
                    <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] text-emerald-300">
                      {zh ? '当前' : 'Active'}
                    </span>
                  )}
                  {customized && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                </button>
              );
            })}
          </div>

          <div
            className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-lg border"
            style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-100">
                    {GENRE_PRESETS[selectedPresetTab].label}
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    {GENRE_PRESETS[selectedPresetTab].aspectRatio} ·{' '}
                    {GENRE_PRESETS[selectedPresetTab].fps}fps
                  </span>
                  {isPresetCustomized && (
                    <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                      {zh ? '已自定义' : 'Customized'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {zh
                    ? '以下适配规则会在对应视频类型的项目中自动注入创作、筹备、分镜与拍摄提示词。'
                    : 'Automatically injected into create, prep, storyboard, and shoot prompts for projects using this video type.'}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                {!editingGuidance ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setGuidanceDraft(activePresetGuidance);
                        setEditingGuidance(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-500/25"
                    >
                      <Pencil className="h-3 w-3" />
                      {zh ? '调整' : 'Edit'}
                    </button>
                    {isPresetCustomized && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleResetGuidance()}
                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {zh ? '恢复默认' : 'Reset'}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditingGuidance(false)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5"
                    >
                      <X className="h-3 w-3" />
                      {zh ? '取消' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveGuidance()}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      <Save className="h-3 w-3" />
                      {saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存' : 'Save'}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div
              className="flex-1 min-h-0 divide-y overflow-y-auto"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {(
                [
                  {
                    key: 'scriptGuidance' as const,
                    titleZh: '创作与分镜规划适配',
                    titleEn: 'Script & Storyboard Planning Guidance',
                    icon: Feather,
                  },
                  {
                    key: 'assetGuidance' as const,
                    titleZh: '筹备资产与镜头出图视觉适配（Tela H3-Image）',
                    titleEn: 'Asset & Frame Visual Guidance (Tela H3-Image)',
                    icon: FolderKanban,
                  },
                  {
                    key: 'videoGuidance' as const,
                    titleZh: '拍摄视频生成运镜与声景适配（MiniMax-H3）',
                    titleEn: 'Video Generation Cinematography & Audio Guidance (MiniMax-H3)',
                    icon: Clapperboard,
                  },
                ] as const
              ).map(({ key, titleZh, titleEn, icon: Icon }) => (
                <div key={key} className="p-4">
                  <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                    <Icon className="h-4 w-4 text-blue-400" />
                    <span>{zh ? titleZh : titleEn}</span>
                  </div>
                  {!editingGuidance ? (
                    <div
                      className="rounded-lg border p-3.5 text-xs leading-relaxed text-slate-300 whitespace-pre-wrap"
                      style={{
                        background: 'var(--bg-strip)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      {activePresetGuidance[key] || (zh ? '（未配置）' : '(Empty)')}
                    </div>
                  ) : (
                    <textarea
                      value={guidanceDraft[key]}
                      onChange={(e) =>
                        setGuidanceDraft((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      rows={4}
                      className="w-full rounded-lg border border-white/15 p-3 text-xs leading-relaxed text-slate-100 outline-none focus:border-blue-500"
                      style={{ background: 'var(--bg-strip)' }}
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: AGENT CLI ADAPTERS */}
      {tab === 'agents' && (
        <div className="flex-1 min-h-0 space-y-3 overflow-y-auto">
          <div
            className="rounded-lg border px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-400"
            style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
          >
            {zh
              ? '不同智能体 CLI（DeepSeek / Antigravity / Codex）在读图方式、工具调用行为与输出格式严格度上存在差异。以下适配指令会在对应智能体执行任务时自动附加到提示词末尾，也可以按需微调。'
              : 'Each Agent CLI differs in vision reading, tool invocation, and formatting habits. These adaptation rules are automatically appended when that CLI executes any prompt work item.'}
          </div>

          {AGENT_CLI_PROVIDERS.map((agentId) => {
            const prof = DEFAULT_AGENT_CLI_PROFILES[agentId];
            const effectiveText = getEffectiveAgentAdapter(settings, agentId);
            const isCustomized = settings.agentAdapters[agentId] !== undefined;
            const isEditing = editingAgentId === agentId;

            return (
              <div
                key={agentId}
                className="overflow-hidden rounded-lg border"
                style={{
                  background: 'var(--bg-card)',
                  borderColor:
                    agentId === defaultAgentId
                      ? 'rgba(59, 130, 246, 0.4)'
                      : 'var(--border-subtle)',
                }}
              >
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-blue-400" />
                    <span className="text-sm font-semibold text-slate-100">
                      {prof.name}
                    </span>
                    <code className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {prof.executable}
                    </code>
                    {agentId === defaultAgentId && (
                      <span className="rounded-full border border-blue-500/35 bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
                        {zh ? '当前默认智能体' : 'Default Agent'}
                      </span>
                    )}
                    {isCustomized ? (
                      <span className="rounded-full border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                        {zh ? '已自定义' : 'Customized'}
                      </span>
                    ) : (
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                        {zh ? '内置默认' : 'Built-in'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStartEditAgent(agentId)}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-500/25"
                        >
                          <Pencil className="h-3 w-3" />
                          {zh ? '调整' : 'Edit'}
                        </button>
                        {isCustomized && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleResetAgentAdapter(agentId)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {zh ? '恢复默认' : 'Reset'}
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingAgentId(null)}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5"
                        >
                          <X className="h-3 w-3" />
                          {zh ? '取消' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveAgentAdapter(agentId)}
                          className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                        >
                          <Save className="h-3 w-3" />
                          {saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存' : 'Save'}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {!isEditing ? (
                  <pre
                    className="whitespace-pre-wrap px-4 py-3 font-sans text-xs leading-relaxed text-slate-300"
                    style={{ background: 'var(--bg-strip)' }}
                  >
                    {effectiveText || (zh ? '（无额外适配指令）' : '(No extra adapter text)')}
                  </pre>
                ) : (
                  <div className="flex flex-col">
                    <textarea
                      value={agentAdapterDraft}
                      onChange={(e) => setAgentAdapterDraft(e.target.value)}
                      rows={6}
                      className="w-full resize-none overflow-y-auto px-4 py-3 font-mono text-xs leading-relaxed text-slate-100 outline-none"
                      style={{ background: 'var(--bg-strip)' }}
                    />
                    <div
                      className="border-t px-4 py-1.5 text-[10px] text-slate-500"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {zh
                        ? `内置默认共 ${DEFAULT_AGENT_ADAPTERS[agentId].length} 字；留空保存将不附加该智能体适配指令。`
                        : `Built-in default is ${DEFAULT_AGENT_ADAPTERS[agentId].length} chars; save empty to disable extra adapter text.`}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
