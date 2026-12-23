import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  FileText,
  FolderUp,
  Loader2,
  Merge,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  countNonWhitespaceChars,
  splitTextIntoChapters,
  type AgentCliProvider,
  type ChapterSplitStrategy,
  type ImportedTextFilePayload,
  type ProjectScriptIndexV2,
  type SplitChapterDraft,
} from '@airdirector/shared';
import { buildAiChapterSplitPrompt, extractJsonFromAgentOutput } from './scriptPrompts';

interface ImportNovelModalProps {
  open: boolean;
  zh: boolean;
  unitLabel: string;
  selectedAgentId: AgentCliProvider;
  hasExistingContent: boolean;
  onClose: () => void;
  onCommitted: (nextIndex: ProjectScriptIndexV2) => void;
}

type ImportSourceTab = 'file' | 'paste';

export function ImportNovelModal({
  open,
  zh,
  unitLabel,
  selectedAgentId,
  hasExistingContent,
  onClose,
  onCommitted,
}: ImportNovelModalProps): React.JSX.Element | null {
  const [sourceTab, setSourceTab] = useState<ImportSourceTab>('file');
  const [importedFiles, setImportedFiles] = useState<ImportedTextFilePayload[]>([]);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [strategy, setStrategy] = useState<ChapterSplitStrategy>('auto');
  const [maxChars, setMaxChars] = useState(1800);
  const [commitMode, setCommitMode] = useState<'append' | 'replace'>(
    hasExistingContent ? 'append' : 'replace'
  );
  const [customDrafts, setCustomDrafts] = useState<SplitChapterDraft[] | null>(null);
  const [aiSplitting, setAiSplitting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const computedDrafts = useMemo<SplitChapterDraft[]>(() => {
    if (customDrafts) return customDrafts;
    if (sourceTab === 'file') {
      if (importedFiles.length === 0) return [];
      // Multiple uploaded files: if each file is a single chapter, preserve file boundaries cleanly
      if (importedFiles.length > 1) {
        return importedFiles.flatMap((file) => {
          const baseTitle = file.fileName.replace(/\.[^.]+$/, '');
          const splits = splitTextIntoChapters(file.text, {
            strategy,
            maxCharsPerChapter: maxChars,
            fallbackTitle: baseTitle,
          });
          return splits;
        });
      }
      const single = importedFiles[0]!;
      return splitTextIntoChapters(single.text, {
        strategy,
        maxCharsPerChapter: maxChars,
        fallbackTitle: single.fileName.replace(/\.[^.]+$/, ''),
      });
    }

    if (!pasteText.trim()) return [];
    return splitTextIntoChapters(pasteText, {
      strategy,
      maxCharsPerChapter: maxChars,
      fallbackTitle: pasteTitle.trim() || `第 1 ${unitLabel}`,
    });
  }, [customDrafts, sourceTab, importedFiles, pasteText, pasteTitle, strategy, maxChars, unitLabel]);

  if (!open) return null;

  const resetAndClose = (): void => {
    setError(null);
    setCustomDrafts(null);
    onClose();
  };

  const handlePickFiles = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setError(null);
    try {
      const files = await bridge.importScriptTextFiles();
      if (files.length > 0) {
        setImportedFiles(files);
        setCustomDrafts(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAiSplit = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const raw =
      sourceTab === 'file'
        ? importedFiles.map((f) => f.text).join('\n\n')
        : pasteText;
    if (!raw.trim()) {
      setError(zh ? '请先上传文件或粘贴小说正文。' : 'Please upload a file or paste text first.');
      return;
    }
    setAiSplitting(true);
    setError(null);
    try {
      const res = await bridge.runAgentCliTask({
        runId: `split-novel-${Date.now().toString(36)}`,
        agentId: selectedAgentId,
        prompt: buildAiChapterSplitPrompt(raw),
      });
      if (!res.ok) {
        setError(res.error || res.stderr.trim() || 'AI 智能分章失败');
        return;
      }
      const parsed = extractJsonFromAgentOutput(res.stdout) as {
        chapters?: Array<{ title?: string; text?: string }>;
      };
      const items = Array.isArray(parsed?.chapters) ? parsed.chapters : [];
      const cleaned: SplitChapterDraft[] = items
        .map((item, idx) => {
          const text = String(item.text ?? '').trim();
          return {
            title: String(item.title ?? `第${idx + 1}章`).trim() || `第${idx + 1}章`,
            text,
            charCount: countNonWhitespaceChars(text),
          };
        })
        .filter((d) => d.charCount > 0);
      if (cleaned.length === 0) {
        setError('AI 未返回有效章节列表，请改用本地规则分章。');
        return;
      }
      setCustomDrafts(cleaned);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAiSplitting(false);
    }
  };

  const updateDraftTitle = (idx: number, title: string): void => {
    const list = [...computedDrafts];
    if (!list[idx]) return;
    list[idx] = { ...list[idx]!, title };
    setCustomDrafts(list);
  };

  const mergeWithPrev = (idx: number): void => {
    if (idx <= 0) return;
    const list = [...computedDrafts];
    const prev = list[idx - 1]!;
    const curr = list[idx]!;
    const mergedText = `${prev.text.trim()}\n\n${curr.text.trim()}`;
    list[idx - 1] = {
      title: prev.title,
      text: mergedText,
      charCount: countNonWhitespaceChars(mergedText),
    };
    list.splice(idx, 1);
    setCustomDrafts(list);
  };

  const removeDraft = (idx: number): void => {
    const list = [...computedDrafts];
    list.splice(idx, 1);
    setCustomDrafts(list);
  };

  const handleConfirmImport = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || computedDrafts.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      let importRecords = importedFiles.map((f) => f.importRecord);
      if (sourceTab === 'paste') {
        const archived = await bridge.archivePastedScriptText({
          fileName: pasteTitle.trim() ? `${pasteTitle.trim()}.txt` : 'pasted_novel.txt',
          text: pasteText,
        });
        importRecords = [archived.importRecord];
      }
      const nextIndex = await bridge.commitSplitScriptUnits({
        mode: commitMode,
        units: computedDrafts.map((d) => ({
          title: d.title.trim() || `未命名${unitLabel}`,
          sourceText: d.text,
        })),
        importRecords,
      });
      setImportedFiles([]);
      setPasteText('');
      setPasteTitle('');
      setCustomDrafts(null);
      onCommitted(nextIndex);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const totalChars = computedDrafts.reduce((sum, d) => sum + d.charCount, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <header
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <FolderUp className="h-4 w-4 text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {zh ? '导入外部小说 / 纯文本并智能分章' : 'Import External Novel / Text & Split Chapters'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {zh
                  ? '适配 Gemini、豆包等工具生成的纯文字，自动归档原始底稿并识别中英文章节'
                  : 'Supports UTF-8/GBK plain text from Gemini or Doubao, archiving the original source.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid flex-1 min-h-0 grid-cols-1 divide-y overflow-hidden md:grid-cols-2 md:divide-x md:divide-y-0" style={{ borderColor: 'var(--border-subtle)' }}>
          {/* Left pane: Source selection */}
          <div className="flex flex-col gap-3 overflow-y-auto p-5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setSourceTab('file');
                  setCustomDrafts(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  sourceTab === 'file'
                    ? 'border border-blue-500/40 bg-blue-500/15 text-blue-300'
                    : 'border border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                }`}
              >
                <FolderUp className="h-3.5 w-3.5" />
                {zh ? '上传 .txt / .md 文件' : 'Upload .txt / .md'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceTab('paste');
                  setCustomDrafts(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  sourceTab === 'paste'
                    ? 'border border-blue-500/40 bg-blue-500/15 text-blue-300'
                    : 'border border-white/10 bg-[#141821] text-slate-400 hover:text-slate-200'
                }`}
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                {zh ? '粘贴纯文本 (Gemini / 豆包)' : 'Paste Plain Text'}
              </button>
            </div>

            {sourceTab === 'file' ? (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => void handlePickFiles()}
                  className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-[#11151d] px-4 py-7 text-center transition hover:border-blue-500/50 hover:bg-blue-500/5"
                >
                  <FileText className="h-6 w-6 text-blue-400" />
                  <div className="text-xs font-medium text-slate-200">
                    {zh ? '点击选择本地纯文本文件（支持多选）' : 'Select .txt / .md files (multi-select supported)'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {zh
                      ? '自动兼容 UTF-8 与 Windows GBK 编码，原稿只读归档至 01_brief/sources/'
                      : 'Auto-detects UTF-8/GB18030; archived read-only under 01_brief/sources/'}
                  </div>
                </button>

                {importedFiles.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-white/10 bg-[#0d1017] p-3">
                    <div className="text-[11px] font-medium text-slate-400">
                      {zh ? `已载入 ${importedFiles.length} 个文件` : `${importedFiles.length} file(s) loaded`}
                    </div>
                    {importedFiles.map((f) => (
                      <div
                        key={f.importRecord.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#141821] px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate text-slate-200">{f.fileName}</span>
                        <span className="mono shrink-0 text-[10px] text-slate-400">
                          {f.charCount} 字 · {f.encoding}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-2.5">
                <input
                  type="text"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder={zh ? '可选：来源名称（如：豆包初稿_雨夜故事）' : 'Optional source name'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
                <textarea
                  rows={11}
                  value={pasteText}
                  onChange={(e) => {
                    setPasteText(e.target.value);
                    setCustomDrafts(null);
                  }}
                  placeholder={
                    zh
                      ? '将 Gemini 或豆包生成的小说/短文直接粘贴到这里...\n\n支持自动识别“第一章 …”、“Chapter 1 …”、“## 标题”或 --- 分隔线；无标题长文也可点击下方「AI 智能分章」。'
                      : 'Paste your novel or short story text here...'
                  }
                  className="flex-1 resize-none rounded-xl border border-white/10 bg-[#11141b] p-3 text-xs leading-6 text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
                />
              </div>
            )}

            {/* Splitting strategy controls */}
            <div className="space-y-2 rounded-xl border border-white/10 bg-[#121620] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-300">
                  {zh ? '分章方式' : 'Splitting Strategy'}
                </span>
                <button
                  type="button"
                  disabled={aiSplitting}
                  onClick={() => void handleAiSplit()}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-300 hover:bg-blue-500/20 disabled:opacity-50"
                >
                  {aiSplitting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {zh ? 'AI 智能分章' : 'AI Split'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['auto', zh ? '智能识别章节标题' : 'Auto Detect Headings'],
                    ['single', zh ? '整篇作为单章' : 'Keep as Single Unit'],
                    ['char_limit', zh ? '按字数均匀切分' : 'Split by Char Count'],
                    ['blank_lines', zh ? '按多空行切分' : 'Split by Blank Lines'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setStrategy(key);
                      setCustomDrafts(null);
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                      strategy === key && !customDrafts
                        ? 'border-blue-500/50 bg-blue-500/15 text-blue-200'
                        : 'border-white/10 bg-[#171c27] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {strategy === 'char_limit' && (
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-400">
                  <span>{zh ? '每章目标字数：' : 'Target chars/chapter:'}</span>
                  <input
                    type="number"
                    min={400}
                    max={8000}
                    step={200}
                    value={maxChars}
                    onChange={(e) => {
                      setMaxChars(Number(e.target.value) || 1800);
                      setCustomDrafts(null);
                    }}
                    className="mono w-24 rounded border border-white/10 bg-[#0d1017] px-2 py-0.5 text-right text-xs text-slate-200"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Right pane: Chapter split preview & adjustment */}
          <div className="flex flex-col overflow-hidden p-5">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                {zh
                  ? `分章预览：共 ${computedDrafts.length} 个${unitLabel} · ${totalChars} 字`
                  : `Preview: ${computedDrafts.length} units · ${totalChars} chars`}
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#11141b] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setCommitMode('append')}
                  className={`rounded-md px-2 py-0.5 ${
                    commitMode === 'append' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {zh ? '追加' : 'Append'}
                </button>
                <button
                  type="button"
                  onClick={() => setCommitMode('replace')}
                  className={`rounded-md px-2 py-0.5 ${
                    commitMode === 'replace' ? 'bg-blue-600 text-white' : 'text-slate-400'
                  }`}
                >
                  {zh ? '替换' : 'Replace'}
                </button>
              </div>
            </div>

            {error && (
              <div className="mb-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div className="flex-1 space-y-2 overflow-y-auto rounded-xl border border-white/10 bg-[#0d1017] p-3">
              {computedDrafts.length === 0 ? (
                <div className="flex h-full min-h-[200px] items-center justify-center text-center text-xs text-slate-500">
                  {zh
                    ? '在左侧上传 .txt/.md 文件或粘贴小说文本后，\n这里会实时预览切分结果并支持合并、改名。'
                    : 'Upload or paste text on the left to preview split chapters here.'}
                </div>
              ) : (
                computedDrafts.map((draft, idx) => (
                  <div
                    key={`${idx}-${draft.charCount}`}
                    className="rounded-lg border border-white/10 bg-[#141821] p-2.5"
                  >
                    <div className="mb-1.5 flex items-center gap-2">
                      <span className="mono shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300">
                        #{String(idx + 1).padStart(2, '0')}
                      </span>
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) => updateDraftTitle(idx, e.target.value)}
                        className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-medium text-slate-100 outline-none focus:border-blue-500/50 focus:bg-[#0d1017]"
                      />
                      <span className="mono shrink-0 text-[10px] text-slate-400">
                        {draft.charCount} 字
                      </span>
                      {idx > 0 && (
                        <button
                          type="button"
                          title={zh ? '合并到上一章' : 'Merge with previous'}
                          onClick={() => mergeWithPrev(idx)}
                          className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100"
                        >
                          <Merge className="h-3 w-3" />
                        </button>
                      )}
                      {computedDrafts.length > 1 && (
                        <button
                          type="button"
                          title={zh ? '移除此章' : 'Remove chapter'}
                          onClick={() => removeDraft(idx)}
                          className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                      {draft.text}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <footer
          className="flex items-center justify-between gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] text-slate-500">
            {zh
              ? '原始纯文本会以只读快照归档，导入后可随时在故事工坊对照原文扩写'
              : 'Raw source text is archived read-only; compare side-by-side anytime during expansion.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetAndClose}
              className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#242a38]"
            >
              {zh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={computedDrafts.length === 0 || committing}
              onClick={() => void handleConfirmImport()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {committing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {committing
                ? zh
                  ? '导入中...'
                  : 'Importing...'
                : zh
                  ? `确认导入 ${computedDrafts.length} 个${unitLabel}`
                  : `Import ${computedDrafts.length} Unit(s)`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
