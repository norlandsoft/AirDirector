import { useState } from 'react';
import {
  CheckCircle2,
  FileText,
  ImagePlus,
  Library,
  Lock,
  MapPin,
  Package,
  ShieldAlert,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

type BriefSectionId = 'outline' | 'script' | 'assets';

const BRIEF_SECTIONS: Array<{
  id: BriefSectionId;
  label: string;
  en: string;
  desc: string;
  icon: typeof FileText;
}> = [
  {
    id: 'outline',
    label: '故事与大纲',
    en: 'Story & Outline',
    desc: '梗概、情绪基调与分场结构',
    icon: FileText,
  },
  {
    id: 'script',
    label: '正式剧本',
    en: 'Screenplay',
    desc: '确认稿只读锁（V001 → V002）',
    icon: Lock,
  },
  {
    id: 'assets',
    label: '本剧设定集',
    en: 'Cast & Sets',
    desc: '定妆照、场景基准图与关键道具',
    icon: UserRound,
  },
];

export function ScriptView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const [section, setSection] = useState<BriefSectionId>('assets');

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[240px_1fr_300px]">
      {/* Left: Script & Bible Navigation */}
      <aside
        className="flex flex-col border-r p-3 space-y-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {isZh ? '剧本与本剧设定' : 'SCRIPT & BIBLE'}
          </span>
          <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
            01_brief
          </span>
        </div>

        <div className="space-y-1">
          {BRIEF_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = section === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setSection(sec.id)}
                className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                    : 'border-transparent text-slate-300 hover:bg-white/5'
                }`}
              >
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
                <div className="min-w-0">
                  <div className="text-xs font-medium">{isZh ? sec.label : sec.en}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">{sec.desc}</div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-auto rounded-lg border border-white/10 bg-[#11141b] p-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 font-medium text-slate-200">
            <Lock className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isZh ? '确认稿只读保护' : 'Approved Draft Lock'}</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
            {isZh
              ? '剧本确认后锁定为只读；定妆照与场景图确认后强绑定至分镜与拍摄。'
              : 'Locked scripts stay read-only; approved cast & set refs bind to shots.'}
          </p>
        </div>
      </aside>

      {/* Center: Active Section Content */}
      <section className="flex min-w-0 flex-col gap-5 overflow-y-auto p-6">
        {section === 'assets' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-base font-semibold text-slate-100">
                  {isZh ? '本剧设定集（定妆照与场景图）' : 'Project Cast & Sets'}
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {isZh
                    ? '先锁定角色定妆照（大头/三视图）与无人场景基准图，再进入「分镜」与「拍摄」复用，彻底避免换脸与穿帮。'
                    : 'Lock character portraits/turnarounds and empty scene plates before storyboarding & shooting.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveRoute('asset-pool')}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
                >
                  <Library className="h-3.5 w-3.5 text-blue-400" />
                  <span>{isZh ? '从全局素材库引用' : 'Link from Library'}</span>
                </button>
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? 'Gemini 生成定妆照' : 'Generate Portrait'}</span>
                </button>
              </div>
            </div>

            {/* Cast / Character Sheets */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <UserRound className="h-3.5 w-3.5 text-blue-400" />
                <span className="text-xs font-semibold text-slate-200">
                  {isZh ? '角色定妆照（Characters）' : 'Characters'}
                </span>
                <span className="mono text-[10px] text-slate-500">大头特写 · 正侧面 · 三视图</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div
                  className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center transition hover:border-blue-500/40"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400">
                    <ImagePlus className="h-4 w-4" />
                  </div>
                  <div className="text-xs font-medium text-slate-200">
                    {isZh ? '添加主角定妆照' : 'Add Lead Character'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {isZh ? '建议纯白背景单张三视图 + 面部特写' : 'White-bg turnaround + portrait'}
                  </div>
                </div>
              </div>
            </div>

            {/* Scene / Location Plates */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <MapPin className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-xs font-semibold text-slate-200">
                  {isZh ? '场景基准图（Locations）' : 'Locations'}
                </span>
                <span className="mono text-[10px] text-slate-500">无人环境 · 单机位光影锚点</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div
                  className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center transition hover:border-emerald-500/40"
                  style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400">
                    <ImagePlus className="h-4 w-4" />
                  </div>
                  <div className="text-xs font-medium text-slate-200">
                    {isZh ? '添加场景基准图' : 'Add Location Plate'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {isZh ? '用于锁死空间结构、色温与材质' : 'Locks space, lighting & texture'}
                  </div>
                </div>
              </div>
            </div>

            {/* Hero Props */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Package className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-xs font-semibold text-slate-200">
                  {isZh ? '关键道具（Props）' : 'Props'}
                </span>
              </div>
              <div
                className="flex items-center justify-center gap-2 rounded-xl border border-dashed py-5 text-xs text-slate-500"
                style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
              >
                <Package className="h-4 w-4 opacity-70" />
                <span>{isZh ? '暂无关键道具，可在剧本解析时自动提取或手动添加' : 'No props added yet'}</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-base font-semibold text-slate-100">
                  {section === 'outline'
                    ? isZh
                      ? `${activeProject?.title ?? ''} · 故事与大纲`
                      : 'Story & Outline'
                    : isZh
                      ? `${activeProject?.title ?? ''} · 正式剧本`
                      : 'Screenplay'}
                </h1>
                <p className="mt-0.5 text-xs text-slate-400">
                  {isZh
                    ? '梳理叙事结构并自动提取出场角色、场景与道具清单，一键同步至「本剧设定集」。'
                    : 'Draft your script and extract cast, sets, and props automatically.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
                >
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                  <span>{isZh ? '剧本体检（只检不改）' : 'Script Check'}</span>
                </button>
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{isZh ? '确认并锁定 V001' : 'Lock V001'}</span>
                </button>
              </div>
            </div>

            <div
              className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed p-8 text-center"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
            >
              <FileText className="h-6 w-6 text-slate-500" />
              <div className="mt-2.5 text-xs font-medium text-slate-300">
                {section === 'outline'
                  ? isZh
                    ? '在此编写故事梗概、世界观与分场大纲'
                    : 'Story outline & beats editor'
                  : isZh
                    ? '在此编写或导入正式剧本（支持提取角色与场景）'
                    : 'Screenplay editor & asset extraction'}
              </div>
              <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-500">
                {isZh
                  ? '定稿后流转至「分镜」拆解镜头槽位，并挂载「本剧设定集」中的定妆照与场景图。'
                  : 'Once locked, break into shots in Storyboard and attach approved Cast & Sets.'}
              </p>
            </div>
          </>
        )}
      </section>

      {/* Right: Diagnostics & Timing Inspector */}
      <aside
        className="flex flex-col gap-3 overflow-y-auto border-l p-4"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="text-[11px] font-semibold tracking-wider text-slate-400">
          {isZh ? '体检与时长预估' : 'DIAGNOSTICS & TIMING'}
        </div>
        <div className="rounded-lg border border-white/10 bg-[#11141b] p-3 text-xs text-slate-400 space-y-2">
          <div className="flex items-center gap-1.5 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span className="font-medium">{isZh ? '暂无逻辑冲突' : 'No conflicts detected'}</span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            {isZh
              ? '点击「剧本体检」仅输出诊断报告，绝不擅自修改原稿内容。'
              : 'Script diagnostics report issues only without overwriting your draft.'}
          </p>
        </div>
        <div className="rounded-lg border border-white/10 bg-[#11141b] p-3 text-[11px] text-slate-400">
          <div className="font-medium text-slate-200">{isZh ? '台词时长预估' : 'Dialogue Duration'}</div>
          <div className="mono mt-1.5 text-lg font-semibold text-slate-100">00:00</div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {isZh ? '按自然语速测算，用于反向锁定镜头槽位时长' : 'Estimated at natural speaking pace'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setActiveRoute('workbench')}
          className="mt-auto w-full rounded-lg border border-blue-500/40 bg-blue-500/15 py-2 text-xs font-medium text-blue-300 transition hover:bg-blue-500/25"
        >
          {isZh ? '下一步：进入分镜' : 'Next: Storyboard'}
        </button>
      </aside>
    </div>
  );
}
