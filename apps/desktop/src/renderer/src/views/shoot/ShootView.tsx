import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  ImagePlus,
  Layers,
  Link2,
  Play,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { ShootMode, ShotRecord } from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';

type QueueFilter = 'all' | 'pending' | 'review' | 'approved';
type ShootEngineId =
  | 'minimax_h3_draft'
  | 'minimax_h3_master'
  | 'tela_video'
  | 'gemini_keyframe'
  | 'godot_previz';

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
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const isZh = language === 'zh';

  const [filter, setFilter] = useState<QueueFilter>('all');
  const [mode, setMode] = useState<ShootMode>('ingredients');
  const [engine, setEngine] = useState<ShootEngineId>('minimax_h3_draft');
  const [prompt, setPrompt] = useState('');
  const [continuityOverride, setContinuityOverride] = useState('');
  const [durationSec, setDurationSec] = useState('5');
  const [motionStrength, setMotionStrength] = useState('0.6');
  const [saving, setSaving] = useState(false);

  const chapterById = useMemo(() => new Map(chapters.map((c) => [c.id, c])), [chapters]);

  const filteredShots = useMemo(() => {
    if (filter === 'all') return shots;
    if (filter === 'approved') return shots.filter((s) => s.status === 'approved');
    if (filter === 'review') return shots.filter((s) => s.status === 'reviewing');
    return shots.filter((s) => s.status !== 'approved' && s.status !== 'reviewing');
  }, [shots, filter]);

  const activeShot: ShotRecord | null = useMemo(
    () => shots.find((s) => s.id === selectedShotId) ?? shots[0] ?? null,
    [shots, selectedShotId]
  );

  const activeIndex = activeShot ? shots.findIndex((s) => s.id === activeShot.id) : -1;
  const prevShot = activeIndex > 0 ? shots[activeIndex - 1] : null;
  const nextShot = activeIndex >= 0 && activeIndex < shots.length - 1 ? shots[activeIndex + 1] : null;

  // Auto-prefill controls & smart Ingredients/Frames switch whenever selected shot changes
  useEffect(() => {
    if (!activeShot) {
      setPrompt('');
      setContinuityOverride('');
      return;
    }
    const brief = activeShot.brief;
    setPrompt(brief?.prompt ?? '');
    setContinuityOverride(brief?.continuityNote ?? '');
    setDurationSec(String(brief?.durationSec ?? 5));
    setMotionStrength(String(brief?.motionStrength ?? 0.6));
    const inferredMode: ShootMode =
      brief?.shootMode ?? (brief?.startFrameRelPath ? 'frames' : 'ingredients');
    setMode(inferredMode);
  }, [activeShot?.id]);

  // Keyboard shortcuts: Cmd+[ / Cmd+] to step Prev / Next shot
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '[' && prevShot) {
        e.preventDefault();
        setSelectedChapterId(prevShot.chapterId);
        setSelectedShotId(prevShot.id);
      } else if (e.key === ']' && nextShot) {
        e.preventDefault();
        setSelectedChapterId(nextShot.chapterId);
        setSelectedShotId(nextShot.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prevShot, nextShot, setSelectedChapterId, setSelectedShotId]);

  const persistBriefPatch = async (patch: Record<string, unknown>): Promise<void> => {
    if (!activeShot || !window.airDirector) return;
    setSaving(true);
    try {
      await window.airDirector.updateShotBrief(activeShot.id, patch);
    } finally {
      setSaving(false);
    }
  };

  const approvedCount = shots.filter((s) => s.status === 'approved').length;
  const reviewCount = shots.filter((s) => s.status === 'reviewing').length;
  const pendingCount = shots.length - approvedCount - reviewCount;
  const selectedEngine = ENGINE_OPTIONS.find((e) => e.value === engine) ?? ENGINE_OPTIONS[0];
  const activeChapter = activeShot ? chapterById.get(activeShot.chapterId) : null;

  const ingredientSlots = [
    {
      id: 'char',
      label: activeShot?.brief?.characterNames?.length
        ? activeShot.brief.characterNames.join(' · ')
        : '1. 角色主锚（定妆照）',
      hint: activeShot?.brief?.characterNames?.length
        ? '已由分镜带入角色 · 点击绑定图片'
        : '权重最高 · 锁定人脸服饰',
    },
    {
      id: 'scene',
      label: activeShot?.brief?.locationName || '2. 场景参考（基准图）',
      hint: activeShot?.brief?.locationName
        ? '已由分镜带入场景 · 点击绑定图片'
        : '锁定空间与光影色调',
    },
    {
      id: 'prop',
      label: activeShot?.brief?.propNote || '3. 道具 / 名导色卡',
      hint: '可选 · 仅借光色构图',
    },
  ];

  const selectShot = (shot: ShotRecord): void => {
    setSelectedChapterId(shot.chapterId);
    setSelectedShotId(shot.id);
  };

  return (
    <div
      className={`grid h-full min-h-0 grid-cols-1 ${
        sidebarCollapsed ? 'lg:grid-cols-[1fr_340px]' : 'lg:grid-cols-[256px_1fr_340px]'
      }`}
    >
      {/* Left: Continuity Shot Queue */}
      {!sidebarCollapsed && (
      <aside
        className="flex flex-col space-y-2.5 overflow-hidden border-r p-3"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {isZh ? '连戏镜头队列' : 'SHOT QUEUE'}
          </span>
          <span className="mono text-[10px] text-slate-500">{shots.length} SHOTS</span>
        </div>

        {/* Filter pills */}
        <div className="grid grid-cols-4 gap-1 text-[10px]">
          {([
            ['all', isZh ? '全部' : 'All'],
            ['pending', isZh ? '待拍' : 'Todo'],
            ['review', isZh ? '待审' : 'Rev'],
            ['approved', isZh ? '锁定' : 'Done'],
          ] as Array<[QueueFilter, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-md py-1 font-medium transition ${
                filter === id
                  ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                  : 'bg-white/5 text-slate-400 border border-transparent hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto">
          {filteredShots.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/10 p-4 text-center text-[11px] text-slate-500">
              {shots.length === 0
                ? isZh
                  ? '尚未导入分镜，请先在「分镜」导入 Gemini 脚本。'
                  : 'No shots yet. Import in Storyboard.'
                : isZh
                  ? '当前筛选下无镜头。'
                  : 'No matching shots.'}
            </div>
          ) : (
            filteredShots.map((shot) => {
              const active = shot.id === activeShot?.id;
              const ch = chapterById.get(shot.chapterId);
              const dotClass =
                shot.status === 'approved'
                  ? 'bg-emerald-400'
                  : shot.status === 'reviewing'
                    ? 'bg-blue-400'
                    : 'bg-amber-400';
              return (
                <button
                  key={shot.id}
                  type="button"
                  onClick={() => selectShot(shot)}
                  className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                    active
                      ? 'border-blue-500/45 bg-blue-500/15 text-blue-200'
                      : 'border-transparent text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="mono text-[10px] opacity-75">
                        {ch ? `${ch.code}-` : ''}S{String(shot.shotNo).padStart(2, '0')}
                      </span>
                      <span className="truncate text-xs font-medium">
                        {shot.title ?? `Shot ${shot.shotNo}`}
                      </span>
                    </div>
                    {shot.brief?.framing && (
                      <div className="mono mt-0.5 text-[9px] text-slate-500">
                        {shot.brief.framing}
                        {shot.brief.durationSec ? ` · ${shot.brief.durationSec}s` : ''}
                      </div>
                    )}
                  </div>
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
      )}

      {/* Center: Monitor & Generated Takes Gallery */}
      <section className="flex min-w-0 flex-col gap-4 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Clapperboard className="h-4 w-4 shrink-0 text-blue-400" />
            <h1 className="truncate text-base font-semibold text-slate-100">
              {activeShot
                ? `${activeChapter ? `${activeChapter.code} · ` : ''}Shot ${String(activeShot.shotNo).padStart(3, '0')} · ${activeShot.title ?? ''}`
                : isZh
                  ? '拍摄与视频生成'
                  : 'Shoot & Generate'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {/* Compact Progress Summary */}
            {shots.length > 0 && (
              <span className="mono hidden rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[10px] text-slate-300 xl:inline">
                {approvedCount}/{shots.length} 锁定 · {reviewCount} 待审 · {pendingCount} 待拍
              </span>
            )}
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!prevShot}
                onClick={() => prevShot && selectShot(prevShot)}
                title={isZh ? '上一镜 (⌘[)' : 'Previous Shot (⌘[)'}
                className="rounded-md border border-white/10 bg-[#1d222e] p-1 text-slate-300 transition hover:bg-[#242a38] disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!nextShot}
                onClick={() => nextShot && selectShot(nextShot)}
                title={isZh ? '下一镜 (⌘])' : 'Next Shot (⌘])'}
                className="rounded-md border border-white/10 bg-[#1d222e] p-1 text-slate-300 transition hover:bg-[#242a38] disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <span className="mono rounded-full border border-blue-500/35 bg-blue-500/12 px-2.5 py-0.5 text-[10px] font-medium text-blue-300">
              {selectedEngine.badge}
            </span>
          </div>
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
            {mode === 'ingredients'
              ? isZh
                ? '参考图模式：依据右侧挂载的角色定妆照、场景图与道具色卡生成一致性视频（第 1 位权重最高）。'
                : 'Ingredients mode preserves identity & scene from up to 3 prioritized reference cards.'
              : isZh
                ? '首尾帧模式：精准锚定起止画面，让 H3 / Tela 平滑插值运镜过渡；支持一键承接上一镜尾帧实现连戏。'
                : 'Frames mode interpolates smoothly between Start Frame and optional End Frame.'}
          </p>
        </div>

        {/* Takes Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400">
              {isZh ? '已拍镜头素材 (Takes)' : 'GENERATED TAKES'}
            </span>
            <span className="mono text-[10px] text-slate-500">
              {saving ? (isZh ? '正在同步至开拍单...' : 'Saving...') : '02_takes/'}
            </span>
          </div>
          <div
            className="flex items-center justify-center gap-2 rounded-xl border border-dashed py-6 text-xs text-slate-500"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Film className="h-4 w-4 opacity-70" />
            <span>
              {isZh
                ? '尚未生成任何视频片段，在右侧配置参数并点击「开始拍摄」'
                : 'No takes generated yet'}
            </span>
          </div>
        </div>
      </section>

      {/* Right: Google Flow-inspired Dual-Mode Camera Controls */}
      <aside
        className="flex flex-col gap-4 overflow-y-auto border-l p-4"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {/* Dual-Mode Segmented Control */}
        <div
          className="grid grid-cols-2 rounded-xl border p-1"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => {
              setMode('ingredients');
              void persistBriefPatch({ shootMode: 'ingredients' });
            }}
            className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
              mode === 'ingredients'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {isZh ? '参考图拍摄' : 'Ingredients'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('frames');
              void persistBriefPatch({ shootMode: 'frames' });
            }}
            className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
              mode === 'frames'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {isZh ? '首尾帧拍摄' : 'Frames'}
          </button>
        </div>

        {/* Mode-specific Anchor Slots */}
        {mode === 'ingredients' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-300">
                {isZh ? '参考锚点（按优先级排序）' : 'Reference Ingredients'}
              </span>
              <button
                type="button"
                onClick={() => setActiveRoute('workbench')}
                className="text-[10px] text-blue-400 hover:underline"
              >
                {isZh ? '去分镜管理' : 'Storyboard'}
              </button>
            </div>
            <div className="space-y-1.5">
              {ingredientSlots.map((slot) => (
                <button
                  key={slot.id}
                  type="button"
                  className="flex w-full items-center gap-2.5 rounded-lg border border-dashed border-white/15 bg-[#11141b] px-3 py-2 text-left transition hover:border-blue-500/45"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/5 text-slate-400">
                    <ImagePlus className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-medium text-slate-200">
                      {slot.label}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{slot.hint}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-300">
                {isZh ? '首尾帧锚点（Frames）' : 'Start & End Frames'}
              </span>
              <button
                type="button"
                disabled={!prevShot}
                className="flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/12 px-2 py-0.5 text-[10px] font-medium text-blue-300 transition hover:bg-blue-500/20 disabled:opacity-40"
              >
                <Link2 className="h-3 w-3" />
                <span>{isZh ? '承接上一镜尾帧' : 'Use Prev End'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className="flex h-24 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-blue-500/40 bg-[#11141b] p-2 text-center transition hover:border-blue-400"
              >
                <ImagePlus className="h-4 w-4 text-blue-400" />
                <span className="text-[11px] font-medium text-slate-200">
                  {activeShot?.brief?.startFrameRelPath ? (isZh ? '已绑定首帧' : 'Start OK') : (isZh ? '首帧（必填）' : 'Start Frame')}
                </span>
                <span className="max-w-full truncate text-[9px] text-slate-500">
                  {activeShot?.brief?.startFrameRelPath ?? (isZh ? '点击选图 / 拖拽' : 'Select image')}
                </span>
              </button>
              <button
                type="button"
                className="flex h-24 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-[#11141b] p-2 text-center transition hover:border-blue-500/40"
              >
                <ImagePlus className="h-4 w-4 text-slate-400" />
                <span className="text-[11px] font-medium text-slate-300">
                  {activeShot?.brief?.endFrameRelPath ? (isZh ? '已绑定尾帧' : 'End OK') : (isZh ? '尾帧（可选）' : 'End Frame')}
                </span>
                <span className="max-w-full truncate text-[9px] text-slate-500">
                  {activeShot?.brief?.endFrameRelPath ?? (isZh ? '精准转场锚点' : 'Optional target')}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Engine Selection */}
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

        {/* Continuity Note (auto-inherited from Scene, supports single-shot temporary override) */}
        {(() => {
          const inheritedContinuity = activeChapter?.continuityNote ?? '';
          const isOverridden = continuityOverride.trim().length > 0;
          const displayedContinuity = isOverridden ? continuityOverride : inheritedContinuity;
          return (
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <label className="text-[11px] font-medium text-slate-300">
                    {isZh ? '场记' : 'Continuity'}
                  </label>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-medium ${
                      isOverridden
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {isOverridden
                      ? isZh
                        ? '单镜覆写'
                        : 'Override'
                      : isZh
                        ? '继承本场'
                        : 'Inherited'}
                  </span>
                </div>
                {isOverridden && (
                  <button
                    type="button"
                    onClick={() => {
                      setContinuityOverride('');
                      void persistBriefPatch({ continuityNote: '' });
                    }}
                    className="text-[10px] text-blue-400 hover:underline"
                  >
                    {isZh ? '恢复继承' : 'Reset'}
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={displayedContinuity}
                onChange={(e) => {
                  const next = e.target.value;
                  setContinuityOverride(
                    next.trim() === inheritedContinuity.trim() ? '' : next
                  );
                }}
                onBlur={() => {
                  if (activeShot && continuityOverride.trim() !== (activeShot.brief?.continuityNote ?? '')) {
                    void persistBriefPatch({ continuityNote: continuityOverride.trim() });
                  }
                }}
                placeholder={
                  isZh
                    ? '默认自动继承本场场记，直接编辑即可临时覆写本镜...'
                    : 'Auto-inherited from scene; edit to override for this shot...'
                }
                className="w-full resize-none rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>
          );
        })()}

        {/* Prompt (auto-saved back to the same Shot brief on blur) */}
        <div>
          <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
            {mode === 'ingredients'
              ? isZh
                ? '动作与镜头描述'
                : 'Action & Camera Prompt'
              : isZh
                ? '过渡运镜描述'
                : 'Transition Prompt'}
          </label>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onBlur={() => {
              if (activeShot && prompt !== (activeShot.brief?.prompt ?? '')) {
                void persistBriefPatch({ prompt });
              }
            }}
            placeholder={
              mode === 'ingredients'
                ? isZh
                  ? '景别 + 运镜 + 角色动作 + 环境光影...'
                  : 'Framing + camera move + action + lighting...'
                : isZh
                  ? '[运镜] + [动作变化] + [保持服饰光影一致]...'
                  : '[Camera move] + [Transition] + [Keep lighting consistent]...'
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
              onChange={(v) => {
                setDurationSec(v);
                void persistBriefPatch({ durationSec: Number(v) });
              }}
              ariaLabel="Duration"
              minMenuWidth={110}
              options={[
                { value: '3', label: '3 秒' },
                { value: '4', label: '4 秒' },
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
              onChange={(v) => {
                setMotionStrength(v);
                void persistBriefPatch({ motionStrength: Number(v) });
              }}
              ariaLabel="Motion strength"
              minMenuWidth={110}
              options={[
                { value: '0.3', label: '0.3 · 微动' },
                { value: '0.5', label: '0.5 · 平稳' },
                { value: '0.6', label: '0.6 · 标准' },
                { value: '0.9', label: '0.9 · 剧烈' },
              ]}
              triggerClassName="mono rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1.5 text-xs text-slate-100"
            />
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-[10px] text-slate-500">
          <div className="flex items-center gap-1.5 text-slate-300">
            <Layers className="h-3 w-3 text-emerald-400" />
            <span>{isZh ? '双向实时同步 · Recipe Hash 去重' : 'Live sync · Recipe Hash dedup'}</span>
          </div>
        </div>

        <div className="mt-auto space-y-2 pt-1">
          <div className="mono text-center text-[10px] text-slate-500">
            {activeProject?.projectId ?? 'No project'}
          </div>
          <button
            type="button"
            disabled={!activeShot}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-2.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? '开始拍摄（提交生成）' : 'Shoot / Generate'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
