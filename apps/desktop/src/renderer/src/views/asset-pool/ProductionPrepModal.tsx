import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Layers,
  Link2,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Sparkles,
  UserRound,
} from 'lucide-react';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  computeAutoBindPlan,
  extractProductionAssetNeeds,
  matchProductionAssetNeeds,
  type ChapterRecord,
  type ProductionAssetKind,
  type ProductionAssetNeed,
  type ProductionPrepSummary,
  type ProjectAssetRecord,
  type ShotRecord,
} from '@airdirector/shared';
import { ModalDialog } from '../../components/ModalDialog';
import { useAppStore } from '../../stores/useAppStore';
import { toThumbUrl } from '../../utils/mediaUrl';
import type { AssetGenerationPresetRequest } from './AssetGenerationSidebar';

interface ProductionPrepModalProps {
  open: boolean;
  isZh: boolean;
  activeProjectId: string | null;
  onClose: () => void;
  onAssetsChanged: () => void;
  onLaunchGenerate: (preset: Omit<AssetGenerationPresetRequest, 'nonce'>) => void;
}

type KindFilter = 'all' | ProductionAssetKind;

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildAssetThumb(
  relPath: string,
  source: 'local' | 'global' | 'global_link',
  sha256: string,
  projectId: string | null
): string | null {
  if (source === 'global' || source === 'global_link') {
    return toThumbUrl(`airmedia://library/${encodeRelPath(relPath)}`, sha256);
  }
  if (!projectId) return null;
  return toThumbUrl(
    `airmedia://project/${encodeURIComponent(projectId)}/${encodeRelPath(relPath)}`,
    sha256
  );
}

export function ProductionPrepModal({
  open,
  isZh,
  activeProjectId,
  onClose,
  onAssetsChanged,
  onLaunchGenerate,
}: ProductionPrepModalProps): React.JSX.Element {
  const activeProject = useAppStore((s) => s.activeProject);
  const setChapters = useAppStore((s) => s.setChapters);
  const setShots = useAppStore((s) => s.setShots);
  const setGlobalToast = useAppStore((s) => s.setGlobalToast);

  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<ProductionPrepSummary | null>(null);
  const [chaptersCache, setChaptersCache] = useState<ChapterRecord[]>([]);
  const [shotsCache, setShotsCache] = useState<ShotRecord[]>([]);
  const [projectAssetsCache, setProjectAssetsCache] = useState<ProjectAssetRecord[]>([]);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [linkingKey, setLinkingKey] = useState<string | null>(null);
  const [autoBinding, setAutoBinding] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadBreakdown = useCallback(async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setLoading(true);
    setErrorText(null);
    try {
      const [scriptIndex, chapters, shots, projectAssetsRes, globalAssetsRes] = await Promise.all([
        bridge.getScriptIndex().catch(() => null),
        bridge.listChapters(),
        bridge.listAllShots(),
        bridge.queryProjectAssets({}),
        bridge.queryGlobalAssets({}),
      ]);

      const scriptTexts: Array<{ code: string; title: string; scriptText: string }> = [];
      if (scriptIndex) {
        const contents = await Promise.all(
          scriptIndex.units.map((u) =>
            bridge
              .readScriptUnit(u.id)
              .then((c) => ({ code: u.code, title: u.title, scriptText: c.scriptText }))
              .catch(() => ({ code: u.code, title: u.title, scriptText: '' }))
          )
        );
        for (const item of contents) {
          if (item.scriptText.trim()) scriptTexts.push(item);
        }
      }

      const needs = extractProductionAssetNeeds({
        scriptTexts,
        chapters,
        shots,
        bible: scriptIndex?.bible ?? null,
        preset: activeProject?.preset ?? 'film',
      });
      const matched = matchProductionAssetNeeds(
        needs,
        projectAssetsRes.assets,
        globalAssetsRes.assets
      );

      setChaptersCache(chapters);
      setShotsCache(shots);
      setProjectAssetsCache(projectAssetsRes.assets);
      setSummary(matched);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeProject?.preset]);

  useEffect(() => {
    if (!open) return;
    void loadBreakdown();
  }, [open, loadBreakdown]);

  const filteredItems = useMemo(() => {
    const items = summary?.items ?? [];
    if (kindFilter === 'all') return items;
    return items.filter((item) => item.kind === kindFilter);
  }, [summary, kindFilter]);

  const handleLinkFromGlobal = async (item: ProductionAssetNeed): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !item.matchedGlobalAsset) return;
    setLinkingKey(item.key);
    setErrorText(null);
    try {
      await bridge.linkGlobalAssetToProject({ sha256: item.matchedGlobalAsset.sha256 });
      onAssetsChanged();
      await loadBreakdown();
      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已从公共库逻辑引用「${item.matchedGlobalAsset.title}」到本项目`
          : `Linked "${item.matchedGlobalAsset.title}" from Shared Library.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setLinkingKey(null);
    }
  };

  const handleAutoBindAll = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setAutoBinding(true);
    setErrorText(null);
    try {
      const plan = computeAutoBindPlan({
        chapters: chaptersCache,
        shots: shotsCache,
        projectAssets: projectAssetsCache,
      });

      if (plan.totalAddedRefs === 0) {
        setGlobalToast({
          tone: 'ok',
          text: isZh
            ? '所有已就绪资产均已绑定至对应场景与镜头，无新增项。'
            : 'All ready assets are already bound to matching scenes and shots.',
        });
        return;
      }

      for (const chUpd of plan.chapterUpdates) {
        const ch = chaptersCache.find((c) => c.id === chUpd.chapterId);
        const existingPack = ch?.storyline?.anchorPack;
        await bridge.updateChapterAnchorPack(chUpd.chapterId, {
          defaultReferences: chUpd.defaultReferences,
          opticalStyleSuffix:
            existingPack?.opticalStyleSuffix ?? DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
          blenderStage: existingPack?.blenderStage,
          lockedAt: existingPack?.lockedAt ?? null,
        });
      }

      for (const shotUpd of plan.shotUpdates) {
        await bridge.updateShotBrief(shotUpd.shotId, {
          referenceAssets: shotUpd.referenceAssets,
        });
      }

      const [nextChapters, nextShots] = await Promise.all([
        bridge.listChapters(),
        bridge.listAllShots(),
      ]);
      setChapters(nextChapters);
      setShots(nextShots);
      setChaptersCache(nextChapters);
      setShotsCache(nextShots);

      setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `自动绑定完成：更新 ${plan.chapterUpdates.length} 个场景锚点包与 ${plan.shotUpdates.length} 个镜头（共新增 ${plan.totalAddedRefs} 条资产引用）`
          : `Auto-bound ${plan.totalAddedRefs} asset refs across ${plan.chapterUpdates.length} scenes and ${plan.shotUpdates.length} shots.`,
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setAutoBinding(false);
    }
  };

  const handleGenerateMissing = (item: ProductionAssetNeed): void => {
    onLaunchGenerate({
      targetCategory: item.targetCategory,
      prompt: item.suggestedPrompt,
      aspectRatio: '16:9',
    });
    onClose();
  };

  const kindMeta: Record<
    ProductionAssetKind,
    { zh: string; en: string; icon: typeof UserRound; badgeClass: string }
  > = {
    character: {
      zh: '人物定妆',
      en: 'Character',
      icon: UserRound,
      badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    },
    location: {
      zh: '场地空景',
      en: 'Location',
      icon: MapPin,
      badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    },
    prop: {
      zh: '关键道具',
      en: 'Prop',
      icon: Package,
      badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    },
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      closeLabel={isZh ? '关闭' : 'Close'}
      panelClassName="max-w-4xl"
      icon={
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
          <ClipboardCheck className="h-4 w-4" />
        </span>
      }
      title={isZh ? '拍摄筹备清单 · 剧本资产缺口与自动绑定' : 'Production Prep Checklist'}
      bodyClassName="flex max-h-[78vh] flex-col overflow-hidden p-0"
    >
      {/* Summary & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#10141d] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-md bg-white/8 px-2 py-1 text-slate-200">
            {isZh ? `共提取 ${summary?.total ?? 0} 项` : `${summary?.total ?? 0} Needed`}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-1 text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {isZh ? `已就绪 ${summary?.readyCount ?? 0}` : `${summary?.readyCount ?? 0} Ready`}
          </span>
          {(summary?.globalAvailableCount ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-1 text-sky-300">
              <Link2 className="h-3.5 w-3.5" />
              {isZh
                ? `公共库可复用 ${summary?.globalAvailableCount ?? 0}`
                : `${summary?.globalAvailableCount ?? 0} In Shared Library`}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            {isZh ? `待筹备 ${summary?.missingCount ?? 0}` : `${summary?.missingCount ?? 0} Missing`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBreakdown()}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#171c27] px-2.5 py-1.5 text-xs text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isZh ? '重新扫描' : 'Rescan'}</span>
          </button>
          <button
            type="button"
            disabled={autoBinding || loading || (summary?.readyCount ?? 0) === 0}
            onClick={() => void handleAutoBindAll()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            {autoBinding ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Layers className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh ? '一键自动绑定至分镜与场景' : 'Auto-Bind to Scenes & Shots'}
            </span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/8 px-4 py-2 text-xs">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'all', zh: '全部', en: 'All' },
              { id: 'character', zh: '人物定妆', en: 'Characters' },
              { id: 'location', zh: '场地空景', en: 'Locations' },
              { id: 'prop', zh: '关键道具', en: 'Props' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setKindFilter(tab.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                kindFilter === tab.id
                  ? 'bg-blue-600/25 text-blue-200'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {isZh ? tab.zh : tab.en}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-500">
          {isZh
            ? '自动扫描 ADSP 剧本 + 分镜镜头中的人物、场地、道具，按名称与项目资产库匹配'
            : 'Scans ADSP scripts & storyboard shots for characters, locations, and props'}
        </span>
      </div>

      {errorText && (
        <div className="mx-5 mt-3 flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorText}</span>
        </div>
      )}

      {/* Asset Needs List */}
      <div className="flex-1 overflow-y-auto p-3.5">
        {loading ? (
          <div className="flex h-48 items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            <span>{isZh ? '正在扫描剧本与分镜所需资产...' : 'Scanning scripts and storyboard...'}</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center gap-1.5 text-center text-xs text-slate-400">
            <ClipboardCheck className="h-7 w-7 text-slate-600" />
            <p>
              {isZh
                ? '暂未在当前剧本或分镜中检测到待筹备的人物、场地或道具。'
                : 'No characters, locations, or props detected in current scripts or shots.'}
            </p>
            <p className="text-[11px] text-slate-500">
              {isZh
                ? '请先在「创作」页完成转成剧本，或在「分镜」页生成镜头后再来扫描。'
                : 'Convert your story to an ADSP script or generate storyboard shots first.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredItems.map((item) => {
              const meta = kindMeta[item.kind];
              const Icon = meta.icon;
              const thumbUrl = item.matchedProjectAsset
                ? buildAssetThumb(
                    item.matchedProjectAsset.relPath,
                    item.matchedProjectAsset.source,
                    item.matchedProjectAsset.sha256,
                    activeProjectId
                  )
                : item.matchedGlobalAsset
                  ? buildAssetThumb(
                      item.matchedGlobalAsset.relPath,
                      'global',
                      item.matchedGlobalAsset.sha256,
                      activeProjectId
                    )
                  : null;

              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-4 rounded-lg border border-white/10 bg-[#121620] px-3.5 py-3 transition hover:border-white/15"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {/* Preview thumbnail or placeholder */}
                    <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#0b0e15]">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={item.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Icon className="h-5 w-5 text-slate-600" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-slate-100">
                          {item.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${meta.badgeClass}`}
                        >
                          <Icon className="h-2.5 w-2.5" />
                          {isZh ? meta.zh : meta.en}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {isZh
                            ? `${item.sceneRefs.length} 个场次${item.shotCount > 0 ? ` · ${item.shotCount} 个镜头` : ''}`
                            : `${item.sceneRefs.length} scene(s)${item.shotCount > 0 ? ` · ${item.shotCount} shot(s)` : ''}`}
                        </span>
                      </div>
                      {item.contextNotes.length > 0 && (
                        <p className="truncate text-[11px] text-slate-400">
                          {item.contextNotes.slice(0, 2).join(' · ')}
                        </p>
                      )}
                      {item.matchedProjectAsset && (
                        <p className="truncate text-[10px] text-emerald-400/90">
                          {isZh
                            ? `已匹配项目资产：${item.matchedProjectAsset.title}`
                            : `Matched project asset: ${item.matchedProjectAsset.title}`}
                        </p>
                      )}
                      {!item.matchedProjectAsset && item.matchedGlobalAsset && (
                        <p className="truncate text-[10px] text-sky-400/90">
                          {isZh
                            ? `公共库已有同名素材：${item.matchedGlobalAsset.title}（可零拷贝引用）`
                            : `Found in Shared Library: ${item.matchedGlobalAsset.title}`}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right Status / Action */}
                  <div className="flex shrink-0 items-center gap-2">
                    {item.status === 'ready' ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {isZh ? '已就绪' : 'Ready'}
                      </span>
                    ) : item.status === 'global_available' ? (
                      <>
                        <button
                          type="button"
                          disabled={linkingKey === item.key}
                          onClick={() => void handleLinkFromGlobal(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                        >
                          {linkingKey === item.key ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Link2 className="h-3 w-3" />
                          )}
                          <span>{isZh ? '引用至本项目' : 'Link to Project'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleGenerateMissing(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#171c27] px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-white/20 hover:text-white"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>{isZh ? '新生成' : 'Generate'}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleGenerateMissing(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-3 py-1.5 text-[11px] font-medium text-blue-200 transition hover:bg-blue-500/25"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>{isZh ? '去生成' : 'Generate'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalDialog>
  );
}
