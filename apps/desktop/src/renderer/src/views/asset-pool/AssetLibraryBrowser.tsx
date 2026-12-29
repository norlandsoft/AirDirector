import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  AudioWaveform,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  ClipboardCheck,
  Download,
  FileText,
  Film,
  FolderOpen,
  FolderSearch,
  Hash,
  Image as ImageIcon,
  LayoutGrid,
  Library,
  Link2,
  List,
  MapPin,
  Package,
  Palette,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Shirt,
  Sparkles,
  Tag,
  Trash2,
  Unlink,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import type {
  AssetConceptMetadata,
  AssetIntegrityState,
  AssetMediaFormat,
  AssetSortBy,
  AssetTagCount,
  GlobalAssetCategory,
  GlobalAssetRecord,
  ImportAssetsResult,
  ProjectAssetCategory,
  ProjectAssetRecord,
  RelinkOfflineResult,
  Venue3DAssetMetadata,
  VerifyChecksumsResult,
} from '@airdirector/shared';
import {
  buildConceptToFinalDerivePrompt,
  is3DModelAsset,
  mapProjectToGlobalCategory,
  parseAssetConceptMeta,
  parseVenue3DMetadata,
} from '@airdirector/shared';
import {
  HeroActionButton,
  PageHeroHeader,
} from '../../components/PageHeroHeader';
import { SelectMenu } from '../../components/SelectMenu';
import { FloatingToast } from '../../components/FloatingToast';
import { ModalDialog } from '../../components/ModalDialog';
import { CollapsedSidebarRail, SidebarCollapseButton } from '../../components/SidebarToggle';
import { useAppStore } from '../../stores/useAppStore';
import { toThumbUrl } from '../../utils/mediaUrl';
import {
  AssetGenerationSidebar,
  type AssetGenerationPresetRequest,
  type SidebarReferenceItem,
} from './AssetGenerationSidebar';
import { ProductionPrepModal } from './ProductionPrepModal';
import { TagManagerModal, type TagChangeEvent } from './TagManagerModal';
import { Venue3DViewer } from './Venue3DViewer';

export interface CategoryOption {
  id: string;
  zh: string;
  en: string;
  icon: typeof UserRound;
}

export const GLOBAL_CATEGORIES: CategoryOption[] = [
  { id: 'characters', zh: '演员与角色', en: 'Actors & Characters', icon: UserRound },
  { id: 'wardrobe', zh: '服装造型', en: 'Wardrobe', icon: Shirt },
  { id: 'props', zh: '道具物件', en: 'Props', icon: Package },
  { id: 'locations', zh: '场地与场景', en: 'Locations & Sets', icon: MapPin },
  { id: 'godot_rigs', zh: '场地模型', en: '3D Venue Models', icon: Box },
  { id: 'luts', zh: '调色查找表', en: 'LUTs & Grading', icon: Palette },
  { id: 'audio', zh: '音效与配乐', en: 'Sound & BGM', icon: AudioWaveform },
  { id: 'broll_archive', zh: '精选空镜库', en: 'B-Roll Archive', icon: Film },
  { id: 'palettes', zh: '名导色卡库', en: 'Style Palettes', icon: Sparkles },
  { id: 'skills', zh: '技能与知识库', en: 'Skills & Knowledge', icon: FileText },
];

export const PROJECT_CATEGORIES: CategoryOption[] = [
  { id: 'makeup', zh: '定妆照', en: 'Costume & Makeup', icon: UserRound },
  { id: 'props_wardrobe', zh: '服装与道具', en: 'Wardrobe & Props', icon: Shirt },
  { id: 'blank_scenes', zh: '空白场景', en: 'Blank Scenes', icon: MapPin },
  { id: 'camera_designs', zh: '场地模型', en: '3D Venue Models', icon: Box },
  { id: 'audio_inputs', zh: '音频输入', en: 'Audio Inputs', icon: AudioWaveform },
  { id: 'other', zh: '其他输入', en: 'Other Inputs', icon: Package },
];

interface NormalizedAsset {
  key: string;
  scope: 'global' | 'project';
  source: 'global' | 'local' | 'global_link';
  sha256: string;
  category: string;
  globalCategory: GlobalAssetCategory | null;
  title: string;
  fileName: string;
  relPath: string;
  fileSizeBytes: number;
  mimeType: string;
  metadataJson: string;
  conceptMeta: AssetConceptMetadata | null;
  venue3dMeta: Venue3DAssetMetadata | null;
  integrityState: AssetIntegrityState;
  tags: string[];
  updatedAt: string;
  projectRefs?: GlobalAssetRecord['projectRefs'];
  linkId?: string | null;
  projectAssetId?: string;
}

type ViewLayout = 'grid' | 'list';
type ProjectSourceFilter = 'all' | 'local' | 'global_link';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function encodeRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildMediaUrl(asset: NormalizedAsset, activeProjectId: string | null): string | null {
  if (asset.source === 'global' || asset.source === 'global_link') {
    return `airmedia://library/${encodeRelPath(asset.relPath)}`;
  }
  if (asset.source === 'local' && activeProjectId) {
    return `airmedia://project/${encodeURIComponent(activeProjectId)}/${encodeRelPath(asset.relPath)}`;
  }
  return null;
}

function buildThumbUrl(asset: NormalizedAsset, activeProjectId: string | null): string | null {
  return toThumbUrl(buildMediaUrl(asset, activeProjectId), asset.sha256);
}

function parseTagInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,，、;；]+/)
        .map((t) => t.replace(/^#+/, '').trim().toLowerCase())
        .filter(Boolean)
    )
  );
}

interface AssetLibraryBrowserProps {
  scope: 'global' | 'project';
}

export function AssetLibraryBrowser({ scope }: AssetLibraryBrowserProps): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const activeProject = useAppStore((s) => s.activeProject);
  const setActiveRoute = useAppStore((s) => s.setActiveRoute);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const isZh = language === 'zh';

  const categories = scope === 'global' ? GLOBAL_CATEGORIES : PROJECT_CATEGORIES;
  const generationCategories = useMemo(
    () =>
      scope === 'project'
        ? PROJECT_CATEGORIES.filter((c) => c.id !== 'other')
        : GLOBAL_CATEGORIES,
    [scope]
  );

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState<ProjectSourceFilter>('all');
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState<AssetMediaFormat>('all');
  const [sortBy, setSortBy] = useState<AssetSortBy>('updated_at');
  const [viewLayout, setViewLayout] = useState<ViewLayout>('grid');

  const [assets, setAssets] = useState<NormalizedAsset[]>([]);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [tagCounts, setTagCounts] = useState<AssetTagCount[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [localCount, setLocalCount] = useState(0);
  const [linkedCount, setLinkedCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<string[]>([]);
  const [importCategory, setImportCategory] = useState<string>(categories[0].id);
  const [importTagsText, setImportTagsText] = useState('');
  const [importing, setImporting] = useState(false);

  // Asset generation sidebar state
  const [genSidebarOpen, setGenSidebarOpen] = useState(false);
  const [genReferences, setGenReferences] = useState<SidebarReferenceItem[]>([]);
  const [genPresetRequest, setGenPresetRequest] = useState<AssetGenerationPresetRequest | null>(
    null
  );
  const [prepModalOpen, setPrepModalOpen] = useState(false);
  const preferredProjectAssetCategory = useAppStore((s) => s.preferredProjectAssetCategory);
  const setPreferredProjectAssetCategory = useAppStore((s) => s.setPreferredProjectAssetCategory);

  useEffect(() => {
    if (scope === 'project' && preferredProjectAssetCategory) {
      setSelectedCategory(preferredProjectAssetCategory);
      setPreferredProjectAssetCategory(null);
    }
  }, [scope, preferredProjectAssetCategory, setPreferredProjectAssetCategory]);

  // Tag manager dialog state
  const [tagManagerOpen, setTagManagerOpen] = useState(false);

  // Fullscreen preview lightbox state
  const [previewAsset, setPreviewAsset] = useState<NormalizedAsset | null>(null);

  // Detail modal state
  const [selectedAsset, setSelectedAsset] = useState<NormalizedAsset | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);

  const loadAssets = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setLoading(true);
    try {
      const query = {
        ...(selectedCategory !== 'all' ? { category: selectedCategory } : {}),
        ...(selectedTags.length > 0 ? { tags: selectedTags } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(format !== 'all' ? { format } : {}),
        sortBy,
      };

      if (scope === 'global') {
        const res = await bridge.queryGlobalAssets(query);
        const normalized: NormalizedAsset[] = res.assets.map((a: GlobalAssetRecord) => ({
          key: a.sha256,
          scope: 'global',
          source: 'global',
          sha256: a.sha256,
          category: a.category,
          globalCategory: a.category,
          title: a.title,
          fileName: a.fileName,
          relPath: a.relPath,
          fileSizeBytes: a.fileSizeBytes,
          mimeType: a.mimeType,
          metadataJson: a.metadataJson,
          conceptMeta: parseAssetConceptMeta(a.metadataJson, a.tags),
          venue3dMeta: parseVenue3DMetadata(a.metadataJson),
          integrityState: a.integrityState,
          tags: a.tags,
          updatedAt: a.updatedAt,
          projectRefs: a.projectRefs,
        }));
        setAssets(normalized);
        setCategoryCounts(res.categoryCounts);
        setTagCounts(res.tagCounts);
        setTotalCount(res.totalCount);
      } else {
        const res = await bridge.queryProjectAssets(query);
        const normalized: NormalizedAsset[] = res.assets.map((a: ProjectAssetRecord) => ({
          key: a.id,
          scope: 'project',
          source: a.source,
          sha256: a.sha256,
          category: a.category,
          globalCategory: a.globalCategory,
          title: a.title,
          fileName: a.fileName,
          relPath: a.relPath,
          fileSizeBytes: a.fileSizeBytes,
          mimeType: a.mimeType,
          metadataJson: a.metadataJson,
          conceptMeta: parseAssetConceptMeta(a.metadataJson, a.tags),
          venue3dMeta: parseVenue3DMetadata(a.metadataJson),
          integrityState: a.integrityState,
          tags: a.tags,
          updatedAt: a.updatedAt,
          linkId: a.linkId,
          projectAssetId: a.source === 'local' ? a.id : undefined,
        }));
        setAssets(normalized);
        setCategoryCounts(res.categoryCounts);
        setTagCounts(res.tagCounts);
        setTotalCount(res.totalCount);
        setLocalCount(res.localCount);
        setLinkedCount(res.linkedCount);
      }
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, [scope, selectedCategory, selectedTags, search, format, sortBy]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets, activeProject?.projectId]);

  useEffect(() => {
    const bridge = window.airDirector;
    if (!bridge) return;
    return bridge.onProjectMutated(() => {
      void loadAssets();
    });
  }, [loadAssets]);

  const visibleAssets = useMemo(() => {
    if (scope !== 'project' || sourceFilter === 'all') return assets;
    return assets.filter((a) => a.source === sourceFilter);
  }, [assets, scope, sourceFilter]);

  const handleAddAssetAsReference = (asset: NormalizedAsset): void => {
    const kind: 'global' | 'project' = asset.source === 'local' ? 'project' : 'global';
    const id = `${kind}:${asset.relPath}`;
    setGenReferences((prev) => {
      if (prev.length >= 6) {
        setStatusBanner({
          tone: 'warn',
          text: isZh ? '最多支持添加 6 张参考图。' : 'Up to 6 reference images supported.',
        });
        return prev;
      }
      if (prev.some((r) => r.id === id)) return prev;
      return [
        ...prev,
        {
          id,
          kind,
          relPath: asset.relPath,
          title: asset.title,
          fileName: asset.fileName,
          thumbUrl: buildThumbUrl(asset, activeProject?.projectId ?? null),
        },
      ];
    });
  };

  const previewIndex = useMemo(
    () => (previewAsset ? visibleAssets.findIndex((a) => a.key === previewAsset.key) : -1),
    [previewAsset, visibleAssets]
  );

  // Keyboard navigation for fullscreen preview lightbox (Esc / Left / Right)
  useEffect(() => {
    if (!previewAsset) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      const targetTag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (targetTag === 'input' || targetTag === 'textarea' || targetTag === 'select') {
        if (e.key === 'Escape') {
          (e.target as HTMLElement).blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setPreviewAsset(null);
      } else if (e.key === 'ArrowLeft' && previewIndex > 0) {
        e.preventDefault();
        setPreviewAsset(visibleAssets[previewIndex - 1] ?? null);
      } else if (
        e.key === 'ArrowRight' &&
        previewIndex >= 0 &&
        previewIndex < visibleAssets.length - 1
      ) {
        e.preventDefault();
        setPreviewAsset(visibleAssets[previewIndex + 1] ?? null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewAsset, previewIndex, visibleAssets]);

  const toggleTagFilter = (tag: string): void => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const openImportModal = (): void => {
    setImportFiles([]);
    setImportCategory(selectedCategory !== 'all' ? selectedCategory : categories[0].id);
    setImportTagsText(selectedTags.join(', '));
    setImportOpen(true);
  };

  const handlePickImportFiles = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const picked = await bridge.selectFiles();
    if (picked.length > 0) {
      setImportFiles((prev) => Array.from(new Set([...prev, ...picked])));
    }
  };

  const handleSubmitImport = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || importFiles.length === 0) return;
    setImporting(true);
    try {
      const tags = parseTagInput(importTagsText);
      let res: ImportAssetsResult;
      if (scope === 'global') {
        res = await bridge.importGlobalAssets({
          filePaths: importFiles,
          category: importCategory as GlobalAssetCategory,
          tags,
        });
      } else {
        res = await bridge.importProjectAssets({
          filePaths: importFiles,
          category: importCategory as ProjectAssetCategory,
          tags,
        });
      }
      setImportOpen(false);
      const firstError = res.errors[0] ? ` (${res.errors[0]})` : '';
      setStatusBanner({
        tone: res.errors.length > 0 ? 'warn' : 'ok',
        text: isZh
          ? `导入完成：新增 ${res.imported} 项，SHA-256 去重复用 ${res.deduplicated} 项${res.skipped > 0 ? `，跳过 ${res.skipped} 项` : ''}。${firstError}`
          : `Imported ${res.imported}, deduplicated ${res.deduplicated}${res.skipped > 0 ? `, skipped ${res.skipped}` : ''}.${firstError}`,
      });
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setImporting(false);
    }
  };

  const handleVerifyChecksums = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    try {
      const res: VerifyChecksumsResult =
        scope === 'global'
          ? await bridge.verifyGlobalChecksums()
          : await bridge.verifyProjectAssetChecksums();
      setStatusBanner({
        tone: res.missing > 0 || res.corrupted > 0 ? 'warn' : 'ok',
        text: isZh
          ? `哈希校验完成：共 ${res.total} 项，完好 ${res.ok}，缺失 ${res.missing}，损坏 ${res.corrupted}。`
          : `Checksums verified: ${res.ok}/${res.total} OK, ${res.missing} missing, ${res.corrupted} corrupted.`,
      });
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRelinkOffline = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const dir = await bridge.selectDirectory();
    if (!dir) return;
    try {
      const res: RelinkOfflineResult =
        scope === 'global'
          ? await bridge.relinkGlobalOffline(dir)
          : await bridge.relinkProjectAssetsOffline(dir);
      setStatusBanner({
        tone: res.stillMissing > 0 ? 'warn' : 'ok',
        text: isZh
          ? `离线重绑完成：扫描 ${res.scannedFiles} 个文件，按 SHA-256 重绑 ${res.relinked} 项，仍缺失 ${res.stillMissing} 项。`
          : `Relinked ${res.relinked} assets (scanned ${res.scannedFiles} files, ${res.stillMissing} still missing).`,
      });
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleLinkToProject = async (asset: NormalizedAsset): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    if (!activeProject) {
      setStatusBanner({
        tone: 'warn',
        text: isZh ? '请先打开一个项目，再将全局素材逻辑引用到该项目。' : 'Open a project first to link assets.',
      });
      return;
    }
    try {
      const created = await bridge.linkGlobalAssetToProject({ sha256: asset.sha256 });
      setStatusBanner({
        tone: 'ok',
        text: created
          ? isZh
            ? `已将「${asset.title}」以逻辑引用挂载至项目「${activeProject.title}」（零物理复制）。`
            : `Linked "${asset.title}" to "${activeProject.title}" (zero-copy).`
          : isZh
            ? `「${asset.title}」已在当前项目「${activeProject.title}」的引用清单中。`
            : `"${asset.title}" is already linked in "${activeProject.title}".`,
      });
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleUnlinkFromProject = async (linkId: string, title: string): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    await bridge.unlinkProjectAsset(linkId);
    setStatusBanner({
      tone: 'ok',
      text: isZh ? `已取消引用「${title}」（全局素材库原文件不受影响）。` : `Unlinked "${title}".`,
    });
    if (selectedAsset?.linkId === linkId) {
      setSelectedAsset(null);
    }
    await loadAssets();
  };

  const handlePromoteToGlobal = async (asset: NormalizedAsset): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !asset.projectAssetId) return;
    try {
      const targetCategory = mapProjectToGlobalCategory(asset.category as ProjectAssetCategory);
      await bridge.promoteProjectAssetToLibrary({
        assetId: asset.projectAssetId,
        targetCategory,
        extraTags: [],
      });
      setStatusBanner({
        tone: 'ok',
        text: isZh
          ? `已将「${asset.title}」沉淀到全局素材库，可供其他项目复用。`
          : `Promoted "${asset.title}" to Global Asset Library.`,
      });
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const openDetailModal = (asset: NormalizedAsset): void => {
    setSelectedAsset(asset);
    setEditTitle(asset.title);
    setEditCategory(asset.category);
    setEditTags([...asset.tags]);
    setNewTagInput('');
  };

  const handleAddDetailTag = (): void => {
    const parsed = parseTagInput(newTagInput);
    if (parsed.length === 0) return;
    setEditTags((prev) => Array.from(new Set([...prev, ...parsed])));
    setNewTagInput('');
  };

  const handleSaveDetail = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge || !selectedAsset) return;
    setSavingDetail(true);
    try {
      if (selectedAsset.source === 'global') {
        await bridge.updateGlobalAsset({
          sha256: selectedAsset.sha256,
          title: editTitle.trim() || selectedAsset.title,
          category: editCategory as GlobalAssetCategory,
          tags: editTags,
        });
      } else if (selectedAsset.source === 'local' && selectedAsset.projectAssetId) {
        await bridge.updateProjectAsset({
          id: selectedAsset.projectAssetId,
          title: editTitle.trim() || selectedAsset.title,
          category: editCategory as ProjectAssetCategory,
          tags: editTags,
        });
      }
      setSelectedAsset(null);
      await loadAssets();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingDetail(false);
    }
  };

  const handleDeleteAsset = async (asset: NormalizedAsset, deleteFile: boolean): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    if (asset.source === 'global') {
      await bridge.deleteGlobalAsset(asset.sha256, deleteFile);
    } else if (asset.source === 'local' && asset.projectAssetId) {
      await bridge.deleteProjectAsset(asset.projectAssetId, deleteFile);
    }
    setSelectedAsset(null);
    setStatusBanner({
      tone: 'ok',
      text: isZh ? `已移除「${asset.title}」。` : `Removed "${asset.title}".`,
    });
    await loadAssets();
  };

  const handleRevealFile = async (asset: NormalizedAsset): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    if (asset.source === 'global' || asset.source === 'global_link') {
      await bridge.revealGlobalAssetFile(asset.relPath);
    } else {
      await bridge.revealProjectAssetFile(asset.relPath);
    }
  };

  const handleDownloadFile = async (asset: NormalizedAsset): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    const res = await bridge.downloadAssetFile({
      scope: asset.source === 'global' || asset.source === 'global_link' ? 'global' : 'project',
      relPath: asset.relPath,
      suggestedFileName: asset.fileName,
    });
    if (res.saved) {
      useAppStore.getState().setGlobalToast({
        tone: 'ok',
        text: isZh
          ? `已保存到：${res.filePath ?? asset.fileName}`
          : `Saved to: ${res.filePath ?? asset.fileName}`,
      });
    } else if (res.error) {
      useAppStore.getState().setGlobalToast({
        tone: 'err',
        text: res.error,
      });
    }
  };

  const activeCategoryLabel = useMemo(() => {
    if (selectedCategory === 'all') {
      return isZh ? '全部资产' : 'All Assets';
    }
    const found = categories.find((c) => c.id === selectedCategory);
    return found ? (isZh ? found.zh : found.en) : selectedCategory;
  }, [categories, isZh, selectedCategory]);

  const gridClassName = 'grid gap-3 grid-cols-[repeat(auto-fill,minmax(280px,1fr))]';

  const sidebarTitle =
    scope === 'global'
      ? isZh
        ? '全局素材分类'
        : 'GLOBAL BINS'
      : isZh
        ? '项目资产分类'
        : 'ASSET BINS';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeroHeader
        themeKey={scope === 'global' ? 'library' : 'assets'}
        icon={<Library className="h-4.5 w-4.5" />}
        title={
          scope === 'global'
            ? isZh
              ? '公共素材库'
              : 'Shared Library'
            : isZh
              ? '资产'
              : 'Assets'
        }
        subtitle={activeCategoryLabel}
        actions={
          <>
            <HeroActionButton onClick={() => void handleVerifyChecksums()}>
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>{isZh ? '哈希校验' : 'Verify Checksums'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={() => void handleRelinkOffline()}>
              <FolderSearch className="h-3.5 w-3.5 text-amber-400" />
              <span>{isZh ? '离线重绑' : 'Relink Offline'}</span>
            </HeroActionButton>
            <HeroActionButton onClick={openImportModal}>
              <Upload className="h-3.5 w-3.5 text-blue-400" />
              <span>{isZh ? '导入' : 'Import'}</span>
            </HeroActionButton>
            {scope === 'project' && (
              <HeroActionButton
                onClick={() => setActiveRoute('asset-pool')}
                title={isZh ? '从全局素材库引用素材' : 'Link from Global Library'}
              >
                <Library className="h-3.5 w-3.5 text-indigo-400" />
                <span>{isZh ? '全局素材引用' : 'Link Global'}</span>
              </HeroActionButton>
            )}
            {scope === 'project' && (
              <HeroActionButton onClick={() => setPrepModalOpen(true)}>
                <ClipboardCheck className="h-3.5 w-3.5 text-sky-400" />
                <span>{isZh ? '筹备清单' : 'Prep Checklist'}</span>
              </HeroActionButton>
            )}
            <HeroActionButton
              variant="primary"
              onClick={() => setGenSidebarOpen((open) => !open)}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isZh ? '生成' : 'Generate'}</span>
            </HeroActionButton>
          </>
        }
      />

      {/* Main Split Body: Left Sidebar + Right Asset Grid */}
      <div className="flex flex-1 min-h-0">
      {/* Left Sidebar: Categories + Smart Tags */}
      {sidebarCollapsed ? (
        <CollapsedSidebarRail
          onExpand={toggleSidebar}
          title={sidebarTitle}
          isZh={isZh}
        />
      ) : (
      <aside
        className="flex w-60 shrink-0 min-h-0 flex-col border-r"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="flex h-11 shrink-0 items-center justify-between border-b px-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            {sidebarTitle}
          </span>
          <SidebarCollapseButton onCollapse={toggleSidebar} isZh={isZh} />
        </div>

        <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden p-2.5">
        {scope === 'global' && (
          <button
            type="button"
            onClick={() => setActiveRoute(activeProject ? 'project-assets' : 'workbench')}
            className="flex w-full shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-[#242a38]"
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
        )}

        {/* Categories */}
        <div className="shrink-0 max-h-[52%] overflow-y-auto space-y-1 pr-0.5">

          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
              selectedCategory === 'all'
                ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                : 'text-slate-300 hover:bg-white/5 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <LayoutGrid className="h-3.5 w-3.5 shrink-0 opacity-80" />
              <span className="truncate">{isZh ? '全部资产' : 'All Assets'}</span>
            </span>
            <span className="mono rounded-full bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-400">
              {totalCount}
            </span>
          </button>

          {categories.map((cat) => {
            const Icon = cat.icon;
            const count = categoryCounts[cat.id] ?? 0;
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  active
                    ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                    : 'text-slate-300 hover:bg-white/5 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <span className="truncate">{isZh ? cat.zh : cat.en}</span>
                </span>
                <span className="mono rounded-full bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-400">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Smart Tags */}
        <div className="flex flex-1 min-h-0 flex-col gap-1.5 pt-2 border-t border-white/8">
          <div className="flex shrink-0 items-center justify-between gap-1 px-2">
            <span className="truncate text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {isZh ? '智能标签 SMART TAGS' : 'SMART TAGS'}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTags([])}
                  className="text-[10px] text-blue-400 hover:underline"
                >
                  {isZh ? '清空' : 'Clear'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setTagManagerOpen(true)}
                title={isZh ? '集中维护标签（新增/重命名/删除）' : 'Manage tags'}
                className="inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/10 hover:text-blue-300"
              >
                <Tag className="h-2.5 w-2.5" />
                <span>{isZh ? '管理' : 'Manage'}</span>
              </button>
            </div>
          </div>

          {tagCounts.length === 0 ? (
            <div className="px-2 py-2 text-[11px] text-slate-500">
              {isZh ? '导入或编辑资产添加标签后将在此聚合。' : 'Tags appear here once added.'}
            </div>
          ) : (
            <div className="flex-1 min-h-0 space-y-0.5 overflow-y-auto pr-0.5">
              {tagCounts.map(({ tag, count }) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTagFilter(tag)}
                    className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs transition ${
                      active
                        ? 'bg-blue-500/20 text-blue-300'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <Hash className="h-3 w-3 shrink-0 text-slate-500" />
                      <span className="truncate">{tag}</span>
                    </span>
                    <span className="mono text-[10px] text-slate-500">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Context Card (Global Scope Only) */}
        {scope === 'global' && (
          <div className="shrink-0 space-y-2 pt-2 border-t border-white/8">
            {activeProject ? (
              <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-2.5 text-[10px] leading-relaxed text-blue-300">
                <div className="flex items-center gap-1 font-medium">
                  <Link2 className="h-3 w-3" />
                  <span>{isZh ? '当前可挂载项目' : 'Active Project'}</span>
                </div>
                <div className="mt-0.5 truncate opacity-90">{activeProject.title}</div>
              </div>
            ) : (
              <div className="rounded-lg border border-white/10 bg-[#141821] p-2.5 text-[10px] text-slate-400">
                {isZh
                  ? '全局素材库独立运行，打开任意项目后即可一键逻辑引用。'
                  : 'Open any project to link global assets with zero copy.'}
              </div>
            )}
          </div>
        )}
        </div>
      </aside>
      )}

      {/* Main Content */}
      <section className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Search & Filter Row */}
        <div
          className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-1.5"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="relative flex-1 min-w-[160px] max-w-md">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isZh ? '搜索资产名称、文件名、标签、SHA-256...' : 'Search assets, tags, SHA-256...'
              }
              className="w-full rounded-lg border border-white/10 bg-[#12161f] py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {scope === 'project' && (
              <div className="inline-flex items-center rounded-lg border border-white/10 bg-[#12161f] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'all', label: isZh ? `全部 ${totalCount}` : `All ${totalCount}` },
                    { id: 'local', label: isZh ? `本地 ${localCount}` : `Local ${localCount}` },
                    { id: 'global_link', label: isZh ? `引用 ${linkedCount}` : `Linked ${linkedCount}` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSourceFilter(item.id)}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      sourceFilter === item.id
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <SelectMenu
              value={format}
              onChange={(val) => setFormat(val as AssetMediaFormat)}
              ariaLabel={isZh ? '格式筛选' : 'Format Filter'}
              minMenuWidth={136}
              triggerClassName="rounded-lg border border-white/10 bg-[#12161f] px-2.5 py-1.5 text-xs text-slate-200 hover:border-blue-500/50"
              options={[
                { value: 'all', label: isZh ? '格式: 全部' : 'Format: All' },
                { value: 'image', label: isZh ? '图片' : 'Image' },
                { value: 'video', label: isZh ? '视频' : 'Video' },
                { value: 'audio', label: isZh ? '音频' : 'Audio' },
                { value: 'rig', label: isZh ? '3D / 机位' : '3D / Rig' },
                { value: 'other', label: isZh ? '文档 / 其他' : 'Docs / Other' },
              ]}
            />

            <SelectMenu
              value={sortBy}
              onChange={(val) => setSortBy(val as AssetSortBy)}
              ariaLabel={isZh ? '排序方式' : 'Sort By'}
              align="right"
              minMenuWidth={152}
              triggerClassName="rounded-lg border border-white/10 bg-[#12161f] px-2.5 py-1.5 text-xs text-slate-200 hover:border-blue-500/50"
              options={[
                { value: 'updated_at', label: isZh ? '排序: 最近修改' : 'Sort: Date Modified' },
                { value: 'title', label: isZh ? '排序: 名称' : 'Sort: Name' },
                { value: 'size', label: isZh ? '排序: 文件大小' : 'Sort: Size' },
              ]}
            />

            <div className="inline-flex items-center rounded-lg border border-white/10 bg-[#12161f] p-0.5">
              <button
                type="button"
                onClick={() => setViewLayout('grid')}
                title={isZh ? '网格视图' : 'Grid View'}
                className={`rounded-md p-1 transition ${
                  viewLayout === 'grid' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewLayout('list')}
                title={isZh ? '列表视图' : 'List View'}
                className={`rounded-md p-1 transition ${
                  viewLayout === 'list' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Active Tag Filters */}
        {selectedTags.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTagFilter(tag)}
                  className="inline-flex items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/15 px-2 py-0.5 text-[11px] text-blue-300"
                >
                  <span>#{tag}</span>
                  <X className="h-3 w-3" />
                </button>
              ))}
            </div>
          </div>
        )}

        <FloatingToast
          message={
            statusBanner
              ? {
                  tone: statusBanner.tone === 'error' ? 'err' : statusBanner.tone,
                  text: statusBanner.text,
                }
              : null
          }
          onDismiss={() => setStatusBanner(null)}
        />

        {/* Asset Grid / List Body */}
        <div className="flex-1 overflow-y-auto p-3">
          {loading && visibleAssets.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              {isZh ? '正在加载资产...' : 'Loading assets...'}
            </div>
          ) : visibleAssets.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center rounded-lg border border-dashed py-10 px-5 text-center"
              style={{ borderColor: 'var(--border-strong)', background: 'var(--bg-strip)' }}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
                <Upload className="h-5 w-5" />
              </div>
              <div className="mt-3 text-sm font-medium text-slate-200">
                {totalCount === 0
                  ? scope === 'global'
                    ? isZh
                      ? '全局素材库暂无素材'
                      : 'Global Asset Library is Empty'
                    : isZh
                      ? '当前项目资产库暂无资产'
                      : 'Project Asset Library is Empty'
                  : isZh
                    ? '没有符合当前筛选条件的资产'
                    : 'No assets match the current filters'}
              </div>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                {scope === 'global'
                  ? isZh
                    ? '导入演员三视图、服装、道具、场地、LUT 或音效，按分类与标签集中管理，跨项目零复制引用。'
                    : 'Import reusable actors, wardrobe, props, locations, LUTs, or audio to share across projects.'
                  : isZh
                    ? '导入本项目的定妆照、空白场景、机位设计等输入，或从全局素材库直接逻辑引用通用素材。'
                    : 'Import makeup photos, blank scenes, or camera designs, or link reusable assets from Global Library.'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={openImportModal}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{isZh ? '导入资产' : 'Import Assets'}</span>
                </button>
                {scope === 'project' && (
                  <button
                    type="button"
                    onClick={() => setActiveRoute('asset-pool')}
                    className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-[#242a38]"
                  >
                    <Library className="h-3.5 w-3.5 text-blue-400" />
                    <span>{isZh ? '去全局素材库引用' : 'Browse Global Library'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : viewLayout === 'list' ? (
            <div
              className="divide-y overflow-hidden rounded-lg border"
              style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              {visibleAssets.map((asset) => {
                const thumbUrl = buildThumbUrl(asset, activeProject?.projectId ?? null);
                const isImage = asset.mimeType.startsWith('image/');
                const isVideo = asset.mimeType.startsWith('video/');
                const is3D = is3DModelAsset(asset.mimeType, asset.fileName);
                const alreadyLinkedInActive =
                  scope === 'global' &&
                  Boolean(activeProject) &&
                  Boolean(asset.projectRefs?.some((r) => r.projectId === activeProject?.projectId));

                return (
                  <div
                    key={asset.key}
                    onClick={() => setPreviewAsset(asset)}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2 transition hover:bg-white/5"
                  >
                    <div className="relative flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#10141c] border border-white/8">
                      {(isImage || isVideo || (is3D && Boolean(asset.venue3dMeta))) && thumbUrl ? (
                        <>
                          <img
                            src={thumbUrl}
                            alt={asset.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                          {isVideo && (
                            <span className="absolute right-0.5 bottom-0.5 rounded bg-black/75 px-1 text-[8px] font-semibold text-white">
                              VID
                            </span>
                          )}
                          {is3D && (
                            <span className="absolute right-0.5 bottom-0.5 rounded bg-cyan-600/90 px-1 text-[8px] font-semibold text-white">
                              3D
                            </span>
                          )}
                        </>
                      ) : (
                        <AssetTypeIcon mimeType={asset.mimeType} fileName={asset.fileName} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-slate-100">
                          {asset.title}
                        </span>
                        {asset.source === 'global_link' && (
                          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
                            {isZh ? '全局引用' : 'Linked'}
                          </span>
                        )}
                        {asset.integrityState !== 'ok' && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                            {asset.integrityState}
                          </span>
                        )}
                      </div>
                      <div className="mono mt-0.5 flex items-center gap-3 text-[10px] text-slate-500">
                        <span className="truncate">{asset.fileName}</span>
                        <span>{formatBytes(asset.fileSizeBytes)}</span>
                      </div>
                    </div>
                    <div className="hidden items-center gap-1 xl:flex">
                      {asset.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="whitespace-nowrap rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex shrink-0 items-center gap-1.5 whitespace-nowrap"
                    >
                      {genSidebarOpen && isImage && (
                        <button
                          type="button"
                          onClick={() => handleAddAssetAsReference(asset)}
                          title={isZh ? '添加为图生图参考图' : 'Add as img2img reference'}
                          className="flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2 py-1 text-[11px] font-medium text-blue-300 transition hover:bg-blue-500/25"
                        >
                          <Plus className="h-3 w-3" />
                          <span>{isZh ? '参考' : 'Ref'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openDetailModal(asset)}
                        title={isZh ? '编辑资产信息' : 'Edit Asset'}
                        className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 transition hover:bg-[#242a38]"
                      >
                        <Pencil className="h-3 w-3 text-slate-400" />
                        <span>{isZh ? '编辑' : 'Edit'}</span>
                      </button>
                      {scope === 'global' ? (
                        <button
                          type="button"
                          onClick={() => void handleLinkToProject(asset)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                            alreadyLinkedInActive
                              ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'bg-blue-600 text-white hover:bg-blue-500'
                          }`}
                        >
                          {alreadyLinkedInActive
                            ? isZh
                              ? '已引用'
                              : 'Linked'
                            : isZh
                              ? '+ 引用'
                              : '+ Link'}
                        </button>
                      ) : asset.source === 'global_link' && asset.linkId ? (
                        <button
                          type="button"
                          onClick={() => void handleUnlinkFromProject(asset.linkId!, asset.title)}
                          className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-[#242a38]"
                        >
                          {isZh ? '取消引用' : 'Unlink'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handlePromoteToGlobal(asset)}
                          className="rounded-md border border-white/10 bg-[#1d222e] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#242a38]"
                        >
                          {isZh ? '沉淀到素材库' : 'Promote'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className={gridClassName}>
              {visibleAssets.map((asset) => {
                const thumbUrl = buildThumbUrl(asset, activeProject?.projectId ?? null);
                const isImage = asset.mimeType.startsWith('image/');
                const isVideo = asset.mimeType.startsWith('video/');
                const is3D = is3DModelAsset(asset.mimeType, asset.fileName);
                const alreadyLinkedInActive =
                  scope === 'global' &&
                  Boolean(activeProject) &&
                  Boolean(asset.projectRefs?.some((r) => r.projectId === activeProject?.projectId));

                return (
                  <div
                    key={asset.key}
                    onClick={() => setPreviewAsset(asset)}
                    className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border transition-all hover:border-blue-500/50"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {/* Preview Area */}
                    <div className="relative aspect-video w-full overflow-hidden bg-[#0e121a]">
                      {(isImage || isVideo || (is3D && Boolean(asset.venue3dMeta))) && thumbUrl ? (
                        <>
                          <img
                            src={thumbUrl}
                            alt={asset.title}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                            loading="lazy"
                          />
                          {isVideo && (
                            <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                              <Film className="h-3 w-3" />
                              <span>{isZh ? '视频' : 'Video'}</span>
                            </span>
                          )}
                          {is3D && (
                            <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded-md bg-cyan-600/90 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow backdrop-blur-md">
                              <Box className="h-3 w-3" />
                              <span>
                                {asset.venue3dMeta
                                  ? isZh
                                    ? `3D · ${asset.venue3dMeta.cameras.length}机位`
                                    : `3D · ${asset.venue3dMeta.cameras.length} Cams`
                                  : '3D GLB'}
                              </span>
                            </span>
                          )}
                        </>
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#141a26] to-[#0d1118] text-slate-400">
                          <AssetTypeIcon mimeType={asset.mimeType} fileName={asset.fileName} large />
                          <span className="mono text-[10px] uppercase tracking-wider text-slate-500">
                            {asset.fileName.split('.').pop() || 'FILE'}
                          </span>
                        </div>
                      )}

                      {/* Top-left Title Pill */}
                      <div className="absolute left-2 top-2 max-w-[72%] truncate rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                        {asset.title}
                      </div>

                      {/* Bottom-left Concept / Lineage Pill */}
                      {asset.conceptMeta?.conceptRole ? (
                        <span
                          className={`absolute left-2 bottom-2 rounded-md px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-md ${
                            asset.conceptMeta.conceptRole === 'scene_sketch'
                              ? 'bg-sky-500/80 text-white'
                              : 'bg-violet-500/80 text-white'
                          }`}
                        >
                          {asset.conceptMeta.conceptRole === 'scene_sketch'
                            ? isZh
                              ? '场景素描'
                              : 'Scene Sketch'
                            : asset.conceptMeta.clayLayout === 'sheet_3zone'
                              ? isZh
                                ? '人物白模 · 三视图'
                                : 'Clay · 3-View'
                              : isZh
                                ? '人物白模'
                                : 'Clay Model'}
                        </span>
                      ) : asset.conceptMeta?.derivedFromRole ? (
                        <span
                          title={asset.conceptMeta.derivedFromTitle || ''}
                          className="absolute left-2 bottom-2 rounded-md bg-emerald-600/80 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-md"
                        >
                          {asset.conceptMeta.derivedFromRole === 'scene_sketch'
                            ? isZh
                              ? '源自素描'
                              : 'From Sketch'
                            : isZh
                              ? '源自白模'
                              : 'From Clay'}
                        </span>
                      ) : null}

                      {/* Top-right Badge */}
                      <div className="absolute right-2 top-2 flex items-center gap-1">
                        {asset.integrityState !== 'ok' && (
                          <span className="flex items-center gap-1 rounded-md bg-amber-500/85 px-1.5 py-0.5 text-[10px] font-medium text-black">
                            <AlertTriangle className="h-3 w-3" />
                            <span>{asset.integrityState === 'missing' ? (isZh ? '离线' : 'Offline') : (isZh ? '损坏' : 'Corrupt')}</span>
                          </span>
                        )}
                        {scope === 'project' && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-md ${
                              asset.source === 'global_link'
                                ? 'bg-blue-600/80 text-white'
                                : 'bg-black/60 text-white'
                            }`}
                          >
                            {asset.source === 'global_link'
                              ? isZh
                                ? '全局引用'
                                : 'Global Ref'
                              : isZh
                                ? '项目本地'
                                : 'Local'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Card Body */}
                    <div className="flex flex-1 flex-col gap-2 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-slate-100" title={asset.fileName}>
                          {asset.fileName}
                        </span>
                        {scope === 'global' ? (
                          <span className="shrink-0 rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {isZh
                              ? `引用: ${asset.projectRefs?.length ?? 0} 项目`
                              : `Ref: ${asset.projectRefs?.length ?? 0} Proj`}
                          </span>
                        ) : (
                          <span className="mono shrink-0 text-[10px] text-slate-500">
                            {formatBytes(asset.fileSizeBytes)}
                          </span>
                        )}
                      </div>

                      {/* Tags Row */}
                      <div className="flex flex-wrap items-center gap-1">
                        {asset.tags.length === 0 ? (
                          <span className="text-[10px] text-slate-600">
                            {isZh ? '无标签' : 'No tags'}
                          </span>
                        ) : (
                          asset.tags.slice(0, 4).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleTagFilter(tag);
                              }}
                              className="whitespace-nowrap rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-slate-300 transition hover:bg-blue-500/20 hover:text-blue-300"
                            >
                              #{tag}
                            </button>
                          ))
                        )}
                        {asset.tags.length > 4 && (
                          <span className="whitespace-nowrap text-[10px] text-slate-500">
                            +{asset.tags.length - 4}
                          </span>
                        )}
                      </div>

                      {/* Primary Action Row */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-auto flex flex-wrap items-center justify-end gap-1.5 border-t border-white/6 pt-2"
                      >
                        {is3D && (
                          <button
                            type="button"
                            onClick={() => setPreviewAsset(asset)}
                            title={isZh ? '在 3D 浏览器中播放并布置机位' : 'Open 3D Player & Camera Rig'}
                            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-medium text-cyan-300 transition hover:bg-cyan-500/25"
                          >
                            <Box className="h-3 w-3 shrink-0" />
                            <span>{isZh ? '3D 播放' : '3D Play'}</span>
                          </button>
                        )}
                        {scope === 'project' && isImage && asset.conceptMeta?.conceptRole && (
                          <button
                            type="button"
                            onClick={() => {
                              const role = asset.conceptMeta!.conceptRole!;
                              const refKind: 'global' | 'project' =
                                asset.source === 'global_link' ? 'global' : 'project';
                              const thumbUrl = buildThumbUrl(asset, activeProject?.projectId ?? null);
                              let sourcePromptHint = '';
                              try {
                                const parsedMeta = JSON.parse(asset.metadataJson) as Record<string, unknown>;
                                if (typeof parsedMeta.prompt === 'string') {
                                  sourcePromptHint = parsedMeta.prompt;
                                }
                              } catch {
                                // ignore
                              }
                              const { promptSettings, activeProject: curProj } =
                                useAppStore.getState();
                              const derivedPrompt = buildConceptToFinalDerivePrompt({
                                sourceRole: role,
                                sourceTitle: asset.title,
                                sourcePromptHint,
                                isZh,
                                options: {
                                  promptSettings,
                                  videoType: curProj?.preset ?? 'default',
                                },
                              });
                              setGenReferences([
                                {
                                  id: `${refKind}:${asset.relPath}`,
                                  kind: refKind,
                                  relPath: asset.relPath,
                                  title: asset.title,
                                  fileName: asset.fileName,
                                  thumbUrl,
                                },
                              ]);
                              setGenPresetRequest({
                                nonce: Date.now(),
                                targetCategory: role === 'scene_sketch' ? 'blank_scenes' : 'makeup',
                                prompt: derivedPrompt,
                                aspectRatio: '16:9',
                                derivedFrom: {
                                  sha256: asset.sha256,
                                  title: asset.title,
                                  role,
                                },
                              });
                              setGenSidebarOpen(true);
                            }}
                            title={
                              asset.conceptMeta.conceptRole === 'scene_sketch'
                                ? isZh
                                  ? '以此素描图为构图参考生成正式空白场景'
                                  : 'Derive realistic blank scene from this sketch'
                                : isZh
                                  ? '以此白模为体态参考生成正式 4K 定妆照'
                                  : 'Derive 4K casting portrait from this clay model'
                            }
                            className={`flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-medium transition ${
                              asset.conceptMeta.conceptRole === 'scene_sketch'
                                ? 'border border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                                : 'border border-violet-500/40 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25'
                            }`}
                          >
                            <Sparkles className="h-3 w-3 shrink-0" />
                            <span>
                              {asset.conceptMeta.conceptRole === 'scene_sketch'
                                ? isZh
                                  ? '生场景'
                                  : 'To Scene'
                                : isZh
                                  ? '生定妆'
                                  : 'To Look'}
                            </span>
                          </button>
                        )}
                        {genSidebarOpen && isImage && (
                          <button
                            type="button"
                            onClick={() => handleAddAssetAsReference(asset)}
                            title={isZh ? '添加为图生图参考图' : 'Add as img2img reference'}
                            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-blue-500/40 bg-blue-500/15 px-2 py-1 text-[10px] font-medium text-blue-300 transition hover:bg-blue-500/25"
                          >
                            <Plus className="h-3 w-3 shrink-0" />
                            <span>{isZh ? '参考' : 'Ref'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openDetailModal(asset)}
                          title={isZh ? '编辑资产信息' : 'Edit Asset'}
                          className="flex items-center gap-1 whitespace-nowrap rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 transition hover:bg-[#242a38]"
                        >
                          <Pencil className="h-3 w-3 shrink-0 text-slate-400" />
                          <span>{isZh ? '编辑' : 'Edit'}</span>
                        </button>
                        {scope === 'global' ? (
                          <button
                            type="button"
                            onClick={() => void handleLinkToProject(asset)}
                            className={`flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition ${
                              alreadyLinkedInActive
                                ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                : 'bg-blue-600 text-white hover:bg-blue-500'
                            }`}
                          >
                            {alreadyLinkedInActive ? (
                              <>
                                <Check className="h-3 w-3 shrink-0" />
                                <span>{isZh ? '已引用' : 'Linked'}</span>
                              </>
                            ) : (
                              <span>{isZh ? '+ 引用' : '+ Link'}</span>
                            )}
                          </button>
                        ) : asset.source === 'global_link' && asset.linkId ? (
                          <button
                            type="button"
                            onClick={() => void handleUnlinkFromProject(asset.linkId!, asset.title)}
                            title={isZh ? '取消引用' : 'Unlink from project'}
                            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-300 hover:bg-[#242a38]"
                          >
                            <Unlink className="h-3 w-3 shrink-0" />
                            <span>{isZh ? '解绑' : 'Unlink'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handlePromoteToGlobal(asset)}
                            title={isZh ? '沉淀到全局素材库' : 'Promote to Global Library'}
                            className="flex items-center gap-1 whitespace-nowrap rounded-md border border-white/10 bg-[#1d222e] px-2 py-1 text-[10px] text-slate-200 hover:bg-[#242a38]"
                          >
                            <ArrowUpRight className="h-3 w-3 shrink-0 text-blue-400" />
                            <span>{isZh ? '沉淀' : 'Promote'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Right Asset Generation Sidebar */}
      {genSidebarOpen && (
        <AssetGenerationSidebar
          scope={scope}
          isZh={isZh}
          categories={generationCategories}
          defaultCategory={
            generationCategories.some((c) => c.id === selectedCategory)
              ? selectedCategory
              : generationCategories[0].id
          }
          activeProjectId={activeProject?.projectId ?? null}
          references={genReferences}
          onChangeReferences={setGenReferences}
          presetRequest={genPresetRequest}
          onClose={() => setGenSidebarOpen(false)}
          onGenerated={(res) => {
            setStatusBanner({
              tone: 'ok',
              text: isZh
                ? `资产生成完成，已入库「${res.title}」(${res.width}×${res.height})。`
                : `Generated "${res.title}" (${res.width}×${res.height}) and saved to library.`,
            });
            void loadAssets();
          }}
          onGeneratedVenue3d={(res) => {
            setStatusBanner({
              tone: res.usedFallbackTemplate ? 'warn' : 'ok',
              text: isZh
                ? `3D 场地「${res.title}」已生成入库（${res.metadata.cameras.length} 个预设机位），点击卡片即可在浏览器中 3D 播放与布机位。`
                : `3D Venue "${res.title}" saved (${res.metadata.cameras.length} preset cameras). Click to play in 3D.`,
            });
            void loadAssets();
          }}
          onOpenVenue3dPreview={(res) => {
            setPreviewAsset({
              key: res.assetId ?? res.sha256,
              scope: res.scope,
              source: res.scope === 'global' ? 'global' : 'local',
              sha256: res.sha256,
              category: res.category,
              globalCategory: res.scope === 'global' ? (res.category as GlobalAssetCategory) : null,
              title: res.title,
              fileName: res.fileName,
              relPath: res.relPath,
              fileSizeBytes: res.fileSizeBytes,
              mimeType: 'model/gltf-binary',
              metadataJson: JSON.stringify(res.metadata),
              conceptMeta: null,
              venue3dMeta: res.metadata,
              integrityState: 'ok',
              tags: ['3d场地', 'glb', 'blender'],
              updatedAt: res.metadata.updatedAt ?? new Date().toISOString(),
              projectAssetId: res.assetId,
            });
          }}
        />
      )}
      </div>

      {scope === 'project' && (
        <ProductionPrepModal
          open={prepModalOpen}
          isZh={isZh}
          activeProjectId={activeProject?.projectId ?? null}
          onClose={() => setPrepModalOpen(false)}
          onAssetsChanged={() => {
            void loadAssets();
          }}
          onLaunchGenerate={(preset) => {
            setSelectedCategory(preset.targetCategory);
            setGenPresetRequest({ ...preset, nonce: Date.now() });
            setGenSidebarOpen(true);
          }}
        />
      )}

      {/* Import Assets Modal */}
      <ModalDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        closeDisabled={importing}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="max-w-lg"
        bodyClassName="p-4 space-y-3"
        title={
          scope === 'global'
            ? isZh
              ? '导入资产到全局素材库'
              : 'Import to Global Library'
            : isZh
              ? '导入资产到当前项目资产库'
              : 'Import to Project Assets'
        }
        subtitle={
          isZh
            ? '自动计算 SHA-256 去重并保存为相对路径索引。'
            : 'Files are SHA-256 deduplicated and indexed with relative paths.'
        }
      >

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {isZh ? '选择文件' : 'Select Files'}
                </label>
                <button
                  type="button"
                  onClick={() => void handlePickImportFiles()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/20 bg-[#12161f] px-4 py-4 text-xs text-slate-300 transition hover:border-blue-500/60 hover:text-blue-300"
                >
                  <Upload className="h-4 w-4" />
                  <span>
                    {importFiles.length > 0
                      ? isZh
                        ? `已选择 ${importFiles.length} 个文件（点击继续添加）`
                        : `${importFiles.length} file(s) selected (click to add more)`
                      : isZh
                        ? '点击选择一个或多个媒体/设计文件...'
                        : 'Click to select one or more files...'}
                  </span>
                </button>
                {importFiles.length > 0 && (
                  <div className="mt-2 max-h-28 space-y-1 overflow-y-auto rounded-lg border border-white/8 bg-[#10141c] p-2">
                    {importFiles.map((filePath) => (
                      <div
                        key={filePath}
                        className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                      >
                        <span className="truncate">{filePath.split('/').pop()}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setImportFiles((prev) => prev.filter((item) => item !== filePath))
                          }
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {isZh ? '资产分类' : 'Category'}
                </label>
                <SelectMenu
                  value={importCategory}
                  onChange={setImportCategory}
                  ariaLabel={isZh ? '资产分类' : 'Category'}
                  className="w-full"
                  triggerClassName="rounded-lg border border-white/10 bg-[#12161f] px-3 py-2 text-xs text-slate-100 hover:border-blue-500/50"
                  options={categories.map((cat) => ({
                    value: cat.id,
                    label: isZh ? cat.zh : cat.en,
                  }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {isZh ? '标签（逗号或空格分隔）' : 'Tags (comma or space separated)'}
                </label>
                <input
                  type="text"
                  value={importTagsText}
                  onChange={(e) => setImportTagsText(e.target.value)}
                  placeholder={
                    scope === 'global'
                      ? isZh
                        ? '例如: 三视图, 主角, 雨夜, 赛博朋克'
                        : 'e.g. turnaround, hero, cyberpunk'
                      : isZh
                        ? '例如: 定妆照, 空白场景, 机位A, 日景'
                        : 'e.g. makeup, blank-scene, cam-a'
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#12161f] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/8">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={importFiles.length === 0 || importing}
                onClick={() => void handleSubmitImport()}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-40"
              >
                {importing
                  ? isZh
                    ? '导入中...'
                    : 'Importing...'
                  : isZh
                    ? '开始导入'
                    : 'Import'}
              </button>
            </div>
      </ModalDialog>

      {/* Fullscreen Preview Lightbox */}
      {previewAsset &&
        createPortal(
          (() => {
            const previewUrl = buildMediaUrl(previewAsset, activeProject?.projectId ?? null);
            const isImg = previewAsset.mimeType.startsWith('image/');
            const isVid = previewAsset.mimeType.startsWith('video/');
            const isAud = previewAsset.mimeType.startsWith('audio/');
            const is3dModel = is3DModelAsset(previewAsset.mimeType, previewAsset.fileName);
            const hasPrev = previewIndex > 0;
            const hasNext = previewIndex >= 0 && previewIndex < visibleAssets.length - 1;

            return (
              <div
                className="dark-overlay titlebar-no-drag fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-md"
                onClick={() => setPreviewAsset(null)}
              >
                {/* Top Bar */}
                <header
                  className="titlebar-no-drag flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/50 px-4 py-2.5"
                  onClick={(e) => e.stopPropagation()}
                >
              <div className="min-w-0 flex items-center gap-3">
                <AssetTypeIcon mimeType={previewAsset.mimeType} fileName={previewAsset.fileName} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-white">
                      {previewAsset.title}
                    </h3>
                    {previewIndex >= 0 && visibleAssets.length > 1 && (
                      <span className="mono shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {previewIndex + 1} / {visibleAssets.length}
                      </span>
                    )}
                  </div>
                  <div className="mono truncate text-[11px] text-slate-400">
                    {previewAsset.fileName} · {formatBytes(previewAsset.fileSizeBytes)} ·{' '}
                    {previewAsset.mimeType}
                  </div>
                </div>
              </div>

              <div className="titlebar-no-drag flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const target = previewAsset;
                    setPreviewAsset(null);
                    openDetailModal(target);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>{isZh ? '编辑' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadFile(previewAsset)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? '下载' : 'Download'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRevealFile(previewAsset)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '访达' : 'Reveal'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewAsset(null)}
                  title="Esc"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white transition hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Main Media Stage */}
            <div className="relative flex flex-1 min-h-0 items-center justify-center p-4 sm:p-6">
              {hasPrev && (
                <button
                  type="button"
                  aria-label={isZh ? '上一项' : 'Previous'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewAsset(visibleAssets[previewIndex - 1] ?? null);
                  }}
                  className="absolute left-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur transition hover:bg-white/20"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              <div className="flex h-full w-full items-center justify-center">
                {is3dModel && previewUrl ? (
                  <Venue3DViewer
                    key={`${previewAsset.sha256}-${previewUrl}`}
                    modelUrl={previewUrl}
                    scope={previewAsset.source === 'local' ? 'project' : 'global'}
                    assetSha256={previewAsset.sha256}
                    assetId={previewAsset.projectAssetId}
                    assetTitle={previewAsset.title}
                    metadata={previewAsset.venue3dMeta}
                    canEditCameras={previewAsset.source !== 'global_link'}
                    isZh={isZh}
                    onCamerasSaved={(updatedMeta) => {
                      setPreviewAsset((prev) =>
                        prev && prev.sha256 === previewAsset.sha256
                          ? {
                              ...prev,
                              metadataJson: JSON.stringify(updatedMeta),
                              venue3dMeta: updatedMeta,
                            }
                          : prev
                      );
                      void loadAssets();
                    }}
                    onSnapshotSaved={() => {
                      void loadAssets();
                    }}
                  />
                ) : isImg && previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={previewAsset.title}
                    onClick={(e) => e.stopPropagation()}
                    className="max-h-full max-w-full rounded-lg object-contain shadow-2xl select-none"
                  />
                ) : isVid && previewUrl ? (
                  <video
                    key={previewUrl}
                    src={previewUrl}
                    controls
                    autoPlay
                    playsInline
                    onClick={(e) => e.stopPropagation()}
                    className="max-h-full max-w-full rounded-lg shadow-2xl"
                  />
                ) : isAud && previewUrl ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex w-full max-w-md flex-col items-center gap-4 rounded-lg border border-white/15 bg-[#12161f] p-8 shadow-2xl"
                  >
                    <div className="flex h-16 w-16 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                      <AudioWaveform className="h-8 w-8" />
                    </div>
                    <div className="text-center">
                      <div className="text-sm font-semibold text-white">{previewAsset.title}</div>
                      <div className="mono mt-1 text-xs text-slate-400">{previewAsset.fileName}</div>
                    </div>
                    <audio key={previewUrl} src={previewUrl} controls autoPlay className="w-full" />
                  </div>
                ) : (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex flex-col items-center gap-3 rounded-lg border border-white/15 bg-[#12161f] p-8 text-center shadow-2xl"
                  >
                    <AssetTypeIcon
                      mimeType={previewAsset.mimeType}
                      fileName={previewAsset.fileName}
                      large
                    />
                    <div className="text-sm font-medium text-white">{previewAsset.fileName}</div>
                    <div className="text-xs text-slate-400">
                      {isZh ? '此文件类型暂不支持内嵌预览' : 'Inline preview unavailable for this file type'}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevealFile(previewAsset)}
                      className="mt-1 flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{isZh ? '在访达中显示文件' : 'Reveal in Finder'}</span>
                    </button>
                  </div>
                )}
              </div>

              {hasNext && (
                <button
                  type="button"
                  aria-label={isZh ? '下一项' : 'Next'}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewAsset(visibleAssets[previewIndex + 1] ?? null);
                  }}
                  className="absolute right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white backdrop-blur transition hover:bg-white/20"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>

            {/* Bottom Info Bar */}
            <footer
              className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/50 px-4 py-2 text-[11px] text-slate-400"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {previewAsset.tags.length > 0 ? (
                  previewAsset.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200"
                    >
                      #{tag}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-500">{isZh ? '无标签' : 'No tags'}</span>
                )}
              </div>
              <div className="mono flex items-center gap-3 text-[10px] text-slate-500">
                <span className="truncate max-w-md" title={previewAsset.relPath}>
                  {previewAsset.relPath}
                </span>
                <span>SHA-256: {previewAsset.sha256.slice(0, 16)}...</span>
              </div>
            </footer>
          </div>
            );
          })(),
          document.body
        )}

      {/* Asset Detail & Tag Editor Modal */}
      <ModalDialog
        open={Boolean(selectedAsset)}
        onClose={() => setSelectedAsset(null)}
        closeDisabled={savingDetail}
        closeLabel={isZh ? '关闭' : 'Close'}
        panelClassName="max-w-2xl"
        icon={<Tag className="h-4 w-4 text-blue-400" />}
        title={selectedAsset?.title ?? ''}
        badge={
          selectedAsset?.source === 'global_link' ? (
            <span className="shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300">
              {isZh ? '全局逻辑引用' : 'Global Logical Ref'}
            </span>
          ) : undefined
        }
      >
        {selectedAsset && (
            <div className="grid grid-cols-1 gap-3.5 p-3.5 md:grid-cols-2">
              {/* Left: Preview & File Info */}
              <div className="space-y-3">
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-white/10 bg-[#0d1118] flex items-center justify-center">
                  {selectedAsset.mimeType.startsWith('image/') &&
                  buildMediaUrl(selectedAsset, activeProject?.projectId ?? null) ? (
                    <img
                      src={buildMediaUrl(selectedAsset, activeProject?.projectId ?? null)!}
                      alt={selectedAsset.title}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <AssetTypeIcon
                      mimeType={selectedAsset.mimeType}
                      fileName={selectedAsset.fileName}
                      large
                    />
                  )}
                </div>

                <div className="space-y-1.5 rounded-lg border border-white/8 bg-[#10141c] p-3 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">{isZh ? '相对路径' : 'Rel Path'}</span>
                    <span className="mono truncate text-slate-300" title={selectedAsset.relPath}>
                      {selectedAsset.relPath}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">SHA-256</span>
                    <span className="mono truncate text-slate-300" title={selectedAsset.sha256}>
                      {selectedAsset.sha256.slice(0, 20)}...
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">{isZh ? '体积 / 类型' : 'Size / MIME'}</span>
                    <span className="mono text-slate-300">
                      {formatBytes(selectedAsset.fileSizeBytes)} · {selectedAsset.mimeType}
                    </span>
                  </div>
                  {selectedAsset.projectRefs && selectedAsset.projectRefs.length > 0 && (
                    <div className="pt-1.5 border-t border-white/8">
                      <div className="text-slate-500 mb-1">
                        {isZh ? '已引用项目' : 'Referenced Projects'}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedAsset.projectRefs.map((ref) => (
                          <span
                            key={ref.projectId}
                            className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-300"
                          >
                            {ref.projectTitle}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleRevealFile(selectedAsset)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{isZh ? '在访达中显示文件' : 'Reveal in Finder'}</span>
                </button>
              </div>

              {/* Right: Metadata & Tag Editor */}
              <div className="flex flex-col space-y-3">
                {selectedAsset.source === 'global_link' ? (
                  <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs leading-relaxed text-blue-200">
                    {isZh
                      ? '此资产来自全局素材库（逻辑引用，未复制物理文件）。如需编辑标题、分类或标签，请前往全局素材库统一修改，所有引用项目将同步生效。'
                      : 'This asset is logically linked from the Global Library. Edit its metadata in the Global Library so all linked projects stay in sync.'}
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {isZh ? '资产名称' : 'Title'}
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#12161f] px-3 py-1.5 text-xs text-slate-100 focus:border-blue-500/60 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {isZh ? '分类' : 'Category'}
                      </label>
                      <SelectMenu
                        value={editCategory}
                        onChange={setEditCategory}
                        ariaLabel={isZh ? '分类' : 'Category'}
                        className="w-full"
                        triggerClassName="rounded-lg border border-white/10 bg-[#12161f] px-3 py-1.5 text-xs text-slate-100 hover:border-blue-500/50"
                        options={categories.map((cat) => ({
                          value: cat.id,
                          label: isZh ? cat.zh : cat.en,
                        }))}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-300">
                        {isZh ? '标签管理' : 'Tags'}
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={newTagInput}
                          onChange={(e) => setNewTagInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddDetailTag();
                            }
                          }}
                          placeholder={isZh ? '输入标签按回车添加...' : 'Add tag and press Enter...'}
                          className="flex-1 rounded-lg border border-white/10 bg-[#12161f] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500/60 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleAddDetailTag}
                          className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {editTags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-slate-200"
                          >
                            <span>#{tag}</span>
                            <button
                              type="button"
                              onClick={() => setEditTags((prev) => prev.filter((t) => t !== tag))}
                              className="text-slate-400 hover:text-rose-400"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                      {tagCounts.some((t) => !editTags.includes(t.tag)) && (
                        <div className="mt-2 border-t border-white/8 pt-2">
                          <div className="mb-1 text-[10px] text-slate-500">
                            {isZh ? '快速选择已有标签' : 'Quick-pick existing tags'}
                          </div>
                          <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                            {tagCounts
                              .filter((t) => !editTags.includes(t.tag))
                              .map(({ tag }) => (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={() => setEditTags((prev) => [...prev, tag])}
                                  className="inline-flex items-center gap-0.5 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 transition hover:border-blue-500/45 hover:bg-blue-500/10 hover:text-blue-300"
                                >
                                  <Plus className="h-2.5 w-2.5" />
                                  <span>{tag}</span>
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}

                <div className="mt-auto flex flex-nowrap items-center justify-between gap-2 border-t border-white/8 pt-3">
                  {selectedAsset.source === 'global_link' && selectedAsset.linkId ? (
                    <button
                      type="button"
                      onClick={() =>
                        void handleUnlinkFromProject(selectedAsset.linkId!, selectedAsset.title)
                      }
                      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                      <span>{isZh ? '取消引用' : 'Unlink'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      title={isZh ? '删除资产（含文件）' : 'Delete Asset & File'}
                      onClick={() => void handleDeleteAsset(selectedAsset, true)}
                      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{isZh ? '删除' : 'Delete'}</span>
                    </button>
                  )}

                  <div className="flex shrink-0 items-center gap-2">
                    {selectedAsset.source === 'local' && (
                      <button
                        type="button"
                        title={isZh ? '沉淀到全局素材库' : 'Promote to Global Library'}
                        onClick={() => void handlePromoteToGlobal(selectedAsset)}
                        className="whitespace-nowrap rounded-lg border border-white/10 bg-[#1d222e] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-[#242a38]"
                      >
                        {isZh ? '存入全局库' : 'To Global'}
                      </button>
                    )}
                    {selectedAsset.source !== 'global_link' && (
                      <button
                        type="button"
                        disabled={savingDetail}
                        onClick={() => void handleSaveDetail()}
                        className="whitespace-nowrap rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                      >
                        {savingDetail ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存' : 'Save'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
        )}
      </ModalDialog>

      <TagManagerModal
        open={tagManagerOpen}
        onClose={() => setTagManagerOpen(false)}
        scope={scope}
        tagCounts={tagCounts}
        isZh={isZh}
        onChanged={async (evt: TagChangeEvent) => {
          if (evt.type === 'rename' && evt.oldTag && evt.newTag) {
            setSelectedTags((prev) =>
              Array.from(new Set(prev.map((t) => (t === evt.oldTag ? evt.newTag! : t))))
            );
            setStatusBanner({
              tone: 'ok',
              text: isZh
                ? `已将标签「#${evt.oldTag}」重命名为「#${evt.newTag}」${
                    evt.updatedAssets ? `（同步更新 ${evt.updatedAssets} 个资产）` : ''
                  }`
                : `Renamed tag "#${evt.oldTag}" to "#${evt.newTag}"`,
            });
          } else if (evt.type === 'delete' && evt.tag) {
            setSelectedTags((prev) => prev.filter((t) => t !== evt.tag));
            setStatusBanner({
              tone: 'ok',
              text: isZh
                ? `已删除标签「#${evt.tag}」${
                    evt.updatedAssets ? `（已从 ${evt.updatedAssets} 个资产移除）` : ''
                  }`
                : `Deleted tag "#${evt.tag}"`,
            });
          } else if (evt.type === 'create' && evt.tag) {
            setStatusBanner({
              tone: 'ok',
              text: isZh ? `已新增标签「#${evt.tag}」` : `Added tag "#${evt.tag}"`,
            });
          }
          await loadAssets();
        }}
      />
    </div>
  );
}

function AssetTypeIcon({
  mimeType,
  fileName,
  large = false,
}: {
  mimeType: string;
  fileName: string;
  large?: boolean;
}): React.JSX.Element {
  const cls = large ? 'h-8 w-8' : 'h-4 w-4';
  const ext = fileName.toLowerCase();
  if (mimeType.startsWith('image/')) return <ImageIcon className={`${cls} text-blue-400`} />;
  if (mimeType.startsWith('video/')) return <Clapperboard className={`${cls} text-violet-400`} />;
  if (mimeType.startsWith('audio/')) return <AudioWaveform className={`${cls} text-emerald-400`} />;
  if (ext.endsWith('.cube') || ext.endsWith('.3dl')) {
    return <Palette className={`${cls} text-amber-400`} />;
  }
  if (ext.endsWith('.tscn') || ext.endsWith('.glb') || ext.endsWith('.gltf') || ext.endsWith('.blend')) {
    return <Box className={`${cls} text-cyan-400`} />;
  }
  return <FileText className={`${cls} text-slate-400`} />;
}
