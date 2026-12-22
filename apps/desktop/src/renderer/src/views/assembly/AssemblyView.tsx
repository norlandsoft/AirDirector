import { EXPORT_PROFILES, type ExportProfileId } from '@airdirector/shared';

const ARCHIVE_SWITCHES = [
  'Prune Unapproved Takes（保留 SQLite 配方）',
  'Clean 720p Proxy & Cache',
  'SQLite WAL Checkpoint (TRUNCATE)',
  'Pack archive/refs_snapshot/',
];

export function AssemblyView(): React.JSX.Element {
  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-[1fr_320px]">
      <div className="flex flex-col border-r border-white/8 p-4 gap-4">
        <div className="flex-1 rounded-lg border border-white/8 bg-[#12151c] flex items-center justify-center text-xs text-slate-500">
          M4.1 · 720p VideoToolbox Proxy Monitor &amp; Stereo VU Meter
        </div>
        <div className="h-36 rounded-lg border border-white/8 bg-[#151820] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400">
              M4.2 · CHAPTER CACHE BAR &amp; 3-TRACK TIMELINE (V1 / A1 / S1)
            </span>
            <span className="mono rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
              FFmpeg concat -c copy
            </span>
          </div>
          <div className="mt-3 space-y-1.5 text-[10px] text-slate-400 mono">
            <div className="rounded bg-white/5 px-2 py-1.5">V1: 02_takes</div>
            <div className="rounded bg-white/5 px-2 py-1.5">A1: Master Voiceover &amp; BGM</div>
            <div className="rounded bg-white/5 px-2 py-1.5">S1: ASR Subtitles</div>
          </div>
        </div>
      </div>

      <aside className="flex flex-col gap-3 bg-[#151820] p-4 overflow-y-auto">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400">
          EXPORT PRESETS
        </div>
        <div className="space-y-2">
          {(Object.keys(EXPORT_PROFILES) as ExportProfileId[]).map((id) => {
            const p = EXPORT_PROFILES[id];
            return (
              <div
                key={id}
                className="rounded-md border border-white/8 bg-[#11141b] p-2.5 text-xs"
              >
                <div className="font-medium text-slate-100">{p.label}</div>
                <div className="mono mt-0.5 text-[10px] text-slate-400">
                  {p.width}x{p.height} · {p.fps}fps · {p.videoBitrateMbps} Mbps
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-2 text-[11px] font-semibold tracking-wider text-slate-400">
          SMART ARCHIVE SAFETY
        </div>
        <div className="space-y-1.5">
          {ARCHIVE_SWITCHES.map((label) => (
            <label
              key={label}
              className="flex items-center gap-2 rounded-md border border-white/8 bg-[#11141b] px-2.5 py-2 text-[11px] text-slate-300"
            >
              <input type="checkbox" defaultChecked className="accent-blue-500" />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <button
          type="button"
          className="mt-auto rounded-md bg-blue-600 py-2 text-xs font-medium text-white hover:bg-blue-500"
        >
          Export &amp; Smart Archive
        </button>
      </aside>
    </div>
  );
}
