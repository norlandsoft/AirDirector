import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Layers,
  Loader2,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  SCRIPT_PRESET_PROFILES,
  StoryboardImportPayloadSchema,
  type AgentCliProvider,
  type PresetId,
  type ProjectScriptIndexV2,
  type ScriptUnitMeta,
  type StoryboardImportPayload,
} from '@airdirector/shared';
import {
  buildAiStoryboardPrompt,
  buildLocalStoryboardFromUnits,
  extractJsonFromAgentOutput,
  type UnitForStoryboard,
} from './scriptPrompts';

interface ConvertStoryboardModalProps {
  open: boolean;
  zh: boolean;
  preset: PresetId;
  index: ProjectScriptIndexV2;
  activeUnit: ScriptUnitMeta | null;
  selectedAgentId: AgentCliProvider;
  agentDisplayName: string;
  onBeforeImport: () => Promise<void>;
  onClose: () => void;
  onImported: () => void;
}

export function ConvertStoryboardModal({
  open,
  zh,
  preset,
  index,
  activeUnit,
  selectedAgentId,
  agentDisplayName,
  onBeforeImport,
  onClose,
  onImported,
}: ConvertStoryboardModalProps): React.JSX.Element | null {
  const [scope, setScope] = useState<'current' | 'all'>(
    index.units.length > 1 && activeUnit ? 'current' : 'all'
  );
  const [convertingRunId, setConvertingRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<StoryboardImportPayload | null>(null);
  const [importing, setImporting] = useState(false);

  const previewStats = useMemo(() => {
    if (!previewPayload) return null;
    const chapters = previewPayload.chapters.length;
    const shots = previewPayload.chapters.reduce((sum, ch) => sum + ch.shots.length, 0);
    return { chapters, shots };
  }, [previewPayload]);

  if (!open) return null;

  const collectTargetItems = async (): Promise<UnitForStoryboard[]> => {
    const bridge = window.airDirector;
    if (!bridge) throw new Error('Bridge unavailable');
    const targetUnits =
      scope === 'current' && activeUnit ? [activeUnit] : index.units;
    const items: UnitForStoryboard[] = [];
    for (const unit of targetUnits) {
      const content = await bridge.readScriptUnit(unit.id);
      const storyText = content.expandedText.trim() || content.sourceText.trim();
      const scriptText = content.scriptText.trim();
      if (storyText || scriptText) {
        items.push({ unit, storyText, scriptText });
      }
    }
    if (items.length === 0) {
      throw new Error(zh ? '所选范围内暂无可用剧本或故事正文。' : 'No script or story content found.');
    }
    return items;
  };

  const handleLocalConvert = async (): Promise<void> => {
    setError(null);
    try {
      await onBeforeImport();
      const items = await collectTargetItems();
      const prefix = preset === 'film' ? 'SC' : SCRIPT_PRESET_PROFILES[preset].codePrefix;
      const payload = buildLocalStoryboardFromUnits(items, index.bible.styleNotes, prefix);
      setPreviewPayload(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAiConvert = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setError(null);
    setPreviewPayload(null);
    const runId = `script-to-sb-${Date.now().toString(36)}`;
    setConvertingRunId(runId);

    try {
      await onBeforeImport();
      const items = await collectTargetItems();
      const prompt = buildAiStoryboardPrompt(index, items, preset);
      const res = await bridge.runAgentCliTask({
        runId,
        agentId: selectedAgentId,
        prompt,
      });
      if (!res.ok) {
        setError(res.error || res.stderr.trim() || '智能体拆解失败');
        return;
      }
      const rawJson = extractJsonFromAgentOutput(res.stdout);
      const parsed = StoryboardImportPayloadSchema.safeParse(rawJson);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        setError(
          `AI 返回的分镜 JSON 校验失败：${first?.path.join('.') || 'root'} ${first?.message ?? ''}`
        );
        return;
      }
      setPreviewPayload(parsed.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setConvertingRunId(null);
    }
  };

  const handleConfirm = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !previewPayload) return;
    setImporting(true);
    setError(null);
    try {
      await bridge.importStoryboard(previewPayload);
      setPreviewPayload(null);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  return (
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
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {index.units.length > 1 && activeUnit && (
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#121620] px-3.5 py-2.5">
              <span className="text-xs text-slate-300">
                {zh ? '转换范围' : 'Conversion Scope'}
              </span>
              <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#0d1017] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setScope('current');
                    setPreviewPayload(null);
                  }}
                  className={`rounded-md px-2.5 py-1 ${
                    scope === 'current' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {zh ? `仅当前章 (${activeUnit.code})` : `Current (${activeUnit.code})`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScope('all');
                    setPreviewPayload(null);
                  }}
                  className={`rounded-md px-2.5 py-1 ${
                    scope === 'all' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {zh ? `全部 ${index.units.length} 章` : `All ${index.units.length} Units`}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={convertingRunId !== null}
              onClick={() => void handleAiConvert()}
              className="flex flex-col items-start gap-1 rounded-xl border border-blue-500/40 bg-blue-500/10 p-3.5 text-left transition hover:bg-blue-500/20 disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-300">
                {convertingRunId ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {zh ? 'AI 智能拆解分镜（推荐）' : 'AI Smart Breakdown'}
              </div>
              <p className="text-[11px] text-slate-400">
                {zh
                  ? `调用 ${agentDisplayName} 自动拆分场次、景别、运镜、时长与视觉提示词。`
                  : `Use ${agentDisplayName} to break scenes into structured shots.`}
              </p>
            </button>

            <button
              type="button"
              disabled={convertingRunId !== null}
              onClick={() => void handleLocalConvert()}
              className="flex flex-col items-start gap-1 rounded-xl border border-white/10 bg-[#181d27] p-3.5 text-left transition hover:border-white/25 hover:bg-[#1f2633] disabled:opacity-50"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                <Wand2 className="h-3.5 w-3.5 text-emerald-400" />
                {zh ? '本地规则快速拆解' : 'Instant Local Breakdown'}
              </div>
              <p className="text-[11px] text-slate-400">
                {zh
                  ? '按 ## SC01 / SEG01 场次标题与段落即时生成分镜草案，无需等待 AI。'
                  : 'Parse scene headings and paragraphs into storyboard drafts instantly.'}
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

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {previewPayload && previewStats && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {zh
                    ? `拆解完成：共 ${previewStats.chapters} 个场次 / ${previewStats.shots} 个镜头`
                    : `Ready: ${previewStats.chapters} groups / ${previewStats.shots} shots`}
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
            onClick={onClose}
            className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#242a38]"
          >
            {zh ? '取消' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={!previewPayload || importing}
            onClick={() => void handleConfirm()}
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
  );
}
