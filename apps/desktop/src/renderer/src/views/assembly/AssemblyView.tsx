import { AlertCircle, ArrowRight, HardDriveDownload, Play } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

export function AssemblyView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Impact-Aware Patching Bar (PRD v2.3 §4.4) */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 text-slate-300">
          <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
          <span>
            {isZh
              ? '按影响补齐：0 项资产待重看 · 0 个片段待补 · 所有章节缓存均已就绪'
              : 'Impact-aware patching: 0 assets pending · 0 clips pending · All caches ready'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
          >
            <HardDriveDownload className="h-3.5 w-3.5 text-slate-400" />
            <span>{isZh ? '构建缺失 720p 代理' : 'Build Missing Proxies'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveRoute('deliver')}
            className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
          >
            <span>{isZh ? '前往交付' : 'Go to Deliver'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Preview Monitor + Stereo VU Meter */}
      <div className="flex flex-1 min-h-0 gap-4 p-4">
        <div
          className="flex flex-1 flex-col items-center justify-center rounded-xl border text-slate-500"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300">
            <Play className="h-5 w-5 translate-x-0.5" />
          </div>
          <div className="mono mt-3 text-[11px] text-slate-400">
            720p VideoToolbox Hardware Proxy Monitor · 00:00:00:00
          </div>
        </div>

        <aside
          className="hidden w-16 shrink-0 flex-col items-center justify-between rounded-xl border py-3 md:flex"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="mono text-[9px] text-slate-500">VU</span>
          <div className="flex h-4/5 items-end gap-1.5">
            <div className="h-full w-2 rounded-full bg-white/5 overflow-hidden flex items-end">
              <div className="h-2/5 w-full rounded-full bg-emerald-400/80" />
            </div>
            <div className="h-full w-2 rounded-full bg-white/5 overflow-hidden flex items-end">
              <div className="h-1/2 w-full rounded-full bg-emerald-400/80" />
            </div>
          </div>
          <span className="mono text-[9px] text-slate-500">L / R</span>
        </aside>
      </div>

      {/* Chapter Cache Bar & 3-Track Timeline */}
      <div
        className="shrink-0 border-t px-4 py-3.5"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {isZh ? '章节分段缓存与三轨时间线' : 'CHAPTER CACHE & 3-TRACK TIMELINE'}
          </span>
          <span className="mono rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
            V1 / A1 / S1
          </span>
        </div>
        <div className="space-y-1.5 text-[10px] text-slate-400 mono">
          <div className="rounded-md bg-white/5 px-2.5 py-2">V1: 02_takes（已锁定镜头）</div>
          <div className="rounded-md bg-white/5 px-2.5 py-2">A1: Master Voiceover &amp; BGM</div>
          <div className="rounded-md bg-white/5 px-2.5 py-2">S1: ASR Subtitles</div>
        </div>
      </div>
    </div>
  );
}
