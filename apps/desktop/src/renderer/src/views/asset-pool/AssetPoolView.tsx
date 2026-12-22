import { ArrowLeft, FolderSearch, Link2, ShieldCheck, Upload } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

const CATEGORIES = [
  { id: 'characters', label: '角色设定', en: 'Characters' },
  { id: 'locations', label: '场景与地点', en: 'Locations' },
  { id: 'luts', label: '调色查找表', en: 'LUTs & Grading' },
  { id: 'audio', label: '音效与配乐', en: 'Sound & BGM' },
  { id: 'godot_rigs', label: 'Godot 机位', en: 'Godot Rigs' },
  { id: 'broll_archive', label: '精选空镜库', en: 'B-Roll Archive' },
  { id: 'palettes', label: '名导色卡库', en: 'Style Palettes' },
  { id: 'skills', label: '技能与知识库', en: 'Skills & Knowledge' },
];

export function AssetPoolView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  return (
    <div className="flex h-full min-h-0">
      <aside
        className="flex w-56 shrink-0 flex-col border-r p-3 space-y-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={() => setActiveRoute('workbench')}
          className="mb-1 flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-[#242a38]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>
            {activeProject
              ? isZh
                ? '返回当前项目'
                : 'Back to Project'
              : isZh
                ? '返回项目首页'
                : 'Back to Home'}
          </span>
        </button>

        <div className="px-1 pt-1 text-[11px] font-semibold tracking-wider text-slate-400">
          {isZh ? '全局公共分类（8 类）' : 'GLOBAL CATEGORIES (8)'}
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-slate-300 transition hover:bg-white/5"
            >
              <span>{isZh ? cat.label : cat.en}</span>
              <span className="mono text-[10px] text-slate-500">0</span>
            </button>
          ))}
        </div>

        {activeProject && (
          <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-2.5 text-[10px] leading-relaxed text-blue-300">
            <div className="flex items-center gap-1 font-medium">
              <Link2 className="h-3 w-3" />
              <span>{isZh ? '已连接项目' : 'Linked Project'}</span>
            </div>
            <div className="mt-0.5 truncate opacity-90">{activeProject.title}</div>
          </div>
        )}
      </aside>

      <section className="flex-1 overflow-y-auto p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-slate-100">
              {isZh ? '全局公共素材库' : 'Global Asset Library'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              {isZh
                ? '跨项目独立管理（SHA-256 去重）；挂载至项目时仅写入逻辑引用，不复制大文件。'
                : 'Independent across projects (SHA-256 content-addressed). Linking writes logical references only.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isZh ? '哈希校验' : 'Verify Checksums'}</span>
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
            >
              <FolderSearch className="h-3.5 w-3.5 text-amber-400" />
              <span>{isZh ? '离线重绑' : 'Relink Offline'}</span>
            </button>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{isZh ? '导入资产 / 外挂目录' : '+ Import / Mount'}</span>
            </button>
          </div>
        </div>

        <div
          className="rounded-xl border border-dashed p-10 text-center text-xs text-slate-500"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
        >
          {isZh
            ? '全局公共素材库（含名导色卡、SKILL.md 技能包与零复制外挂知识库）已独立于项目运行，待接入 library.db 导入与重绑向导。'
            : 'Global Asset Library runs independently of any single project. library.db import & relink wizard coming next.'}
        </div>
      </section>
    </div>
  );
}
