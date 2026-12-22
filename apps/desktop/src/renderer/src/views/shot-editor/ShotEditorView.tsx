import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Dices,
  Film,
  FolderOpen,
  ImagePlus,
  Layers,
  Plus,
  Save,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ProjectAssetRecord,
  ShootMode,
  ShotBriefMeta,
  ShotReferenceAsset,
  ShotReferenceRole,
} from '@airdirector/shared';
import { SelectMenu } from '../../components/SelectMenu';
import { useAppStore } from '../../stores/useAppStore';

const FRAMING_OPTIONS = [
  { value: '', zh: '不限景别', en: 'Any Framing', code: '' },
  { value: 'EWS', zh: '大远景', en: 'Extreme Wide', code: 'EWS' },
  { value: 'WS', zh: '全景', en: 'Wide Shot', code: 'WS' },
  { value: 'MS', zh: '中景', en: 'Medium Shot', code: 'MS' },
  { value: 'MCU', zh: '中近景', en: 'Medium Close-Up', code: 'MCU' },
  { value: 'CU', zh: '特写', en: 'Close-Up', code: 'CU' },
  { value: 'ECU', zh: '大特写', en: 'Extreme Close-Up', code: 'ECU' },
  { value: 'OTS', zh: '过肩镜头', en: 'Over-the-Shoulder', code: 'OTS' },
];

const CAMERA_ANGLE_OPTIONS = [
  { value: '', zh: '默认平视', en: 'Eye Level' },
  { value: '平视', zh: '平视', en: 'Eye Level' },
  { value: '俯拍', zh: '俯拍', en: 'High Angle' },
  { value: '仰拍', zh: '仰拍', en: 'Low Angle' },
  { value: '鸟瞰', zh: '鸟瞰顶拍', en: "Bird's Eye" },
  { value: '荷兰角', zh: '倾斜荷兰角', en: 'Dutch Angle' },
  { value: '主观视角', zh: '第一人称主观', en: 'POV' },
];

const CAMERA_MOVE_OPTIONS = [
  { value: '', zh: '未指定', en: 'Unspecified' },
  { value: '固定机位', zh: '固定机位', en: 'Static' },
  { value: '缓慢推进', zh: '缓慢推进', en: 'Slow Push In' },
  { value: '缓慢拉远', zh: '缓慢拉远', en: 'Slow Pull Out' },
  { value: '左摇', zh: '左摇', en: 'Pan Left' },
  { value: '右摇', zh: '右摇', en: 'Pan Right' },
  { value: '跟拍', zh: '移动跟拍', en: 'Tracking' },
  { value: '环绕', zh: '环绕运镜', en: 'Orbit' },
  { value: '升降', zh: '升降摇臂', en: 'Crane / Boom' },
  { value: '手持', zh: '手持呼吸感', en: 'Handheld' },
];

const LENS_OPTIONS = [
  { value: '', zh: '默认焦段', en: 'Default' },
  { value: '16mm', zh: '16mm 超广角', en: '16mm Ultra-Wide' },
  { value: '24mm', zh: '24mm 广角', en: '24mm Wide' },
  { value: '35mm', zh: '35mm 电影人文', en: '35mm Cinema' },
  { value: '50mm', zh: '50mm 标准视角', en: '50mm Standard' },
  { value: '85mm', zh: '85mm 人像特写', en: '85mm Portrait' },
  { value: '135mm', zh: '135mm 长焦压缩', en: '135mm Telephoto' },
];

const ENGINE_OPTIONS = [
  { value: 'auto', zh: '自动调度（推荐）', en: 'Auto Route' },
  { value: 'minimax-h3', zh: 'MiniMax-H3 云端', en: 'MiniMax-H3 Cloud' },
  { value: 'tela', zh: 'Tela 本地算力', en: 'Tela Local' },
  { value: 'comfyui', zh: 'ComfyUI 工作流', en: 'ComfyUI Workflow' },
];

const REF_ROLE_OPTIONS: Array<{ value: ShotReferenceRole; zh: string; en: string }> = [
  { value: 'character', zh: '角色定妆', en: 'Character' },
  { value: 'scene', zh: '场景空间', en: 'Scene' },
  { value: 'prop', zh: '服装道具', en: 'Prop / Wardrobe' },
  { value: 'style', zh: '光影风格', en: 'Style / Mood' },
  { value: 'camera', zh: '机位构图', en: 'Camera / Rig' },
];

type PickerTarget = 'start' | 'end' | 'reference' | null;

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildAssetMediaUrl(
  relPath: string | null | undefined,
  source: 'local' | 'global_link' | undefined,
  projectId: string | null
): string | null {
  if (!relPath) return null;
  if (source === 'global_link') {
    return `airmedia://library/${encodeRelPath(relPath)}`;
  }
  if (!projectId) return null;
  return `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`;
}

export function ShotEditorView(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const isZh = language === 'zh';
  const activeProject = useAppStore((s) => s.activeProject);
  const chapters = useAppStore((s) => s.chapters);
  const shots = useAppStore((s) => s.shots);
  const selectedShotId = useAppStore((s) => s.selectedShotId);
  const setSelectedShotId = useAppStore((s) => s.setSelectedShotId);
  const setSelectedChapterId = useAppStore((s) => s.setSelectedChapterId);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);

  const shot = useMemo(
    () => shots.find((s) => s.id === selectedShotId) ?? shots[0] ?? null,
    [shots, selectedShotId]
  );

  const chapterIndex = useMemo(
    () => (shot ? chapters.findIndex((c) => c.id === shot.chapterId) : -1),
    [chapters, shot]
  );
  const chapter = chapterIndex >= 0 ? chapters[chapterIndex] : null;
  const chapterShots = useMemo(
    () => (shot ? shots.filter((s) => s.chapterId === shot.chapterId) : []),
    [shots, shot]
  );
  const shotIndexInChapter = useMemo(
    () => (shot ? chapterShots.findIndex((s) => s.id === shot.id) : -1),
    [chapterShots, shot]
  );

  const preset = activeProject?.preset ?? 'film';
  const scenePrefix = preset === 'film' ? 'SC' : preset === 'tutorial' ? 'SEC' : 'SEG';
  const sceneCode =
    chapterIndex >= 0 ? `${scenePrefix}${String(chapterIndex + 1).padStart(2, '0')}` : '';

  // Editable form state
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('');
  const [dialogue, setDialogue] = useState('');
  const [audioNote, setAudioNote] = useState('');
  const [framing, setFraming] = useState('');
  const [cameraAngle, setCameraAngle] = useState('');
  const [cameraMove, setCameraMove] = useState('');
  const [lensMm, setLensMm] = useState('');
  const [lighting, setLighting] = useState('');
  const [durationSec, setDurationSec] = useState('5');
  const [characterNamesText, setCharacterNamesText] = useState('');
  const [locationName, setLocationName] = useState('');
  const [propNote, setPropNote] = useState('');
  const [shootMode, setShootMode] = useState<ShootMode>('frames');
  const [engine, setEngine] = useState<'auto' | 'minimax-h3' | 'tela' | 'comfyui'>('auto');
  const [motionStrength, setMotionStrength] = useState(0.5);
  const [cfgScale, setCfgScale] = useState(7.0);
  const [seedText, setSeedText] = useState('');
  const [startFrameRelPath, setStartFrameRelPath] = useState<string | null>(null);
  const [startFrameSource, setStartFrameSource] = useState<'local' | 'global_link'>('local');
  const [endFrameRelPath, setEndFrameRelPath] = useState<string | null>(null);
  const [endFrameSource, setEndFrameSource] = useState<'local' | 'global_link'>('local');
  const [referenceAssets, setReferenceAssets] = useState<ShotReferenceAsset[]>([]);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  // Asset picker modal state
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const [pickerAssets, setPickerAssets] = useState<ProjectAssetRecord[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');

  // Sync form state whenever selected shot changes
  useEffect(() => {
    if (!shot) return;
    const b = shot.brief ?? {};
    setTitle(shot.title ?? `Shot ${String(shot.shotNo).padStart(3, '0')}`);
    setPrompt(b.prompt ?? '');
    setNegativePrompt(b.negativePrompt ?? '');
    setDialogue(b.dialogue ?? '');
    setAudioNote(b.audioNote ?? '');
    setFraming(b.framing ?? '');
    setCameraAngle(b.cameraAngle ?? '');
    setCameraMove(b.cameraMove ?? '');
    setLensMm(b.lensMm ?? '');
    setLighting(b.lighting ?? '');
    setDurationSec(String(b.durationSec ?? 5));
    setCharacterNamesText((b.characterNames ?? []).join(', '));
    setLocationName(b.locationName ?? '');
    setPropNote(b.propNote ?? '');
    setShootMode(b.shootMode ?? (b.startFrameRelPath || b.endFrameRelPath ? 'frames' : 'ingredients'));
    setEngine(b.engine ?? 'auto');
    setMotionStrength(b.motionStrength ?? 0.5);
    setCfgScale(b.cfgScale ?? 7.0);
    setSeedText(b.seed !== undefined && b.seed !== null ? String(b.seed) : '');
    setStartFrameRelPath(b.startFrameRelPath ?? null);
    setStartFrameSource(b.startFrameSource ?? 'local');
    setEndFrameRelPath(b.endFrameRelPath ?? null);
    setEndFrameSource(b.endFrameSource ?? 'local');
    setReferenceAssets(b.referenceAssets ?? []);
    setDirty(false);
    setSaveNotice(null);
  }, [shot?.id]);

  const openAssetPicker = async (target: PickerTarget): Promise<void> => {
    setPickerTarget(target);
    setPickerSearch('');
    const bridge = window.airDirector;
    if (!bridge) return;
    setPickerLoading(true);
    try {
      const res = await bridge.queryProjectAssets({ format: 'image' });
      setPickerAssets(res.assets);
    } catch {
      setPickerAssets([]);
    } finally {
      setPickerLoading(false);
    }
  };

  const filteredPickerAssets = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    if (!q) return pickerAssets;
    return pickerAssets.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.fileName.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [pickerAssets, pickerSearch]);

  const handleSelectPickerAsset = (asset: ProjectAssetRecord): void => {
    if (pickerTarget === 'start') {
      setStartFrameRelPath(asset.relPath);
      setStartFrameSource(asset.source);
      setShootMode('frames');
      setDirty(true);
    } else if (pickerTarget === 'end') {
      setEndFrameRelPath(asset.relPath);
      setEndFrameSource(asset.source);
      setShootMode('frames');
      setDirty(true);
    } else if (pickerTarget === 'reference') {
      const defaultRole: ShotReferenceRole =
        asset.category === 'makeup'
          ? 'character'
          : asset.category === 'blank_scenes'
            ? 'scene'
            : asset.category === 'camera_designs'
              ? 'camera'
              : asset.category === 'props_wardrobe'
                ? 'prop'
                : 'style';
      setReferenceAssets((prev) => {
        if (prev.some((item) => item.sha256 === asset.sha256 && item.relPath === asset.relPath)) {
          return prev;
        }
        return [
          ...prev,
          {
            assetId: asset.id,
            source: asset.source,
            sha256: asset.sha256,
            title: asset.title,
            relPath: asset.relPath,
            role: defaultRole,
          },
        ];
      });
      setDirty(true);
    }
    setPickerTarget(null);
  };

  const handleSave = useCallback(async (): Promise<boolean> => {
    const bridge = window.airDirector;
    if (!bridge || !shot || saving) return false;

    const parsedDuration = Number(durationSec);
    const cleanDuration =
      Number.isFinite(parsedDuration) && parsedDuration > 0
        ? Math.min(60, parsedDuration)
        : undefined;
    const parsedSeed = seedText.trim() === '' ? null : Number(seedText.trim());
    const cleanSeed =
      parsedSeed !== null && Number.isInteger(parsedSeed) && parsedSeed >= 0 ? parsedSeed : null;
    const characterNames = characterNamesText
      .split(/[,，、;；]+/)
      .map((item) => item.trim())
      .filter(Boolean);

    const patch: Partial<ShotBriefMeta> & { title?: string } = {
      title: title.trim() || `Shot ${String(shot.shotNo).padStart(3, '0')}`,
      prompt: prompt.trim(),
      negativePrompt: negativePrompt.trim(),
      dialogue: dialogue.trim(),
      audioNote: audioNote.trim(),
      framing: framing.trim(),
      cameraAngle: cameraAngle.trim(),
      cameraMove: cameraMove.trim(),
      lensMm: lensMm.trim(),
      lighting: lighting.trim(),
      ...(cleanDuration !== undefined ? { durationSec: cleanDuration } : {}),
      characterNames,
      locationName: locationName.trim(),
      propNote: propNote.trim(),
      shootMode,
      engine,
      motionStrength,
      cfgScale,
      seed: cleanSeed,
      startFrameRelPath: startFrameRelPath ?? null,
      ...(startFrameRelPath ? { startFrameSource } : {}),
      endFrameRelPath: endFrameRelPath ?? null,
      ...(endFrameRelPath ? { endFrameSource } : {}),
      referenceAssets,
    };

    setSaving(true);
    setSaveNotice(null);
    try {
      await bridge.updateShotBrief(shot.id, patch);
      setDirty(false);
      setSaveNotice({
        tone: 'ok',
        text: isZh ? '镜头参数已保存' : 'Shot parameters saved',
      });
      return true;
    } catch (err) {
      setSaveNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    audioNote,
    cameraAngle,
    cameraMove,
    cfgScale,
    characterNamesText,
    dialogue,
    durationSec,
    endFrameRelPath,
    endFrameSource,
    engine,
    framing,
    isZh,
    lensMm,
    lighting,
    locationName,
    motionStrength,
    negativePrompt,
    prompt,
    propNote,
    referenceAssets,
    saving,
    seedText,
    shootMode,
    shot,
    startFrameRelPath,
    startFrameSource,
    title,
  ]);

  // Keyboard shortcut Cmd/Ctrl + S
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave]);

  if (!shot) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-slate-400">
        <p className="text-xs">{isZh ? '未找到选中的镜头。' : 'No shot selected.'}</p>
        <button
          type="button"
          onClick={() => setActiveRoute('workbench')}
          className="rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
        >
          {isZh ? '返回分镜' : 'Back to Storyboard'}
        </button>
      </div>
    );
  }

  const prevShot = shotIndexInChapter > 0 ? chapterShots[shotIndexInChapter - 1] : null;
  const nextShot =
    shotIndexInChapter >= 0 && shotIndexInChapter < chapterShots.length - 1
      ? chapterShots[shotIndexInChapter + 1]
      : null;

  const startPreviewUrl = buildAssetMediaUrl(
    startFrameRelPath,
    startFrameSource,
    activeProject?.projectId ?? null
  );
  const endPreviewUrl = buildAssetMediaUrl(
    endFrameRelPath,
    endFrameSource,
    activeProject?.projectId ?? null
  );

  const handleGoToShoot = async (): Promise<void> => {
    if (dirty) {
      await handleSave();
    }
    setSelectedChapterId(shot.chapterId);
    setSelectedShotId(shot.id);
    setActiveRoute('shoot');
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Action Bar */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveRoute('workbench')}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-[#242a38]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? '返回分镜' : 'Storyboard'}</span>
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!prevShot}
              onClick={() => prevShot && setSelectedShotId(prevShot.id)}
              title={isZh ? '上一镜' : 'Previous Shot'}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 text-slate-300 transition hover:bg-white/5 disabled:opacity-30"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!nextShot}
              onClick={() => nextShot && setSelectedShotId(nextShot.id)}
              title={isZh ? '下一镜' : 'Next Shot'}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 text-slate-300 transition hover:bg-white/5 disabled:opacity-30"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="mono shrink-0 rounded-md bg-blue-500/15 px-2 py-1 text-[11px] font-semibold text-blue-300">
            {sceneCode ? `${sceneCode} · ` : ''}Shot{' '}
            {String(shotIndexInChapter >= 0 ? shotIndexInChapter + 1 : shot.shotNo).padStart(3, '0')}
          </span>

          <input
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
            placeholder={isZh ? '镜头标题...' : 'Shot title...'}
            className="min-w-0 max-w-md flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-semibold text-slate-100 transition hover:border-white/10 focus:border-blue-500/60 focus:bg-[#11141b] focus:outline-none"
          />

          {chapter && (
            <span className="hidden truncate text-[11px] text-slate-500 xl:inline">
              {chapter.title}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {saveNotice && (
            <span
              className={`text-[11px] ${
                saveNotice.tone === 'ok' ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {saveNotice.text}
            </span>
          )}
          {dirty && !saveNotice && (
            <span className="text-[11px] text-amber-400">
              {isZh ? '有未保存更改' : 'Unsaved changes'}
            </span>
          )}
          <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-[#242a38] disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5 text-blue-400" />
            <span>{saving ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存' : 'Save'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleGoToShoot()}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500"
          >
            <Clapperboard className="h-3.5 w-3.5" />
            <span>{isZh ? '送到拍摄 →' : 'Shoot →'}</span>
          </button>
        </div>
      </header>

      {/* Main Two-Column Editor Body */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[1fr_340px]">
        {/* Left: Visual Inputs (Start/End Frames + Reference Images) & Script/Prompt */}
        <div className="overflow-y-auto p-5 space-y-5">
          {/* Card 1: Keyframes & Visual Reference Assets */}
          <section
            className="rounded-xl border p-4 space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-blue-400" />
                <h2 className="text-xs font-semibold text-slate-100">
                  {isZh ? '首尾帧与参考图' : 'Keyframes & Visual References'}
                </h2>
              </div>

              {/* Shoot Mode Switch */}
              <div
                className="inline-flex items-center rounded-lg border p-0.5 text-[11px]"
                style={{ background: 'var(--bg-input)', borderColor: 'var(--border-subtle)' }}
              >
                {(
                  [
                    { id: 'frames', label: isZh ? '首尾帧模式' : 'Start/End Frames' },
                    { id: 'ingredients', label: isZh ? '参考图模式' : 'Ingredients Mode' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setShootMode(mode.id);
                      setDirty(true);
                    }}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      shootMode === mode.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Start Frame & End Frame Slots */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Start Frame */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-300">
                    {isZh ? '首帧参考图 (Start Frame)' : 'Start Frame'}
                  </span>
                  {startFrameRelPath && (
                    <button
                      type="button"
                      onClick={() => {
                        setStartFrameRelPath(null);
                        setDirty(true);
                      }}
                      className="text-rose-400 hover:underline"
                    >
                      {isZh ? '清除' : 'Clear'}
                    </button>
                  )}
                </div>
                {startPreviewUrl ? (
                  <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
                    <img
                      src={startPreviewUrl}
                      alt="Start Frame"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                      <span className="mono truncate text-[10px] text-slate-200">
                        {startFrameRelPath?.split('/').pop()}
                      </span>
                      <button
                        type="button"
                        onClick={() => void openAssetPicker('start')}
                        className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                      >
                        {isZh ? '更换' : 'Replace'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void openAssetPicker('start')}
                    className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/15 text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-300"
                  >
                    <ImagePlus className="h-5 w-5" />
                    <span className="text-xs font-medium">
                      {isZh ? '从项目资产库选择首帧' : 'Select Start Frame'}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {isZh ? '定妆照 / 空白场景 / 关键帧' : 'Makeup / Blank Scene / Keyframe'}
                    </span>
                  </button>
                )}
              </div>

              {/* End Frame */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-300">
                    {isZh ? '尾帧参考图 (End Frame)' : 'End Frame'}
                  </span>
                  {endFrameRelPath && (
                    <button
                      type="button"
                      onClick={() => {
                        setEndFrameRelPath(null);
                        setDirty(true);
                      }}
                      className="text-rose-400 hover:underline"
                    >
                      {isZh ? '清除' : 'Clear'}
                    </button>
                  )}
                </div>
                {endPreviewUrl ? (
                  <div className="group relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#0d1017]">
                    <img
                      src={endPreviewUrl}
                      alt="End Frame"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 py-2">
                      <span className="mono truncate text-[10px] text-slate-200">
                        {endFrameRelPath?.split('/').pop()}
                      </span>
                      <button
                        type="button"
                        onClick={() => void openAssetPicker('end')}
                        className="shrink-0 rounded bg-white/15 px-2 py-0.5 text-[10px] text-white backdrop-blur hover:bg-white/25"
                      >
                        {isZh ? '更换' : 'Replace'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void openAssetPicker('end')}
                    className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/15 text-slate-400 transition hover:border-blue-500/50 hover:bg-blue-500/5 hover:text-blue-300"
                  >
                    <ImagePlus className="h-5 w-5" />
                    <span className="text-xs font-medium">
                      {isZh ? '从项目资产库选择尾帧' : 'Select End Frame'}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {isZh ? '可选 · 用于首尾帧过渡控制' : 'Optional · End-state guidance'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Multi-Reference Assets Grid */}
            <div className="space-y-2 pt-2 border-t border-white/8">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-medium text-slate-200">
                    {isZh ? '多维参考图（角色 / 场景 / 道具 / 风格）' : 'Reference Images'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isZh
                      ? '按相对路径逻辑引用，支持绑定多张定妆照、场景与道具参考。'
                      : 'Logically linked via relative paths for consistent cast, set, and props.'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void openAssetPicker('reference')}
                  className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-blue-500/40 hover:bg-[#242a38]"
                >
                  <Plus className="h-3.5 w-3.5 text-blue-400" />
                  <span>{isZh ? '添加参考图' : 'Add Reference'}</span>
                </button>
              </div>

              {referenceAssets.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 bg-black/10 px-4 py-5 text-center text-[11px] text-slate-500">
                  {isZh
                    ? '尚未绑定额外参考图，点击右上角「添加参考图」从项目资产库挑选。'
                    : 'No extra reference images yet.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {referenceAssets.map((ref, idx) => {
                    const thumbUrl = buildAssetMediaUrl(
                      ref.relPath,
                      ref.source,
                      activeProject?.projectId ?? null
                    );
                    return (
                      <div
                        key={`${ref.sha256}-${idx}`}
                        className="flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#11141b]"
                      >
                        <div className="relative aspect-video bg-black/30">
                          {thumbUrl && (
                            <img
                              src={thumbUrl}
                              alt={ref.title}
                              className="h-full w-full object-cover"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setReferenceAssets((prev) => prev.filter((_, i) => i !== idx));
                              setDirty(true);
                            }}
                            title={isZh ? '移除参考图' : 'Remove Reference'}
                            className="absolute right-1.5 top-1.5 rounded-md bg-black/65 p-1 text-slate-300 transition hover:bg-rose-500/80 hover:text-white"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 p-2">
                          <span className="truncate text-[11px] font-medium text-slate-200">
                            {ref.title}
                          </span>
                          <SelectMenu
                            value={ref.role}
                            onChange={(val) => {
                              setReferenceAssets((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, role: val as ShotReferenceRole } : item
                                )
                              );
                              setDirty(true);
                            }}
                            align="right"
                            minMenuWidth={120}
                            triggerClassName="rounded border border-white/10 bg-[#1d222e] px-2 py-0.5 text-[10px] text-slate-300 hover:border-blue-500/50"
                            options={REF_ROLE_OPTIONS.map((r) => ({
                              value: r.value,
                              label: isZh ? r.zh : r.en,
                            }))}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Card 2: Prompts & Dialogue */}
          <section
            className="rounded-xl border p-4 space-y-4"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-blue-400" />
              <h2 className="text-xs font-semibold text-slate-100">
                {isZh ? '画面提示词与台词脚本' : 'Visual Prompts & Script'}
              </h2>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '正向画面提示词 (Prompt)' : 'Positive Prompt'}
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  setDirty(true);
                }}
                placeholder={
                  isZh
                    ? '描述主体动作、构图、光线氛围、材质细节与镜头运动...'
                    : 'Describe subject action, composition, lighting, and camera motion...'
                }
                className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '负向提示词 (Negative Prompt)' : 'Negative Prompt'}
              </label>
              <textarea
                rows={2}
                value={negativePrompt}
                onChange={(e) => {
                  setNegativePrompt(e.target.value);
                  setDirty(true);
                }}
                placeholder={
                  isZh
                    ? '排除不希望出现的元素，例如：画面畸变、多余手指、水印、文字、闪烁...'
                    : 'Elements to avoid: distortion, artifacts, watermark, flicker...'
                }
                className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  {isZh ? '对白 / 旁白' : 'Dialogue / VO'}
                </label>
                <textarea
                  rows={2}
                  value={dialogue}
                  onChange={(e) => {
                    setDialogue(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={isZh ? '角色台词或画外音...' : 'Spoken dialogue or voice-over...'}
                  className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  {isZh ? '音效 / 环境音备注' : 'SFX / Ambience Note'}
                </label>
                <textarea
                  rows={2}
                  value={audioNote}
                  onChange={(e) => {
                    setAudioNote(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={
                    isZh ? '例如：雨声渐强、远处警笛、低频电子配乐...' : 'e.g. Heavy rain, distant siren...'
                  }
                  className="w-full resize-y rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs leading-relaxed text-slate-200 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Card 3: Cast, Location & Props */}
          <section
            className="rounded-xl border p-4 space-y-3"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-blue-400" />
              <h2 className="text-xs font-semibold text-slate-100">
                {isZh ? '场记要素（角色 / 场景 / 道具）' : 'Cast, Location & Props'}
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  {isZh ? '出场角色（逗号分隔）' : 'Characters (comma separated)'}
                </label>
                <input
                  type="text"
                  value={characterNamesText}
                  onChange={(e) => {
                    setCharacterNamesText(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={isZh ? '例如：林夏, 陈默' : 'e.g. Iris, Chen'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-300">
                  {isZh ? '拍摄地点 / 场景名' : 'Location / Set'}
                </label>
                <input
                  type="text"
                  value={locationName}
                  onChange={(e) => {
                    setLocationName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={isZh ? '例如：京都雨夜街角' : 'e.g. Rainy alley corner'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                {isZh ? '服装与道具备注' : 'Wardrobe & Props Note'}
              </label>
              <input
                type="text"
                value={propNote}
                onChange={(e) => {
                  setPropNote(e.target.value);
                  setDirty(true);
                }}
                placeholder={
                  isZh ? '例如：黑色风衣、透明长柄伞、复古怀表...' : 'e.g. Black trench coat, transparent umbrella...'
                }
                className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
              />
            </div>
          </section>
        </div>

        {/* Right: Technical Camera & Engine Parameters Inspector */}
        <aside
          className="overflow-y-auto border-t p-4 space-y-5 lg:border-l lg:border-t-0"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {/* Camera & Cinematography */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
              <Camera className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '摄影与运镜参数' : 'CINEMATOGRAPHY'}</span>
            </div>

            <div className="space-y-3 rounded-xl border p-3.5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '景别' : 'Framing'}
                </label>
                <SelectMenu
                  value={framing}
                  onChange={(val) => {
                    setFraming(val);
                    setDirty(true);
                  }}
                  ariaLabel={isZh ? '景别' : 'Framing'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={FRAMING_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: isZh ? opt.zh : opt.en,
                    description: isZh && opt.code ? opt.code : undefined,
                  }))}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '机位角度' : 'Camera Angle'}
                </label>
                <SelectMenu
                  value={cameraAngle}
                  onChange={(val) => {
                    setCameraAngle(val);
                    setDirty(true);
                  }}
                  ariaLabel={isZh ? '机位角度' : 'Camera Angle'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={CAMERA_ANGLE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: isZh ? opt.zh : opt.en,
                  }))}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '运镜方式' : 'Camera Movement'}
                </label>
                <SelectMenu
                  value={cameraMove}
                  onChange={(val) => {
                    setCameraMove(val);
                    setDirty(true);
                  }}
                  ariaLabel={isZh ? '运镜方式' : 'Camera Movement'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={CAMERA_MOVE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: isZh ? opt.zh : opt.en,
                  }))}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '镜头焦段' : 'Focal Length'}
                </label>
                <SelectMenu
                  value={lensMm}
                  onChange={(val) => {
                    setLensMm(val);
                    setDirty(true);
                  }}
                  ariaLabel={isZh ? '镜头焦段' : 'Focal Length'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={LENS_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: isZh ? opt.zh : opt.en,
                  }))}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '光影与色调' : 'Lighting & Tone'}
                </label>
                <input
                  type="text"
                  value={lighting}
                  onChange={(e) => {
                    setLighting(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={isZh ? '例如：霓虹冷暖对比、柔光逆光...' : 'e.g. Neon wet night, soft backlight...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">{isZh ? '镜头时长（秒）' : 'Duration (sec)'}</span>
                  <div className="flex items-center gap-1">
                    {[3, 5, 8, 10].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => {
                          setDurationSec(String(sec));
                          setDirty(true);
                        }}
                        className={`mono rounded px-1.5 py-0.5 text-[10px] transition ${
                          Number(durationSec) === sec
                            ? 'bg-blue-600 text-white'
                            : 'bg-white/5 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={60}
                  step={0.5}
                  value={durationSec}
                  onChange={(e) => {
                    setDurationSec(e.target.value);
                    setDirty(true);
                  }}
                  className="mono w-full rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Generation Engine & Control */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400">
              <Sliders className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '生成引擎与控制参数' : 'ENGINE & CONTROLS'}</span>
            </div>

            <div className="space-y-3.5 rounded-xl border p-3.5" style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '目标拍摄引擎' : 'Target Engine'}
                </label>
                <SelectMenu
                  value={engine}
                  onChange={(val) => {
                    setEngine(val as 'auto' | 'minimax-h3' | 'tela' | 'comfyui');
                    setDirty(true);
                  }}
                  ariaLabel={isZh ? '目标拍摄引擎' : 'Target Engine'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                  options={ENGINE_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: isZh ? opt.zh : opt.en,
                  }))}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">{isZh ? '运动幅度' : 'Motion Strength'}</span>
                  <span className="mono font-medium text-blue-300">
                    {motionStrength.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={motionStrength}
                  onChange={(e) => {
                    setMotionStrength(Number(e.target.value));
                    setDirty(true);
                  }}
                  className="w-full accent-blue-500"
                />
                <div className="flex justify-between text-[10px] text-slate-500">
                  <span>{isZh ? '微动 / 稳定' : 'Subtle'}</span>
                  <span>{isZh ? '大幅动态' : 'Dynamic'}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    {isZh ? '提示词遵循度 (CFG)' : 'Prompt Guidance (CFG)'}
                  </span>
                  <span className="mono font-medium text-blue-300">{cfgScale.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={15}
                  step={0.5}
                  value={cfgScale}
                  onChange={(e) => {
                    setCfgScale(Number(e.target.value));
                    setDirty(true);
                  }}
                  className="w-full accent-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  {isZh ? '随机种子 (Seed，留空为随机)' : 'Seed (empty = random)'}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={seedText}
                    onChange={(e) => {
                      setSeedText(e.target.value);
                      setDirty(true);
                    }}
                    placeholder={isZh ? '自动随机' : 'Random'}
                    className="mono flex-1 rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSeedText(String(Math.floor(Math.random() * 2147483647)));
                      setDirty(true);
                    }}
                    title={isZh ? '生成随机种子' : 'Generate Random Seed'}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#11141b] text-slate-300 hover:border-blue-500/50 hover:text-blue-300"
                  >
                    <Dices className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Project Asset Image Picker Modal */}
      {pickerTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setPickerTarget(null)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {pickerTarget === 'start'
                    ? isZh
                      ? '选择首帧参考图'
                      : 'Select Start Frame'
                    : pickerTarget === 'end'
                      ? isZh
                        ? '选择尾帧参考图'
                        : 'Select End Frame'
                      : isZh
                        ? '选择镜头参考图'
                        : 'Select Reference Image'}
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {isZh
                    ? '从当前项目资产库（含全局逻辑引用）直接挑选，零文件复制。'
                    : 'Pick directly from Project Assets (including linked global assets).'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerTarget(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2 border-b border-white/8 px-5 py-2.5">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  autoFocus
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder={isZh ? '搜索图片名称、文件名或标签...' : 'Search image title or tag...'}
                  className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setPickerTarget(null);
                  setActiveRoute('project-assets');
                }}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-400" />
                <span>{isZh ? '去资产库导入' : 'Go to Assets'}</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {pickerLoading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {isZh ? '加载项目图片资产...' : 'Loading project images...'}
                </div>
              ) : filteredPickerAssets.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 py-12 text-center">
                  <ImagePlus className="h-6 w-6 text-slate-500" />
                  <div className="text-xs text-slate-300">
                    {isZh ? '项目资产库中暂无可选图片' : 'No images in Project Assets yet'}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {isZh
                      ? '请先前往「资产库」导入定妆照、空白场景或从全局素材库引用图片。'
                      : 'Import or link images in Project Assets first.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {filteredPickerAssets.map((asset) => {
                    const url = buildAssetMediaUrl(
                      asset.relPath,
                      asset.source,
                      activeProject?.projectId ?? null
                    );
                    const isAlreadySelected =
                      (pickerTarget === 'start' && startFrameRelPath === asset.relPath) ||
                      (pickerTarget === 'end' && endFrameRelPath === asset.relPath) ||
                      (pickerTarget === 'reference' &&
                        referenceAssets.some((r) => r.sha256 === asset.sha256));
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => handleSelectPickerAsset(asset)}
                        className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
                          isAlreadySelected
                            ? 'border-blue-500 ring-1 ring-blue-500/60'
                            : 'border-white/10 hover:border-blue-500/50'
                        }`}
                        style={{ background: 'var(--bg-card)' }}
                      >
                        <div className="relative aspect-video w-full overflow-hidden bg-black/30">
                          {url && (
                            <img
                              src={url}
                              alt={asset.title}
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                            />
                          )}
                          {isAlreadySelected && (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div className="p-2">
                          <div className="truncate text-[11px] font-medium text-slate-100">
                            {asset.title}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-slate-500">
                            {asset.fileName}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
