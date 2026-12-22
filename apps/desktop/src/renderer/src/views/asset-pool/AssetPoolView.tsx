const CATEGORIES = [
  'Characters',
  'Locations',
  'LUTs & Grading',
  'Sound & BGM',
  'Godot Rigs',
  'B-Roll Archive',
];

export function AssetPoolView(): React.JSX.Element {
  return (
    <div className="flex h-full">
      <aside className="w-56 shrink-0 border-r border-white/8 bg-[#151820] p-3 space-y-2">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400">
          POWER BINS
        </div>
        {CATEGORIES.map((cat) => (
          <div
            key={cat}
            className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/5"
          >
            <span>{cat}</span>
            <span className="mono text-[10px] text-slate-500">0</span>
          </div>
        ))}
      </aside>
      <section className="flex-1 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              全局公共素材库（SHA-256 内容寻址）
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              跨项目复用仅向目标项目 links 表写入逻辑引用，不静默复制物理大文件。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              Verify Checksums
            </button>
            <button
              type="button"
              className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              Relink Offline
            </button>
            <button
              type="button"
              className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-500"
            >
              + Import Asset
            </button>
          </div>
        </div>
        <div className="rounded-lg border border-dashed border-white/10 p-8 text-center text-xs text-slate-500">
          library.db 已定义完成 — 待接入导入、标签筛选与跨盘重绑向导（M3）。
        </div>
      </section>
    </div>
  );
}
