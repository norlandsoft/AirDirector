import type { GlobalAssetCategory, GlobalAssetRecord, ProjectAssetCategory, ProjectAssetRecord } from './assets.js';
import type { PresetId } from './presets.js';
import {
  DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX,
  type ChapterRecord,
  type SceneBlenderCameraPlate,
  type ShotFrameRoute,
  type ShotRecord,
  type ShotReferenceAsset,
  type ShotReferenceRole,
} from './project.js';
import { parseScreenplay } from './screenplay.js';
import type { ScriptBible } from './script.js';

export type ProductionAssetKind = 'character' | 'location' | 'prop';
export type ProductionAssetStatus = 'ready' | 'global_available' | 'missing';

export interface ProductionAssetSceneRef {
  code: string;
  title: string;
}

export interface ProductionAssetNeedBase {
  key: string;
  kind: ProductionAssetKind;
  name: string;
  targetCategory: ProjectAssetCategory;
  globalCategory: GlobalAssetCategory;
  role: ShotReferenceRole;
  sceneRefs: ProductionAssetSceneRef[];
  shotCount: number;
  contextNotes: string[];
  suggestedPrompt: string;
}

export interface ProductionAssetNeed extends ProductionAssetNeedBase {
  matchedProjectAsset: ProjectAssetRecord | null;
  matchedGlobalAsset: GlobalAssetRecord | null;
  status: ProductionAssetStatus;
}

export interface ProductionPrepSummary {
  items: ProductionAssetNeed[];
  total: number;
  readyCount: number;
  globalAvailableCount: number;
  missingCount: number;
}

function normalizeNameKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s·•\-—_/\\()（）【】\[\]《》"'“”‘’.,，。:：;；]+/g, '');
}

function isPlaceholderName(raw: string): boolean {
  const cleaned = raw.trim();
  if (!cleaned) return true;
  return /^(无|暂无|空景|无人物|无道具|旁白|画外音|解说|未知|none|n\/a|narrator|vo)$/i.test(cleaned);
}

function splitPropNote(raw: string): string[] {
  return raw
    .split(/[、,，/／;；]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !isPlaceholderName(s));
}

function extractBibleCharacterExcerpt(bible: Partial<ScriptBible> | null | undefined, name: string): string {
  const source = [bible?.charactersNote, bible?.document].filter(Boolean).join('\n');
  if (!source.trim()) return '';
  const lines = source.split(/\r?\n/);
  const matched = lines.find((line) => line.includes(name));
  return matched ? matched.replace(/^[\s\-*#]+/, '').trim().slice(0, 260) : '';
}

function buildSuggestedAssetPrompt(
  kind: ProductionAssetKind,
  name: string,
  contextNotes: string[],
  bible?: Partial<ScriptBible> | null
): string {
  const styleNote = bible?.styleNotes?.trim() || DEFAULT_SCENE_OPTICAL_STYLE_SUFFIX;
  const ctx = contextNotes.filter(Boolean).slice(0, 3).join('；');

  if (kind === 'character') {
    const bio = extractBibleCharacterExcerpt(bible, name);
    return [
      `角色定妆照三视图参考卡（左：高清正面特写肖像；中：标准正面全身站姿；右：侧面与背面造型细节），干净中性浅灰棚拍背景，自然柔和棚光，无文字无水印。`,
      `角色名称：${name}。`,
      bio ? `人物外观与服装设定：${bio}。` : '',
      ctx ? `剧情语境参考：${ctx}。` : '',
      `写实电影质感：${styleNote}。`,
    ]
      .filter(Boolean)
      .join(' ');
  }

  if (kind === 'location') {
    return [
      `电影实景空白场景母版（16:9 广角构图，严禁出现任何人物或假人），用于全场景多机位与首尾帧的材质、空间与光影基准。`,
      `场地名称：${name}。`,
      ctx ? `空间位置与光影天气：${ctx}。` : '',
      `视觉风格：${styleNote}。`,
    ]
      .filter(Boolean)
      .join(' ');
  }

  return [
    `影视关键道具高清参考图（多角度展示外观材质、做旧细节与真实比例，干净浅灰摄影棚背景，柔和棚光，无人物无文字）。`,
    `道具名称：${name}。`,
    ctx ? `出场语境：${ctx}。` : '',
    `写实质感：${styleNote}。`,
  ]
    .filter(Boolean)
    .join(' ');
}

export function extractProductionAssetNeeds(input: {
  scriptTexts?: Array<{ code: string; title: string; scriptText: string }>;
  chapters?: ChapterRecord[];
  shots?: ShotRecord[];
  bible?: Partial<ScriptBible> | null;
  preset?: PresetId;
}): ProductionAssetNeedBase[] {
  const preset = input.preset ?? 'film';
  const chapterById = new Map<string, ChapterRecord>();
  for (const ch of input.chapters ?? []) {
    chapterById.set(ch.id, ch);
  }

  const map = new Map<
    string,
    {
      kind: ProductionAssetKind;
      name: string;
      sceneRefs: Map<string, ProductionAssetSceneRef>;
      shotCount: number;
      contextNotes: Set<string>;
    }
  >();

  const register = (
    kind: ProductionAssetKind,
    rawName: string,
    sceneRef?: ProductionAssetSceneRef,
    contextNote?: string,
    addShot = false
  ): void => {
    const name = rawName.trim();
    if (isPlaceholderName(name)) return;
    const norm = normalizeNameKey(name);
    if (!norm) return;
    const key = `${kind}:${norm}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        kind,
        name,
        sceneRefs: new Map(),
        shotCount: 0,
        contextNotes: new Set(),
      };
      map.set(key, entry);
    }
    if (sceneRef) {
      entry.sceneRefs.set(sceneRef.code, sceneRef);
    }
    if (contextNote?.trim()) {
      entry.contextNotes.add(contextNote.trim());
    }
    if (addShot) {
      entry.shotCount += 1;
    }
  };

  // 1. Parse structured ADSP v1.0 scenes from scripts
  for (const unit of input.scriptTexts ?? []) {
    if (!unit.scriptText.trim()) continue;
    const parsed = parseScreenplay(unit.scriptText, { preset });
    for (const scene of parsed.document.scenes) {
      const ref: ProductionAssetSceneRef = {
        code: scene.code,
        title: scene.title,
      };
      const venueName = scene.venue.trim() || scene.title.trim();
      const locContext = [
        scene.location ? `位置：${scene.location}` : '',
        scene.setting && scene.timeOfDay ? `${scene.setting}/${scene.timeOfDay}` : scene.setting || scene.timeOfDay,
        scene.weatherLight ? `光影：${scene.weatherLight}` : '',
      ]
        .filter(Boolean)
        .join('，');
      if (venueName) {
        register('location', venueName, ref, locContext);
      }

      for (const charName of scene.characters) {
        register('character', charName, ref, `${scene.title}（${venueName}）`);
      }
      for (const block of scene.blocks) {
        if (block.type === 'dialogue' && block.character) {
          register('character', block.character, ref, `${scene.title}（对白出场）`);
        }
      }
      for (const propName of scene.props) {
        register('prop', propName, ref, `${scene.title}（${venueName}）`);
      }
    }
  }

  // 2. Scan storyboard shots for characterNames, locationName, propNote
  for (const shot of input.shots ?? []) {
    const ch = chapterById.get(shot.chapterId);
    const ref: ProductionAssetSceneRef | undefined = ch
      ? { code: ch.code, title: ch.title }
      : undefined;

    for (const charName of shot.brief?.characterNames ?? []) {
      register('character', charName, ref, undefined, true);
    }
    if (shot.brief?.locationName) {
      const venuePrimary = shot.brief.locationName.split(/[·•]/)[0]?.trim() || shot.brief.locationName.trim();
      register('location', venuePrimary, ref, shot.brief.lighting || ch?.continuityNote, true);
    }
    if (shot.brief?.propNote) {
      for (const prop of splitPropNote(shot.brief.propNote)) {
        register('prop', prop, ref, ch?.title, true);
      }
    }
  }

  const kindOrder: Record<ProductionAssetKind, number> = {
    character: 0,
    location: 1,
    prop: 2,
  };

  const categoryMap: Record<
    ProductionAssetKind,
    { targetCategory: ProjectAssetCategory; globalCategory: GlobalAssetCategory; role: ShotReferenceRole }
  > = {
    character: { targetCategory: 'makeup', globalCategory: 'characters', role: 'character' },
    location: { targetCategory: 'blank_scenes', globalCategory: 'locations', role: 'scene' },
    prop: { targetCategory: 'props_wardrobe', globalCategory: 'props', role: 'prop' },
  };

  return Array.from(map.entries())
    .map(([key, entry]) => {
      const meta = categoryMap[entry.kind];
      const contextNotes = Array.from(entry.contextNotes);
      return {
        key,
        kind: entry.kind,
        name: entry.name,
        targetCategory: meta.targetCategory,
        globalCategory: meta.globalCategory,
        role: meta.role,
        sceneRefs: Array.from(entry.sceneRefs.values()),
        shotCount: entry.shotCount,
        contextNotes,
        suggestedPrompt: buildSuggestedAssetPrompt(entry.kind, entry.name, contextNotes, input.bible),
      };
    })
    .sort((a, b) => {
      if (kindOrder[a.kind] !== kindOrder[b.kind]) {
        return kindOrder[a.kind] - kindOrder[b.kind];
      }
      if (b.shotCount !== a.shotCount) {
        return b.shotCount - a.shotCount;
      }
      return b.sceneRefs.length - a.sceneRefs.length;
    });
}

function isImageLikeAsset(mimeType: string, relPath: string): boolean {
  if (mimeType.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(relPath);
}

function scoreAssetMatch(
  needName: string,
  assetTitle: string,
  assetTags: string[],
  categoryMatches: boolean
): number {
  const target = normalizeNameKey(needName);
  if (!target) return 0;
  const titleNorm = normalizeNameKey(assetTitle);
  const tagNorms = assetTags.map(normalizeNameKey).filter(Boolean);

  let score = 0;
  if (titleNorm === target || tagNorms.includes(target)) {
    score = 100;
  } else if (titleNorm && (titleNorm.includes(target) || target.includes(titleNorm)) && Math.min(titleNorm.length, target.length) >= 2) {
    score = 70;
  } else if (tagNorms.some((t) => (t.includes(target) || target.includes(t)) && Math.min(t.length, target.length) >= 2)) {
    score = 60;
  }
  if (score === 0) return 0;
  return score + (categoryMatches ? 25 : 0);
}

export function matchProductionAssetNeeds(
  needs: ProductionAssetNeedBase[],
  projectAssets: ProjectAssetRecord[],
  globalAssets: GlobalAssetRecord[] = []
): ProductionPrepSummary {
  const imageProjectAssets = projectAssets.filter(
    (a) => a.integrityState !== 'missing' && isImageLikeAsset(a.mimeType, a.relPath)
  );
  const imageGlobalAssets = globalAssets.filter(
    (a) => a.integrityState !== 'missing' && isImageLikeAsset(a.mimeType, a.relPath)
  );

  const items: ProductionAssetNeed[] = needs.map((need) => {
    let bestProject = null as { asset: ProjectAssetRecord; score: number } | null;
    for (const asset of imageProjectAssets) {
      const catOk =
        asset.category === need.targetCategory ||
        (need.kind === 'location' && asset.category === 'camera_designs') ||
        (need.kind === 'prop' && asset.category === 'props_wardrobe');
      const score = scoreAssetMatch(need.name, asset.title, asset.tags, catOk);
      if (score >= 70 && (!bestProject || score > bestProject.score)) {
        bestProject = { asset, score };
      }
    }

    let bestGlobal = null as { asset: GlobalAssetRecord; score: number } | null;
    if (!bestProject) {
      for (const asset of imageGlobalAssets) {
        const catOk = asset.category === need.globalCategory;
        const score = scoreAssetMatch(need.name, asset.title, asset.tags, catOk);
        if (score >= 70 && (!bestGlobal || score > bestGlobal.score)) {
          bestGlobal = { asset, score };
        }
      }
    }

    const status: ProductionAssetStatus = bestProject
      ? 'ready'
      : bestGlobal
        ? 'global_available'
        : 'missing';

    return {
      ...need,
      matchedProjectAsset: bestProject?.asset ?? null,
      matchedGlobalAsset: bestGlobal?.asset ?? null,
      status,
    };
  });

  const readyCount = items.filter((i) => i.status === 'ready').length;
  const globalAvailableCount = items.filter((i) => i.status === 'global_available').length;
  const missingCount = items.filter((i) => i.status === 'missing').length;

  return {
    items,
    total: items.length,
    readyCount,
    globalAvailableCount,
    missingCount,
  };
}

export function toShotReferenceAsset(
  asset: ProjectAssetRecord,
  role: ShotReferenceRole
): ShotReferenceAsset {
  return {
    assetId: asset.id,
    source: asset.source,
    sha256: asset.sha256,
    title: asset.title,
    relPath: asset.relPath,
    role,
  };
}

function mergeReferenceAssets(
  existing: ShotReferenceAsset[],
  additions: ShotReferenceAsset[],
  maxCount = 12
): { merged: ShotReferenceAsset[]; addedCount: number } {
  const seen = new Set(existing.map((r) => r.sha256));
  const merged = [...existing];
  let addedCount = 0;
  for (const item of additions) {
    if (seen.has(item.sha256) || merged.length >= maxCount) continue;
    seen.add(item.sha256);
    merged.push(item);
    addedCount += 1;
  }
  return { merged, addedCount };
}

export interface AutoBindPlan {
  chapterUpdates: Array<{
    chapterId: string;
    defaultReferences: ShotReferenceAsset[];
    addedCount: number;
  }>;
  shotUpdates: Array<{
    shotId: string;
    referenceAssets: ShotReferenceAsset[];
    addedCount: number;
  }>;
  totalAddedRefs: number;
}

export function computeAutoBindPlan(input: {
  chapters: ChapterRecord[];
  shots: ShotRecord[];
  projectAssets: ProjectAssetRecord[];
}): AutoBindPlan {
  const imageAssets = input.projectAssets.filter(
    (a) => a.integrityState !== 'missing' && isImageLikeAsset(a.mimeType, a.relPath)
  );

  const findBestAsset = (kind: ProductionAssetKind, name: string): ShotReferenceAsset | null => {
    if (isPlaceholderName(name)) return null;
    const targetCategory: ProjectAssetCategory =
      kind === 'character' ? 'makeup' : kind === 'location' ? 'blank_scenes' : 'props_wardrobe';
    const role: ShotReferenceRole =
      kind === 'character' ? 'character' : kind === 'location' ? 'scene' : 'prop';

    let best: { asset: ProjectAssetRecord; score: number } | null = null;
    for (const asset of imageAssets) {
      const catOk =
        asset.category === targetCategory ||
        (kind === 'location' && asset.category === 'camera_designs');
      const score = scoreAssetMatch(name, asset.title, asset.tags, catOk);
      if (score >= 70 && (!best || score > best.score)) {
        best = { asset, score };
      }
    }
    return best ? toShotReferenceAsset(best.asset, role) : null;
  };

  const shotUpdates: AutoBindPlan['shotUpdates'] = [];
  const chapterAggregatedRefs = new Map<string, ShotReferenceAsset[]>();
  let totalAddedRefs = 0;

  for (const shot of input.shots) {
    const candidates: ShotReferenceAsset[] = [];
    for (const charName of shot.brief?.characterNames ?? []) {
      const ref = findBestAsset('character', charName);
      if (ref) candidates.push(ref);
    }
    if (shot.brief?.locationName) {
      const venuePrimary = shot.brief.locationName.split(/[·•]/)[0]?.trim() || shot.brief.locationName;
      const ref = findBestAsset('location', venuePrimary);
      if (ref) candidates.push(ref);
    }
    if (shot.brief?.propNote) {
      for (const prop of splitPropNote(shot.brief.propNote)) {
        const ref = findBestAsset('prop', prop);
        if (ref) candidates.push(ref);
      }
    }

    if (candidates.length > 0) {
      const bucket = chapterAggregatedRefs.get(shot.chapterId) ?? [];
      bucket.push(...candidates);
      chapterAggregatedRefs.set(shot.chapterId, bucket);

      const { merged, addedCount } = mergeReferenceAssets(shot.brief?.referenceAssets ?? [], candidates, 12);
      if (addedCount > 0) {
        shotUpdates.push({ shotId: shot.id, referenceAssets: merged, addedCount });
        totalAddedRefs += addedCount;
      }
    }
  }

  const chapterUpdates: AutoBindPlan['chapterUpdates'] = [];
  for (const chapter of input.chapters) {
    const candidates = [...(chapterAggregatedRefs.get(chapter.id) ?? [])];
    const titleSceneRef = findBestAsset('location', chapter.title);
    if (titleSceneRef) candidates.push(titleSceneRef);

    if (candidates.length > 0) {
      const existing = chapter.storyline?.anchorPack?.defaultReferences ?? [];
      const { merged, addedCount } = mergeReferenceAssets(existing, candidates, 12);
      if (addedCount > 0) {
        chapterUpdates.push({ chapterId: chapter.id, defaultReferences: merged, addedCount });
        totalAddedRefs += addedCount;
      }
    }
  }

  return {
    chapterUpdates,
    shotUpdates,
    totalAddedRefs,
  };
}

export interface PlannedShotCameraPatch {
  shotId: string;
  cameraPlateId: string | null;
  frameRoute: ShotFrameRoute;
  inheritPrevFrame: boolean;
  blockingNote: string;
}

const START_END_MOTION_REGEX =
  /推门|开门|关门|走进|走出|冲出|起身|坐下|站起|转身|回头|递给|推过|拿起|放下|举起|跑|奔|追|跌倒|推近|推进|拉远|摇镜|移镜|跟拍|环绕|门被推开|打开|合上|enter|exit|walk|stand|sit|turn|open|close|push|pull|hand|reach/i;

export function planShotCamerasAndBlocking(input: {
  shots: ShotRecord[];
  cameras: SceneBlenderCameraPlate[];
}): PlannedShotCameraPatch[] {
  const { shots, cameras } = input;
  const sortedShots = [...shots].sort((a, b) => a.sortOrder - b.sortOrder || a.shotNo - b.shotNo);

  const wideCams = cameras.filter((c) => c.role === 'master_wide');
  const otsCams = cameras.filter((c) => c.role === 'ots');
  const reverseCams = cameras.filter((c) => c.role === 'reverse');
  const cuCams = cameras.filter((c) => c.role === 'closeup');
  const detailCams = cameras.filter((c) => c.role === 'detail');
  const fallbackCam = wideCams[0] ?? cameras[0] ?? null;

  // Map primary speakers to stable A/B slots to uphold the 180-degree axis rule
  const speakerOrder: string[] = [];
  for (const shot of sortedShots) {
    const primary = shot.brief?.characterNames?.[0]?.trim();
    if (primary && !isPlaceholderName(primary) && !speakerOrder.includes(primary)) {
      speakerOrder.push(primary);
    }
  }

  let prevCameraId: string | null = null;
  let prevSpeaker: string | null = null;

  return sortedShots.map((shot, idx) => {
    const framing = (shot.brief?.framing ?? '').trim().toUpperCase();
    const primarySpeaker = shot.brief?.characterNames?.[0]?.trim() || null;
    const speakerSlot = primarySpeaker ? Math.max(0, speakerOrder.indexOf(primarySpeaker)) % 2 : idx % 2;

    let chosenCam: SceneBlenderCameraPlate | null = fallbackCam;
    if (cameras.length > 0) {
      if (framing === 'EWS' || framing === 'WS' || idx === 0) {
        chosenCam = wideCams[0] ?? fallbackCam;
      } else if (framing === 'ECU') {
        chosenCam = detailCams[0] ?? cuCams[speakerSlot] ?? cuCams[0] ?? fallbackCam;
      } else if (framing === 'CU') {
        chosenCam = cuCams[speakerSlot] ?? cuCams[0] ?? reverseCams[0] ?? fallbackCam;
      } else if (framing === 'OTS') {
        if (speakerSlot === 1 && reverseCams[0]) {
          chosenCam = reverseCams[0];
        } else {
          chosenCam = otsCams[speakerSlot] ?? otsCams[0] ?? reverseCams[0] ?? fallbackCam;
        }
      } else if (framing === 'MS' || framing === 'MCU') {
        if (speakerSlot === 1 && reverseCams[0]) {
          chosenCam = reverseCams[0];
        } else {
          chosenCam = otsCams[0] ?? wideCams[0] ?? fallbackCam;
        }
      } else if (primarySpeaker && prevSpeaker && primarySpeaker !== prevSpeaker) {
        chosenCam = reverseCams[0] ?? cuCams[speakerSlot] ?? otsCams[0] ?? fallbackCam;
      }
    }

    const combinedMotionText = [
      shot.title ?? '',
      shot.brief?.prompt ?? '',
      shot.brief?.cameraMove ?? '',
    ].join(' ');
    const needsStartEnd = START_END_MOTION_REGEX.test(combinedMotionText);
    const frameRoute: ShotFrameRoute = needsStartEnd ? 'start_end' : 'start_only';

    const cameraPlateId = chosenCam?.id ?? null;
    const inheritPrevFrame = Boolean(
      idx > 0 && cameraPlateId && prevCameraId && cameraPlateId === prevCameraId
    );

    const blockingParts = [
      chosenCam ? `机位：${chosenCam.label}` : '',
      shot.brief?.characterNames && shot.brief.characterNames.length > 0
        ? `站位角色：${shot.brief.characterNames.join('、')}`
        : '空景构图',
      frameRoute === 'start_end' ? '模式：首尾帧（含位移/状态变化）' : '模式：单首帧（情绪/对白自然演进）',
      inheritPrevFrame ? '连戏：继承上一镜尾帧' : '',
    ].filter(Boolean);

    prevCameraId = cameraPlateId;
    prevSpeaker = primarySpeaker;

    return {
      shotId: shot.id,
      cameraPlateId,
      frameRoute,
      inheritPrevFrame,
      blockingNote: blockingParts.join(' · '),
    };
  });
}
