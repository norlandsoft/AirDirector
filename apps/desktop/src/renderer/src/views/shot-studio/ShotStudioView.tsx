import { ArrowLeft } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

export function ShotStudioView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="flex h-10 shrink-0 items-center justify-between border-b px-4"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={() => setActiveRoute('workbench')}
          className="flex items-center gap-1.5 text-xs font-medium text-slate-300 transition hover:text-blue-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{isZh ? '返回分镜' : 'Back to Storyboard'}</span>
        </button>
        <span className="text-[11px] font-medium text-slate-400">
          {isZh ? '镜头精修与预演对比台' : 'Shot Studio & Previz Comparison'}
        </span>
        <div className="w-20" />
      </div>
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[1fr_300px]">
      <div className="flex flex-col border-r border-white/8 p-4 gap-4">
        <div className="flex-1 rounded-lg border border-white/8 bg-[#12151c] grid grid-cols-2 overflow-hidden">
          <div className="flex flex-col items-center justify-center border-r border-white/10 p-6 text-center">
            <span className="mono rounded bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
              LEFT: GODOT MCP 3D PREVIZ
            </span>
            <p className="mt-2 text-xs text-slate-500">35mm · Tilt -4.2° · Wireframe / Grid</p>
          </div>
          <div className="flex flex-col items-center justify-center p-6 text-center">
            <span className="mono rounded bg-blue-500/15 px-2 py-0.5 text-[10px] text-blue-300">
              RIGHT: MINIMAX-H3 RESULT
            </span>
            <p className="mt-2 text-xs text-slate-500">720p Hardware Proxy Sync Viewport</p>
          </div>
        </div>
        <div className="h-24 rounded-lg border border-white/8 bg-[#151820] p-3">
          <div className="mono text-[10px] text-slate-400">
            M2.2 · MICRO-TIMELINE &amp; DUAL-TRACK REVIEW · 00:00:00:00
          </div>
        </div>
      </div>

      <aside className="flex flex-col gap-3 bg-[#151820] p-4">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400">
          INSPECTOR &amp; VERSION TREE
        </div>
        <div className="rounded-md border border-white/8 bg-[#11141b] p-3 text-xs text-slate-400">
          将在此展示 Prompt / H3-Context-IR、Seed、Motion Strength、相对路径与 v01/v02 版本切换。
        </div>
        <div className="mt-auto flex gap-2">
          <button
            type="button"
            className="flex-1 rounded-md border border-white/10 bg-[#1d222e] py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
          >
            Regenerate 2K
          </button>
          <button
            type="button"
            className="flex-1 rounded-md bg-emerald-600 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
          >
            Approve Shot
          </button>
        </div>
      </aside>
      </div>
    </div>
  );
}
