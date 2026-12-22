import { CheckCircle2, FileText, Lock, ShieldAlert, Sparkles, Users } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

const BRIEF_SECTIONS = [
  { id: 'direction', label: '故事方向', desc: '一句话梗概、受众与情绪基调' },
  { id: 'characters', label: '角色圣经', desc: '纯白底三视图身份卡与状态变体' },
  { id: 'world', label: '世界观设定', desc: '时代环境、光影色调与视觉约束' },
  { id: 'outline', label: '分场大纲', desc: '章节结构、冲突节点与节奏' },
  { id: 'script', label: '正式剧本', desc: '确认稿只读保护（V001 → V002）' },
];

export function ScriptView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const isZh = language === 'zh';

  return (
    <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[240px_1fr_300px]">
      {/* Left: Brief Structure Navigation */}
      <aside
        className="flex flex-col border-r p-3 space-y-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {isZh ? '前期设定与剧本' : 'SCRIPT & BRIEF'}
          </span>
          <span className="mono rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">
            01_brief
          </span>
        </div>

        <div className="space-y-1">
          {BRIEF_SECTIONS.map((sec, idx) => (
            <button
              key={sec.id}
              type="button"
              className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                idx === 0
                  ? 'border-blue-500/35 bg-blue-500/12 text-blue-300'
                  : 'border-transparent text-slate-300 hover:bg-white/5'
              }`}
            >
              <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
              <div className="min-w-0">
                <div className="text-xs font-medium">{sec.label}</div>
                <div className="mt-0.5 text-[10px] text-slate-500">{sec.desc}</div>
              </div>
            </button>
          ))}
        </div>

        <div className="mt-auto rounded-lg border border-white/10 bg-[#11141b] p-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 font-medium text-slate-200">
            <Lock className="h-3.5 w-3.5 text-emerald-400" />
            <span>{isZh ? '确认稿只读保护' : 'Approved Draft Lock'}</span>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
            {isZh
              ? '确认后的剧本自动锁定为只读，修改需解锁并递增版本号。'
              : 'Locked scripts stay read-only; edits bump the version number.'}
          </p>
        </div>
      </aside>

      {/* Center: Script / Brief Editor */}
      <section className="flex min-w-0 flex-col p-5 gap-4 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-slate-100">
              {activeProject?.title ?? (isZh ? '剧本工作区' : 'Script Workspace')}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              {isZh
                ? '在此梳理故事方向、角色设定与正式剧本，确认后流转至「分镜」拆解镜头。'
                : 'Develop story direction, character bible, and script before moving to Storyboard.'}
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
          className="flex-1 rounded-xl border border-dashed p-8 text-center flex flex-col items-center justify-center"
          style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
        >
          <Users className="h-6 w-6 text-slate-500" />
          <div className="mt-2.5 text-xs font-medium text-slate-300">
            {isZh ? '前期策划与剧本模块已就绪' : 'Script & Brief Module Ready'}
          </div>
          <p className="mt-1 max-w-md text-[11px] leading-relaxed text-slate-500">
            {isZh
              ? '后续将接入 Markdown 剧本编辑、角色三视图身份卡挂载、3 档导演掌控模式（新手 / 进阶 / 高手）以及台词自然语速时长测算。'
              : 'Markdown script editing, character sheets, 3 director modes, and dialogue timing estimation will plug in here.'}
          </p>
        </div>
      </section>

      {/* Right: Diagnostics & Timing Inspector */}
      <aside
        className="flex flex-col border-l p-4 gap-3 overflow-y-auto"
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
      </aside>
    </div>
  );
}
