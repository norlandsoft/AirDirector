import { Archive, Film, FolderUp, Sparkles } from 'lucide-react';
import { EXPORT_PROFILES, type ExportProfileId } from '@airdirector/shared';
import { useAppStore } from '../../stores/useAppStore';

const ARCHIVE_SWITCHES = [
  '清理未采用草稿文件（保留 SQLite 配方记录）',
  '清理 720p Proxy 代理与分段缓存',
  '执行 SQLite WAL Checkpoint (TRUNCATE)',
  '固化 archive/refs_snapshot/ 引用快照',
];

export function DeliverView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const isZh = language === 'zh';

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[1fr_360px]">
      {/* Left: Export Presets & DaVinci Resolve Handoff */}
      <section className="flex flex-col gap-5 overflow-y-auto border-r p-6" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-slate-100">
              {isZh ? '导出与交付' : 'Export & Deliver'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              {isZh
                ? `项目：${activeProject?.title ?? '-'} · 选择母版规格执行章节级增量渲染与无损拼接`
                : `Project: ${activeProject?.title ?? '-'} · Select a master profile for incremental export`}
            </p>
          </div>
          <span className="mono rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 text-[10px] text-emerald-300">
            FFmpeg concat -c copy
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(Object.keys(EXPORT_PROFILES) as ExportProfileId[]).map((id) => {
            const p = EXPORT_PROFILES[id];
            const isDefault = activeProject?.defaultExportProfile === id;
            return (
              <div
                key={id}
                className={`rounded-xl border p-4 transition ${
                  isDefault
                    ? 'border-blue-500/50 bg-blue-500/10'
                    : 'border-white/10 bg-[#151820] hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Film className="h-4 w-4 text-blue-400" />
                    <span className="text-xs font-semibold text-slate-100">{p.label}</span>
                  </div>
                  {isDefault && (
                    <span className="rounded-full bg-blue-600/25 px-2 py-0.5 text-[10px] font-medium text-blue-300">
                      {isZh ? '默认' : 'Default'}
                    </span>
                  )}
                </div>
                <div className="mono mt-2 text-[11px] text-slate-300">
                  {p.width}×{p.height} · {p.fps}fps · {p.videoBitrateMbps} Mbps
                </div>
                <div className="mt-1 text-[10px] text-slate-500">{p.note}</div>
              </div>
            );
          })}

          {/* DaVinci Resolve Handoff Card */}
          <div className="rounded-xl border border-dashed border-white/15 bg-[#151820] p-4 transition hover:border-blue-500/40">
            <div className="flex items-center gap-2">
              <FolderUp className="h-4 w-4 text-amber-400" />
              <span className="text-xs font-semibold text-slate-100">
                {isZh ? 'DaVinci Resolve 工程交接' : 'DaVinci Resolve Handoff'}
              </span>
            </div>
            <div className="mono mt-2 text-[11px] text-slate-300">
              FCPXML / EDL · V1 / A1 / S1
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              {isZh
                ? '仅引用原始母版相对路径，便于达芬奇终极调色与混音。'
                : 'Uses POSIX relative paths for color grading & finishing in Resolve.'}
            </div>
          </div>
        </div>

        <div className="mt-auto flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '开始增量导出成片' : 'Start Incremental Export'}</span>
          </button>
        </div>
      </section>

      {/* Right: Smart Archive & Asset Promotion */}
      <aside
        className="flex flex-col gap-4 overflow-y-auto p-5"
        style={{ background: 'var(--bg-surface)' }}
      >
        <div className="flex items-center gap-2">
          <Archive className="h-4 w-4 text-blue-400" />
          <h2 className="text-sm font-semibold text-slate-100">
            {isZh ? '智能归档与瘦身' : 'Smart Archive'}
          </h2>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400">
          {isZh
            ? '项目杀青后可安全清理废片与临时代理，仅保留母版、配方账本与引用快照，便于跨盘迁移。'
            : 'Safely prune unapproved takes and proxies while keeping masters, recipes, and snapshots.'}
        </p>

        <div className="space-y-2">
          {ARCHIVE_SWITCHES.map((label) => (
            <label
              key={label}
              className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-[#11141b] px-3 py-2.5 text-[11px] text-slate-300"
            >
              <input type="checkbox" defaultChecked className="accent-blue-500" />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div className="mt-auto space-y-2">
          <button
            type="button"
            className="w-full rounded-lg border border-white/10 bg-[#1d222e] py-2 text-xs text-slate-200 hover:bg-[#242a38]"
          >
            {isZh ? '精选空镜回流至全局素材库' : 'Promote Selected to Library'}
          </button>
          <button
            type="button"
            className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/15 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
          >
            {isZh ? '预览清理清单并执行归档' : 'Preview & Execute Archive'}
          </button>
        </div>
      </aside>
    </div>
  );
}
