import { useRef, useState } from 'react';
import { FileJson, FileUp, Sparkles, X } from 'lucide-react';
import { StoryboardImportPayloadSchema, type StoryboardImportPayload } from '@airdirector/shared';

interface ImportStoryboardModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

const SAMPLE_PAYLOAD: StoryboardImportPayload = {
  chapters: [
    {
      code: 'SC01',
      title: '雨夜初遇',
      shots: [
        {
          shotNo: 1,
          title: '雨夜街角全景',
          framing: 'WS',
          cameraMove: '缓慢推进',
          durationSec: 5,
          characterNames: ['林夏'],
          locationName: '京都雨夜街角',
          prompt: '电影感广角镜头，雨夜霓虹倒映湿润石板路，林夏撑透明伞缓慢走入画面，冷暖对比光影，浅景深',
          motionStrength: 0.5,
        },
        {
          shotNo: 2,
          title: '霓虹下的回眸',
          framing: 'CU',
          cameraMove: '微移跟拍',
          durationSec: 4,
          dialogue: '你终于来了。',
          characterNames: ['林夏'],
          locationName: '京都雨夜街角',
          prompt: '特写镜头，林夏在暖黄路灯与蓝色雨雾中缓缓回头看向镜头，眼神克制，发丝微湿，电影胶片颗粒',
          motionStrength: 0.6,
        },
      ],
    },
  ],
};

export function ImportStoryboardModal({
  open,
  onClose,
  onImported,
}: ImportStoryboardModalProps): React.JSX.Element | null {
  const [rawJson, setRawJson] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const parsePreview = (): { chapters: number; shots: number } | null => {
    const text = rawJson.trim();
    if (!text) return null;
    try {
      const parsed = StoryboardImportPayloadSchema.safeParse(JSON.parse(text));
      if (!parsed.success) return null;
      const shots = parsed.data.chapters.reduce((acc, ch) => acc + ch.shots.length, 0);
      return { chapters: parsed.data.chapters.length, shots };
    } catch {
      return null;
    }
  };

  const preview = parsePreview();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    void file.text().then((content) => setRawJson(content));
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    const trimmed = rawJson.trim();
    if (!trimmed) {
      setError('请粘贴 Gemini 生成的分镜 JSON，或选择本地 .json 文件。');
      return;
    }

    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      setError('JSON 格式无效，请检查括号与逗号是否完整。');
      return;
    }

    const parsed = StoryboardImportPayloadSchema.safeParse(json);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      setError(`字段校验失败：${first?.path.join('.') || 'root'} ${first?.message ?? ''}`);
      return;
    }

    setSubmitting(true);
    try {
      await window.airDirector.importStoryboard(parsed.data);
      setRawJson('');
      onImported();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-2xl rounded-2xl border p-6 shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2">
            <FileJson className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-100">导入剧本与分镜（Gemini JSON）</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-400">
              粘贴 Gemini 导出的分镜 JSON 或读取本地文件，自动生成章节与开拍单（幂等更新）。
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setRawJson(JSON.stringify(SAMPLE_PAYLOAD, null, 2));
                }}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
              >
                <Sparkles className="h-3 w-3 text-amber-400" />
                <span>载入示例</span>
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
              >
                <FileUp className="h-3 w-3 text-blue-400" />
                <span>选择文件</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          </div>

          <textarea
            rows={12}
            value={rawJson}
            onChange={(e) => setRawJson(e.target.value)}
            placeholder={'{\n  "chapters": [\n    { "code": "ch01", "title": "Opening", "shots": [ ... ] }\n  ]\n}'}
            className="mono w-full resize-none rounded-xl border border-white/10 bg-[#11141b] p-3 text-[11px] leading-relaxed text-slate-100 placeholder:text-slate-600 outline-none focus:border-blue-500"
          />

          {preview && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300">
              <span>校验通过：准备导入 {preview.chapters} 个章节 / {preview.shots} 条分镜开拍单</span>
              <span className="mono text-[10px]">project.db</span>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-[#1d222e] px-3.5 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting ? '导入中...' : '确认导入到分镜'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
