import { useState } from 'react';
import { Clapperboard, Film, Layers, Play, Sparkles, SlidersHorizontal } from 'lucide-react';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';

type ShootEngineId = 'minimax_h3_draft' | 'minimax_h3_master' | 'tela_video' | 'gemini_keyframe' | 'godot_previz';

const ENGINE_OPTIONS: Array<{ value: ShootEngineId; label: string; badge: string }> = [
  { value: 'minimax_h3_draft', label: 'MiniMax-H3 · 草稿档 (Draft)', badge: 'H3 Draft' },
  { value: 'minimax_h3_master', label: 'MiniMax-H3 · 高阶母版 (Master)', badge: 'H3 Master' },
  { value: 'tela_video', label: 'Tela · 视频生成 (RTX 5090)', badge: 'Tela' },
  { value: 'gemini_keyframe', label: 'Gemini · 首尾帧锚定 (Keyframe)', badge: 'Gemini' },
  { value: 'godot_previz', label: 'Godot · 3D 机位预演 (Previz)', badge: 'Godot' },
];

export function ShootView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const selectedChapterId = useAppStore((s) => s.selectedChapterId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const [engine, setEngine] = useState<ShootEngineId>('minimax_h3_draft');
  const [prompt, setPrompt] = useState('');
  const [durationSec, setDurationSec] = useState('5');
  const [motionStrength, setMotionStrength] = useState('0.6');

  const selectedEngine = ENGINE_OPTIONS.find((e) => e.value === engine) ?? ENGINE_OPTIONS[0];
  const activeChapter = chapters.find((c) => c.id === selectedChapterId);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[240px_1fr_320px]">
      {/* Left: Shot Queue by Chapter */}
      <aside
        className="flex flex-col border-r p-3 space-y-2 overflow-hidden"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {isZh ? '待拍章节与镜头' : 'SHOT QUEUE'}
          </span>
          <span className="mono text-[10px] text-slate-500">{chapters.length} CH</span>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto">
          {chapters.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 p-3 text-center text-[11px] text-slate-500">
              {isZh ? '暂无待拍章节，请先在「分镜」中规划' : 'No chapters yet'}
            </div>
          ) : (
            chapters.map((ch) => {
              const active = ch.id === selectedChapterId;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSelectedChapterId(ch.id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                    active
                      ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                      : 'border-transparent text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <span className="truncate">
                    <span className="mono mr-1.5 text-[10px] opacity-70">{ch.code}</span>
                    {ch.title}
                  </span>
                  <span className="mono text-[10px] text-slate-500">0</span>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          onClick={() => setActiveRoute('shot-studio')}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] py-2 text-[11px] font-medium text-slate-200 transition hover:bg-[#242a38]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
          <span>{isZh ? '打开镜头精修对比台' : 'Open Shot Studio'}</span>
        </button>
      </aside>

      {/* Center: Monitor & Generated Takes Gallery */}
      <section className="flex min-w-0 flex-col gap-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-blue-400" />
            <h1 className="text-base font-semibold text-slate-100">
              {isZh ? '拍摄与视频生成' : 'Shoot & Generate'}
            </h1>
            {activeChapter && (
              <span className="mono rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
                {activeChapter.code} · {activeChapter.title}
              </span>
            )}
          </div>
          <span className="mono rounded-full border border-blue-500/35 bg-blue-500/12 px-2.5 py-0.5 text-[10px] font-medium text-blue-300">
            {selectedEngine.badge}
          </span>
        </div>

        {/* Generation Viewport */}
        <div
          className="flex min-h-[260px] flex-1 flex-col items-center justify-center rounded-2xl border p-6 text-center"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300">
            <Play className="h-5 w-5 translate-x-0.5" />
          </div>
          <div className="mt-3 text-xs font-medium text-slate-200">
            {isZh
              ? `当前引擎：${selectedEngine.label}`
              : `Active Engine: ${selectedEngine.label}`}
          </div>
          <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-500">
            {isZh
              ? '使用 MiniMax-H3 或 Tela（AutoDL RTX 5090 节点）执行视频拍摄；生成结果自动落盘至 02_takes/ 并支持 Recipe Hash 去重与进入「镜头精修」帧级对比。'
              : 'Shoot shots using MiniMax-H3 or Tela (RTX 5090). Generated takes save to 02_takes/ with Recipe Hash dedup.'}
          </p>
        </div>

        {/* Takes Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400">
              {isZh ? '已拍镜头素材 (Takes)' : 'GENERATED TAKES'}
            </span>
            <span className="mono text-[10px] text-slate-500">02_takes/</span>
          </div>
          <div
            className="flex items-center justify-center gap-2 rounded-xl border border-dashed py-6 text-xs text-slate-500"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Film className="h-4 w-4 opacity-70" />
            <span>{isZh ? '尚未生成任何视频片段，在右侧配置参数并点击「开始拍摄」' : 'No takes yet'}</span>
          </div>
        </div>
      </section>

      {/* Right: Camera / Engine Controls */}
      <aside
        className="flex flex-col gap-4 overflow-y-auto border-l p-4"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="text-[11px] font-semibold tracking-wider text-slate-400">
          {isZh ? '机位与生成引擎' : 'ENGINE & CONTROLS'}
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
            {isZh ? '生成引擎' : 'Generation Engine'}
          </label>
          <SelectMenu
            className="w-full"
            value={engine}
            onChange={(v) => setEngine(v as ShootEngineId)}
            ariaLabel={isZh ? '生成引擎' : 'Generation Engine'}
            minMenuWidth={240}
            options={ENGINE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 hover:border-white/20"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
            {isZh ? '镜头描述（Prompt）' : 'Shot Prompt'}
          </label>
          <textarea
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              isZh
                ? '描述景别、运镜、光影与主体动作...'
                : 'Describe framing, camera move, lighting, and action...'
            }
            className="w-full resize-none rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              {isZh ? '时长 (秒)' : 'Duration (s)'}
            </label>
            <SelectMenu
              className="w-full"
              value={durationSec}
              onChange={setDurationSec}
              ariaLabel="Duration"
              minMenuWidth={110}
              options={[
                { value: '3', label: '3 秒' },
                { value: '5', label: '5 秒' },
                { value: '8', label: '8 秒' },
                { value: '10', label: '10 秒' },
              ]}
              triggerClassName="mono rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              {isZh ? '运动强度' : 'Motion'}
            </label>
            <SelectMenu
              className="w-full"
              value={motionStrength}
              onChange={setMotionStrength}
              ariaLabel="Motion strength"
              minMenuWidth={110}
              options={[
                { value: '0.3', label: '0.3 · 微动' },
                { value: '0.6', label: '0.6 · 标准' },
                { value: '0.9', label: '0.9 · 剧烈' },
              ]}
              triggerClassName="mono rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100"
            />
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-[#11141b] p-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 font-medium text-slate-200">
            <Layers className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isZh ? '参考锚点与色卡' : 'Reference Anchors'}</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
            {isZh
              ? '可从全局「素材库」逻辑引用角色三视图、首尾帧与名导色卡（零物理拷贝）。'
              : 'Link character sheets, keyframes, and palettes from the global Library.'}
          </p>
        </div>

        <div className="mt-auto space-y-2 pt-2">
          <div className="mono text-center text-[10px] text-slate-500">
            {activeProject?.projectId ?? 'No project'} · Recipe Hash Dedup
          </div>
          <button
            type="button"
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '开始拍摄（提交生成）' : 'Shoot / Generate'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
