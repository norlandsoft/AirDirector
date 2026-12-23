import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpenText,
  Bot,
  CheckCircle2,
  FilePlus2,
  Layers,
  Loader2,
  Save,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  AGENT_CLI_PROVIDERS,
  GENRE_PRESETS,
  StoryboardImportPayloadSchema,
  type AgentCliProvider,
  type AgentCliSettings,
  type ProjectScriptDoc,
  type StoryboardImportPayload,
} from '@airdirector/shared';
import {
  HeroActionButton,
  HeroMetaPill,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';

type EditorTab = 'story' | 'script';
type AiActionKind = 'expand_story' | 'draft_script' | 'polish_script';

const EMPTY_SCRIPT_DOC: ProjectScriptDoc = {
  schemaVersion: '1.0',
  title: '',
  logline: '',
  styleNotes: '',
  charactersNote: '',
  storyOutline: '',
  scriptMarkdown: '',
  updatedAt: '',
};

const SAMPLE_SCRIPT_TEMPLATE = `## SC01 雨夜街角 · 夜 · 外

[画面] 细雨敲打湿润的石板路，冷蓝与暖橙霓虹在积水中摇曳。林夏撑着透明雨伞从街角缓步走出，脚步在斑马线前停下。

林夏：（轻声，看向街对面）
你终于来了。

## SC02 旧书店门口 · 夜 · 内/外

[画面] 温暖的钨丝灯光从书店橱窗透出，玻璃上挂满水珠。木门被推开，风铃轻响。

陈默：（收起雨伞，递出一封旧信）
有些答案，只能当面给你。
`;

function extractJsonFromAgentOutput(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('智能体返回内容为空');

  // 1. Direct JSON
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  // 2. Fenced ```json ... ``` block
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }

  // 3. First balanced {...} object
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
  }

  throw new Error('未能从智能体输出中解析出合法的 JSON 分镜结构');
}

function buildLocalStoryboardFromScript(
  doc: ProjectScriptDoc,
  defaultCodePrefix: string
): StoryboardImportPayload {
  const source = (doc.scriptMarkdown.trim() || doc.storyOutline.trim()).trim();
  if (!source) {
    throw new Error('请先编写故事大纲或剧本正文，再转换为分镜。');
  }

  const lines = source.split(/\r?\n/);
  const sections: Array<{ code: string; title: string; bodyLines: string[] }> = [];
  const headingRegex = /^(?:#{1,3}\s*|【)?(SC\d+|CH\d+|第[一二三四五六七八九十\d]+[场幕章])[:：\s\-—]*(.*)$/i;
  const mdHeadingRegex = /^#{1,3}\s+(.+)$/;

  let current: { code: string; title: string; bodyLines: string[] } | null = null;
  let seq = 1;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const match = line.match(headingRegex);
    if (match) {
      if (current) sections.push(current);
      const rawCode = match[1].replace(/[^a-zA-Z0-9_-]/g, '');
      const code = rawCode || `${defaultCodePrefix}${String(seq).padStart(2, '0')}`;
      const title = (match[2] || match[1]).replace(/】$/, '').trim() || `场景 ${seq}`;
      current = { code, title, bodyLines: [] };
      seq += 1;
      continue;
    }
    const mdMatch = line.match(mdHeadingRegex);
    if (mdMatch) {
      if (current) sections.push(current);
      const code = `${defaultCodePrefix}${String(seq).padStart(2, '0')}`;
      current = { code, title: mdMatch[1].trim(), bodyLines: [] };
      seq += 1;
      continue;
    }
    if (!current) {
      current = {
        code: `${defaultCodePrefix}${String(seq).padStart(2, '0')}`,
        title: doc.title.trim() || '第一场',
        bodyLines: [],
      };
      seq += 1;
    }
    current.bodyLines.push(rawLine);
  }
  if (current) sections.push(current);

  const styleSuffix = doc.styleNotes.trim() ? `，风格：${doc.styleNotes.trim()}` : '';
  const usedCodes = new Set<string>();

  const chapters = sections
    .map((sec, idx) => {
      let code = sec.code.replace(/[^a-zA-Z0-9_-]/g, '') || `${defaultCodePrefix}${String(idx + 1).padStart(2, '0')}`;
      while (usedCodes.has(code)) {
        code = `${code}_${idx + 1}`;
      }
      usedCodes.add(code);

      const paragraphs = sec.bodyLines
        .join('\n')
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean);

      const effectiveParagraphs = paragraphs.length > 0 ? paragraphs : [sec.title];
      const shots = effectiveParagraphs.map((para, sIdx) => {
        const clean = para.replace(/^\[画面\]\s*/, '').replace(/\s+/g, ' ').trim();
        const dialogueMatch = para.match(/^([^：:\n]{1,12})[：:]\s*(.+)$/m);
        const dialogue = dialogueMatch ? dialogueMatch[2].trim() : undefined;
        const characterNames = dialogueMatch
          ? [dialogueMatch[1].replace(/[（(].*?[）)]/g, '').trim()].filter(Boolean)
          : undefined;
        const titleSnippet = clean.slice(0, 22) + (clean.length > 22 ? '…' : '');
        return {
          shotNo: sIdx + 1,
          title: titleSnippet || `镜头 ${sIdx + 1}`,
          framing: sIdx === 0 ? 'WS' : dialogue ? 'CU' : 'MS',
          cameraMove: sIdx === 0 ? '缓慢推进' : '平稳跟拍',
          durationSec: dialogue ? 5 : 4,
          ...(dialogue ? { dialogue } : {}),
          ...(characterNames && characterNames.length > 0 ? { characterNames } : {}),
          locationName: sec.title.slice(0, 40),
          prompt: `${clean}${styleSuffix}`.slice(0, 3800),
          motionStrength: 0.5,
        };
      });

      return {
        code,
        title: sec.title.slice(0, 180),
        ...(doc.styleNotes.trim() ? { continuityNote: doc.styleNotes.trim() } : {}),
        shots,
      };
    })
    .filter((ch) => ch.shots.length > 0);

  return StoryboardImportPayloadSchema.parse({ chapters });
}

export function ScriptView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const zh = language === 'zh';

  const [doc, setDoc] = useState<ProjectScriptDoc>(EMPTY_SCRIPT_DOC);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<EditorTab>('script');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // CLI Agent state
  const [agentSettings, setAgentSettings] = useState<AgentCliSettings | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<AgentCliProvider>('dsh');
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiRunningId, setAiRunningId] = useState<string | null>(null);
  const [aiOutput, setAiOutput] = useState<string>('');
  const [aiLastAction, setAiLastAction] = useState<AiActionKind | null>(null);

  // Convert-to-Storyboard Modal state
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertingRunId, setConvertingRunId] = useState<string | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<StoryboardImportPayload | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let active = true;
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void Promise.all([bridge.getProjectScript(), bridge.getAgentCliSettings()])
      .then(([scriptDoc, cliSettings]) => {
        if (!active) return;
        if (scriptDoc) {
          setDoc(scriptDoc);
        }
        setAgentSettings(cliSettings);
        setSelectedAgentId(cliSettings.defaultAgentId);
        setDirty(false);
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
  }, [activeProject?.projectId]);

  const updateField = <K extends keyof ProjectScriptDoc>(
    key: K,
    value: ProjectScriptDoc[K]
  ): void => {
    setDoc((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const handleSave = useCallback(async (): Promise<boolean> => {
    const bridge = window.airDirector;
    if (!bridge) return false;
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await bridge.saveProjectScript(doc);
      setDoc(saved);
      setDirty(false);
      setFeedback({
        type: 'ok',
        text: zh ? '故事与剧本已保存至项目 01_brief/story_script.json' : 'Script saved to 01_brief/story_script.json.',
      });
      return true;
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
      return false;
    } finally {
      setSaving(false);
    }
  }, [doc, zh]);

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

  const handleAiAssist = async (action: AiActionKind): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const presetMeta = activeProject ? GENRE_PRESETS[activeProject.preset] : null;
    const contextParts = [
      `项目名称：${doc.title || activeProject?.title || '未命名项目'}`,
      presetMeta ? `视频类型：${presetMeta.label}（${presetMeta.aspectRatio}，${presetMeta.fps}fps）` : '',
      doc.logline.trim() ? `一句话梗概：${doc.logline.trim()}` : '',
      doc.styleNotes.trim() ? `视觉风格与基调：${doc.styleNotes.trim()}` : '',
      doc.charactersNote.trim() ? `角色与场景设定：\n${doc.charactersNote.trim()}` : '',
      doc.storyOutline.trim() ? `当前故事大纲：\n${doc.storyOutline.trim()}` : '',
      doc.scriptMarkdown.trim() ? `当前剧本正文：\n${doc.scriptMarkdown.trim()}` : '',
      aiInstruction.trim() ? `导演补充要求：${aiInstruction.trim()}` : '',
    ].filter(Boolean);

    const taskPrompts: Record<AiActionKind, string> = {
      expand_story:
        '请作为专业影视编剧，根据以上设定创作/扩写一份结构清晰的故事大纲（包含开端、发展、高潮、结局与情绪曲线），直接输出中文 Markdown 文本，不要输出多余寒暄。',
      draft_script:
        '请作为专业影视编剧，根据以上故事设定与大纲撰写标准分场剧本。每场使用 "## SC01 场景名称 · 日/夜 · 内/外" 标题，包含 [画面] 视觉动作描写与人物对白，注重电影感与镜头可拍性。直接输出剧本正文。',
      polish_script:
        '请作为导演兼编剧，润色优化以上剧本正文：增强视觉画面感、压缩冗余对白、明确镜头节奏，保持 "## SC01 ..." 分场结构不变。直接输出润色后的完整剧本。',
    };

    const prompt = `${contextParts.join('\n\n')}\n\n---\n任务要求：${taskPrompts[action]}`;
    const runId = `script-ai-${Date.now().toString(36)}`;
    setAiRunningId(runId);
    setAiLastAction(action);
    setAiOutput('');
    setFeedback(null);

    try {
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
      });
      if (res.ok && res.stdout.trim()) {
        setAiOutput(res.stdout.trim());
      } else {
        const msg = res.error || res.stderr.trim() || '智能体未返回有效内容';
        setFeedback({ type: 'err', text: msg });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiRunningId(null);
    }
  };

  const handleCancelAi = async (): Promise<void> => {
    if (!aiRunningId) return;
    await window.airDirector?.cancelAgentCliRun(aiRunningId);
  };

  const applyAiOutput = (target: EditorTab, mode: 'replace' | 'append'): void => {
    if (!aiOutput.trim()) return;
    const key = target === 'story' ? 'storyOutline' : 'scriptMarkdown';
    const current = doc[key].trim();
    const nextVal = mode === 'append' && current ? `${current}\n\n${aiOutput}` : aiOutput;
    updateField(key, nextVal);
    setActiveTab(target);
    setFeedback({
      type: 'ok',
      text:
        target === 'story'
          ? zh
            ? '已采纳到故事大纲'
            : 'Applied to Story Outline'
          : zh
            ? '已采纳到剧本正文'
            : 'Applied to Script',
    });
  };

  const handleOpenConvertModal = (): void => {
    setConvertError(null);
    setPreviewPayload(null);
    setConvertOpen(true);
  };

  const handleLocalConvert = (): void => {
    setConvertError(null);
    try {
      const prefix = activeProject?.preset === 'film' ? 'SC' : 'ch';
      const payload = buildLocalStoryboardFromScript(doc, prefix);
      setPreviewPayload(payload);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAiConvertToStoryboard = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const content = doc.scriptMarkdown.trim() || doc.storyOutline.trim();
    if (!content) {
      setConvertError(zh ? '请先编写故事大纲或剧本正文。' : 'Please write a story or script first.');
      return;
    }

    const prefix = activeProject?.preset === 'film' ? 'SC' : 'ch';
    const prompt = [
      '你是 AirDirector 专业分镜导演，请将以下故事与剧本拆解为可直接拍摄的标准分镜 JSON。',
      `项目名称：${doc.title || activeProject?.title || ''}`,
      doc.styleNotes.trim() ? `视觉风格：${doc.styleNotes.trim()}` : '',
      doc.charactersNote.trim() ? `角色与场景设定：\n${doc.charactersNote.trim()}` : '',
      `剧本/故事内容：\n${content}`,
      '---',
      '请严格只输出一个合法 JSON 对象（不要任何解释或多余文字），结构必须完全符合以下 Schema：',
      `{
  "chapters": [
    {
      "code": "${prefix}01",
      "title": "场次或章节标题",
      "continuityNote": "本场光线、色调、连戏说明",
      "shots": [
        {
          "shotNo": 1,
          "title": "镜头简短标题",
          "framing": "WS | MS | CU | ECU | OTS",
          "cameraMove": "固定 | 缓慢推进 | 摇镜 | 跟拍",
          "durationSec": 5,
          "dialogue": "可选对白",
          "characterNames": ["角色名"],
          "locationName": "场景名称",
          "prompt": "面向视频生成模型的精简高画面感中文提示词（含主体、动作、景别、光影、氛围）",
          "motionStrength": 0.5
        }
      ]
    }
  ]
}`,
      '要求：code 仅包含字母数字下划线或短横线；每场至少 2 个镜头；shotNo 从 1 递增；durationSec 为 3-10 的整数。',
    ]
      .filter(Boolean)
      .join('\n\n');

    const runId = `script-to-sb-${Date.now().toString(36)}`;
    setConvertingRunId(runId);
    setConvertError(null);
    setPreviewPayload(null);

    try {
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
      });
      if (!res.ok) {
        setConvertError(res.error || res.stderr.trim() || '智能体拆解失败');
        return;
      }
      const rawJson = extractJsonFromAgentOutput(res.stdout);
      const parsed = StoryboardImportPayloadSchema.safeParse(rawJson);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        setConvertError(
          `AI 返回的分镜 JSON 校验失败：${first?.path.join('.') || 'root'} ${first?.message ?? ''}`
        );
        return;
      }
      setPreviewPayload(parsed.data);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : String(err));
    } finally {
      setConvertingRunId(null);
    }
  };

  const handleConfirmImportStoryboard = async (): Promise<void> => {
    if (!previewPayload) return;
    const bridge = window.airDirector;
    if (!bridge) return;
    setImporting(true);
    setConvertError(null);
    try {
      if (dirty) {
        await bridge.saveProjectScript(doc);
        setDirty(false);
      }
      await bridge.importStoryboard(previewPayload);
      setConvertOpen(false);
      setActiveRoute('workbench');
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const stats = useMemo(() => {
    const storyChars = doc.storyOutline.replace(/\s+/g, '').length;
    const scriptChars = doc.scriptMarkdown.replace(/\s+/g, '').length;
    const totalChars = storyChars + scriptChars;
    const estMinutes = Math.max(0, Math.round((scriptChars / 180) * 10) / 10);
    return { storyChars, scriptChars, totalChars, estMinutes };
  }, [doc.storyOutline, doc.scriptMarkdown]);

  const previewStats = useMemo(() => {
    if (!previewPayload) return null;
    const chapters = previewPayload.chapters.length;
    const shots = previewPayload.chapters.reduce((sum, ch) => sum + ch.shots.length, 0);
    return { chapters, shots };
  }, [previewPayload]);

  const presetLabel = activeProject ? GENRE_PRESETS[activeProject.preset]?.label : '';

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-400">
        {zh ? '正在加载项目剧本...' : 'Loading project script...'}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeroHeader
        themeKey="storyboard"
        icon={<BookOpenText className="h-5 w-5" />}
        title={zh ? '剧本' : 'Script'}
        subtitle={
          activeProject
            ? `${activeProject.title} · ${presetLabel} · ${activeProject.videoSpec.aspect_ratio}`
            : undefined
        }
        badges={
          <>
            <HeroMetaPill mono>
              {zh ? `${stats.totalChars} 字` : `${stats.totalChars} chars`}
            </HeroMetaPill>
            {stats.scriptChars > 0 && (
              <HeroMetaPill mono>
                {zh ? `约 ${stats.estMinutes} 分钟` : `~${stats.estMinutes} min`}
              </HeroMetaPill>
            )}
            <HeroMetaPill accent={dirty}>
              {dirty ? (zh ? '未保存' : 'Unsaved') : zh ? '已保存' : 'Saved'}
            </HeroMetaPill>
          </>
        }
        actions={
          <>
            <HeroActionButton onClick={() => void handleSave()}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{saving ? (zh ? '保存中...' : 'Saving...') : zh ? '保存剧本' : 'Save Script'}</span>
            </HeroActionButton>
            <HeroActionButton variant="primary" onClick={handleOpenConvertModal}>
              <Layers className="h-3.5 w-3.5" />
              <span>{zh ? '转为分镜' : 'Convert to Storyboard'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </HeroActionButton>
          </>
        }
      />

      {feedback && (
        <div
          className={`mx-5 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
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

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Sidebar: Story Bible + AI Script Assistant */}
        <aside
          className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-r p-4"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          {/* Story Core Settings */}
          <div className="space-y-3">
            <div className="text-[11px] font-semibold tracking-wider text-slate-400">
              {zh ? '故事设定' : 'STORY BIBLE'}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                {zh ? '一句话梗概 (Logline)' : 'Logline'}
              </label>
              <textarea
                rows={2}
                value={doc.logline}
                onChange={(e) => updateField('logline', e.target.value)}
                placeholder={zh ? '用一两句话概括核心冲突与故事主线...' : 'Summarize the core premise in 1-2 sentences...'}
                className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                {zh ? '视觉风格与情绪基调' : 'Visual Style & Tone'}
              </label>
              <input
                type="text"
                value={doc.styleNotes}
                onChange={(e) => updateField('styleNotes', e.target.value)}
                placeholder={zh ? '如：冷暖霓虹对比、35mm胶片颗粒、克制悬疑' : 'e.g. Neo-noir neon, 35mm film grain, tense'}
                className="w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-300">
                {zh ? '主要角色与场景设定' : 'Characters & Locations'}
              </label>
              <textarea
                rows={4}
                value={doc.charactersNote}
                onChange={(e) => updateField('charactersNote', e.target.value)}
                placeholder={zh ? '例如：\n- 林夏：28岁建筑师，穿米色风衣\n- 京都雨夜街角：湿润石板路与暖黄灯笼' : 'Key characters, appearances, and locations...'}
                className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="h-px shrink-0" style={{ background: 'var(--border-subtle)' }} />

          {/* AI Script Writing Assistant */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
                <Bot className="h-3.5 w-3.5 text-blue-400" />
                {zh ? '智能体编剧助手' : 'AI SCRIPT ASSISTANT'}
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

            <input
              type="text"
              value={aiInstruction}
              onChange={(e) => setAiInstruction(e.target.value)}
              placeholder={zh ? '可选补充指令（如：控制在3场、增强反转）' : 'Optional instruction (e.g. 3 scenes, twist ending)'}
              className="w-full rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
            />

            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                disabled={aiRunningId !== null}
                onClick={() => void handleAiAssist('expand_story')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-300 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {zh ? 'AI 扩写故事大纲' : 'Expand Story Outline'}
              </button>
              <button
                type="button"
                disabled={aiRunningId !== null}
                onClick={() => void handleAiAssist('draft_script')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-300 disabled:opacity-50"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {zh ? 'AI 生成分场剧本' : 'Generate Scene Script'}
              </button>
              <button
                type="button"
                disabled={aiRunningId !== null || !doc.scriptMarkdown.trim()}
                onClick={() => void handleAiAssist('polish_script')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#181d27] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-300 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {zh ? 'AI 润色与优化节奏' : 'Polish Script & Pacing'}
              </button>
            </div>

            {aiRunningId && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-2 text-[11px] text-blue-300">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {zh ? '智能体创作中...' : 'Generating...'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCancelAi()}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/25"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  {zh ? '停止' : 'Stop'}
                </button>
              </div>
            )}

            {aiOutput && (
              <div className="space-y-2 rounded-lg border border-blue-500/30 bg-[#0d1017] p-2.5">
                <div className="flex items-center justify-between text-[10px] font-medium text-blue-300">
                  <span>{zh ? 'AI 生成结果预览' : 'AI Draft Preview'}</span>
                  <button
                    type="button"
                    onClick={() => setAiOutput('')}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    ✕
                  </button>
                </div>
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-200">
                  {aiOutput}
                </pre>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      applyAiOutput(aiLastAction === 'expand_story' ? 'story' : 'script', 'replace')
                    }
                    className="flex-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
                  >
                    {aiLastAction === 'expand_story'
                      ? zh
                        ? '填入故事大纲'
                        : 'Apply to Story'
                      : zh
                        ? '填入剧本正文'
                        : 'Apply to Script'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      applyAiOutput(aiLastAction === 'expand_story' ? 'story' : 'script', 'append')
                    }
                    className="rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
                  >
                    {zh ? '追加' : 'Append'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Writing Workspace */}
        <section className="flex flex-1 min-w-0 flex-col overflow-hidden bg-[#0f1115]">
          <div
            className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-2.5"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('story')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  activeTab === 'story'
                    ? 'border border-blue-500/40 bg-blue-500/20 text-blue-300'
                    : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {zh ? `故事大纲 (${stats.storyChars})` : `Story Outline (${stats.storyChars})`}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('script')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  activeTab === 'script'
                    ? 'border border-blue-500/40 bg-blue-500/20 text-blue-300'
                    : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {zh ? `完整剧本 (${stats.scriptChars})` : `Full Script (${stats.scriptChars})`}
              </button>
            </div>

            <div className="flex items-center gap-2">
              {activeTab === 'script' && !doc.scriptMarkdown.trim() && (
                <button
                  type="button"
                  onClick={() => updateField('scriptMarkdown', SAMPLE_SCRIPT_TEMPLATE)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  {zh ? '插入分场模板' : 'Insert Scene Template'}
                </button>
              )}
              <span className="text-[11px] text-slate-500">
                {zh ? '⌘/Ctrl + S 保存' : '⌘/Ctrl + S to save'}
              </span>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden p-5">
            {activeTab === 'story' ? (
              <textarea
                value={doc.storyOutline}
                onChange={(e) => updateField('storyOutline', e.target.value)}
                placeholder={
                  zh
                    ? '在这里构思与撰写完整故事大纲（起承转合、人物弧光、核心情节点）...\n\n写完后可在左侧点击「AI 生成分场剧本」，或直接点击右上角「转为分镜」。'
                    : 'Write your story outline, plot beats, and narrative arc here...'
                }
                className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
            ) : (
              <textarea
                value={doc.scriptMarkdown}
                onChange={(e) => updateField('scriptMarkdown', e.target.value)}
                placeholder={
                  zh
                    ? '在这里编写分场剧本（推荐使用 ## SC01 场次标题 分场，写清 [画面] 动作与人物对白）...\n\n完成后点击右上角「转为分镜」，即可自动拆解为分镜并进入拍摄流程。'
                    : 'Write your scene-by-scene script here (e.g. ## SC01 Scene Title)...'
                }
                className="h-full w-full resize-none rounded-xl border border-white/10 bg-[#141821] p-5 text-[13px] leading-7 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500/60"
              />
            )}
          </div>
        </section>
      </div>

      {/* Convert Script -> Storyboard Modal */}
      {convertOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <header
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-100">
                  {zh ? '将剧本转换为分镜' : 'Convert Script to Storyboard'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setConvertOpen(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={convertingRunId !== null}
                  onClick={() => void handleAiConvertToStoryboard()}
                  className="flex flex-col items-start gap-1 rounded-xl border border-blue-500/40 bg-blue-500/10 p-3.5 text-left transition hover:bg-blue-500/20 disabled:opacity-50"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-300">
                    {convertingRunId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {zh ? 'AI 智能拆解分镜（推荐）' : 'AI Smart Breakdown (Recommended)'}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {zh
                      ? `调用 ${agentSettings?.agents[selectedAgentId].name ?? selectedAgentId} 自动拆分场次、景别、运镜、时长与视觉提示词。`
                      : `Use ${agentSettings?.agents[selectedAgentId].name ?? selectedAgentId} to break scenes into structured shots.`}
                  </p>
                </button>

                <button
                  type="button"
                  disabled={convertingRunId !== null}
                  onClick={handleLocalConvert}
                  className="flex flex-col items-start gap-1 rounded-xl border border-white/10 bg-[#181d27] p-3.5 text-left transition hover:border-white/25 hover:bg-[#1f2633] disabled:opacity-50"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                    <Wand2 className="h-3.5 w-3.5 text-emerald-400" />
                    {zh ? '本地规则快速拆解' : 'Instant Local Breakdown'}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {zh
                      ? '按 ## SC01 场次标题与段落即时生成分镜草案，无需等待 AI。'
                      : 'Parse ## SC01 headings and paragraphs into storyboard drafts instantly.'}
                  </p>
                </button>
              </div>

              {convertingRunId && (
                <div className="flex items-center justify-between rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-300">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {zh ? '正在调用智能体拆解分镜，请稍候...' : 'Breaking down script into storyboard...'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void window.airDirector?.cancelAgentCliRun(convertingRunId)}
                    className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-300"
                  >
                    {zh ? '取消' : 'Cancel'}
                  </button>
                </div>
              )}

              {convertError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {convertError}
                </div>
              )}

              {previewPayload && previewStats && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {zh
                        ? `拆解完成：共 ${previewStats.chapters} 个场次 / ${previewStats.shots} 个镜头`
                        : `Ready: ${previewStats.chapters} chapters / ${previewStats.shots} shots`}
                    </span>
                  </div>

                  <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-white/10 bg-[#0d1017] p-3">
                    {previewPayload.chapters.map((ch) => (
                      <div
                        key={ch.code}
                        className="rounded-lg border border-white/10 bg-[#141821] p-2.5"
                      >
                        <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-slate-100">
                          <span>
                            <span className="mono mr-1.5 text-blue-400">{ch.code}</span>
                            {ch.title}
                          </span>
                          <span className="mono text-[10px] text-slate-400">
                            {ch.shots.length} {zh ? '镜' : 'shots'}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {ch.shots.map((s) => (
                            <div
                              key={`${ch.code}-${s.shotNo}`}
                              className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                            >
                              <span className="truncate">
                                <span className="mono mr-1.5 text-slate-500">#{s.shotNo}</span>
                                {s.title}
                              </span>
                              <span className="mono shrink-0 text-[10px] text-slate-500">
                                {[s.framing, s.cameraMove, s.durationSec ? `${s.durationSec}s` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <footer
              className="flex items-center justify-end gap-2 border-t px-5 py-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setConvertOpen(false)}
                className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#242a38]"
              >
                {zh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!previewPayload || importing}
                onClick={() => void handleConfirmImportStoryboard()}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                {importing
                  ? zh
                    ? '导入中...'
                    : 'Importing...'
                  : zh
                    ? '导入分镜并前往拆解'
                    : 'Import & Open Storyboard'}
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
