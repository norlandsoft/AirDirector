import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  CommitSplitUnitsInputSchema,
  CreateScriptUnitInputSchema,
  GENRE_PRESETS,
  LockUnitInputSchema,
  MergeUnitsInputSchema,
  ProjectScriptDocSchema,
  ProjectScriptIndexV2Schema,
  SCRIPT_PRESET_PROFILES,
  SaveScriptIndexPatchSchema,
  SaveUnitContentInputSchema,
  SplitUnitInputSchema,
  UpdateScriptUnitMetaInputSchema,
  countNonWhitespaceChars,
  estimateScriptDurationSec,
  type CommitSplitUnitsInput,
  type CreateScriptUnitInput,
  type ExportShootingScriptResult,
  type ImportedTextFilePayload,
  type LockUnitInput,
  type MergeUnitsInput,
  type PresetId,
  type ProjectScriptIndexV2,
  type SaveScriptIndexPatch,
  type SaveUnitContentInput,
  type ScriptImportRecord,
  type ScriptStructureMode,
  type ScriptUnitContent,
  type ScriptUnitMeta,
  type SplitUnitInput,
  type UpdateScriptUnitMetaInput,
} from '@airdirector/shared';
import { sha256String } from './hashing.js';
import { RelativePathGuard } from './path-guard.js';
import { readProjectJson, writeJsonAtomic } from './workspace.js';

export const MAX_IMPORT_TEXT_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_IMPORT_TEXT_EXTS = new Set(['.txt', '.md', '.markdown', '.text']);

const INDEX_REL_PATH = '01_brief/story_script.json';
const V1_BACKUP_REL_PATH = '01_brief/story_script.v1.bak.json';
const SOURCES_DIR_REL = '01_brief/sources';
const STORY_DIR_REL = '01_brief/story';
const SCRIPTS_DIR_REL = '01_brief/scripts';
const EXPORTS_DIR_REL = '01_brief/exports';

function ensureDir(absDir: string): void {
  if (!fs.existsSync(absDir)) {
    fs.mkdirSync(absDir, { recursive: true });
  }
}

function writeTextAtomic(absPath: string, content: string): void {
  ensureDir(path.dirname(absPath));
  const tmpPath = path.join(
    path.dirname(absPath),
    `.${path.basename(absPath)}.${process.pid}.${Date.now()}.tmp`
  );
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, absPath);
}

function readTextIfExists(projectRoot: string, relPath: string | null): string {
  if (!relPath) return '';
  const absPath = RelativePathGuard.resolveInsideProject(projectRoot, relPath);
  if (!fs.existsSync(absPath)) return '';
  return fs.readFileSync(absPath, 'utf8');
}

function formatVersionTag(version: number): string {
  return `v${String(Math.max(1, version)).padStart(3, '0')}`;
}

function sanitizeFileSlug(name: string): string {
  const base = path.basename(name, path.extname(name));
  const cleaned = base
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'story';
}

/**
 * Decodes external plain-text buffers exported by Gemini, Doubao, Windows Notepad, etc.
 * Supports UTF-8 (with or without BOM), UTF-16 LE/BE, and falls back to GB18030 for legacy Chinese TXT.
 */
export function decodeTextBuffer(buffer: Buffer): { text: string; encoding: string } {
  if (buffer.length > MAX_IMPORT_TEXT_BYTES) {
    throw new Error(
      `Text file exceeds maximum allowed size of ${Math.round(MAX_IMPORT_TEXT_BYTES / 1024 / 1024)} MB.`
    );
  }

  // UTF-8 BOM
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    const text = new TextDecoder('utf-8').decode(buffer.subarray(3));
    return { text: text.replace(/\r\n?/g, '\n'), encoding: 'utf-8-bom' };
  }

  // UTF-16 LE BOM
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    const text = new TextDecoder('utf-16le').decode(buffer.subarray(2));
    return { text: text.replace(/\r\n?/g, '\n'), encoding: 'utf-16le' };
  }

  // UTF-16 BE BOM
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const text = new TextDecoder('utf-16be').decode(buffer.subarray(2));
    return { text: text.replace(/\r\n?/g, '\n'), encoding: 'utf-16be' };
  }

  // Strict UTF-8 first
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { text: text.replace(/\r\n?/g, '\n'), encoding: 'utf-8' };
  } catch {
    // Fallback to GB18030 (superset of GBK / GB2312)
    try {
      const text = new TextDecoder('gb18030').decode(buffer);
      return { text: text.replace(/\r\n?/g, '\n'), encoding: 'gb18030' };
    } catch {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      return { text: text.replace(/\r\n?/g, '\n'), encoding: 'utf-8-lossy' };
    }
  }
}

function getCodePrefixForMode(preset: PresetId, structureMode: ScriptStructureMode): string {
  if (structureMode === 'reel') return 'REEL';
  if (structureMode === 'episodic') return 'CH';
  return SCRIPT_PRESET_PROFILES[preset]?.codePrefix ?? 'SEG';
}

function allocateUnitId(units: ScriptUnitMeta[]): string {
  const used = new Set(units.map((u) => u.id));
  let seq = units.length + 1;
  while (used.has(`u${String(seq).padStart(2, '0')}`)) {
    seq += 1;
  }
  return `u${String(seq).padStart(2, '0')}`;
}

function allocateUnitCode(
  units: ScriptUnitMeta[],
  prefix: string,
  preferredSeq?: number
): string {
  const used = new Set(units.map((u) => u.code));
  let seq = preferredSeq ?? units.length + 1;
  while (used.has(`${prefix}${String(seq).padStart(2, '0')}`)) {
    seq += 1;
  }
  return `${prefix}${String(seq).padStart(2, '0')}`;
}

function getProjectPresetSafe(projectRoot: string): {
  preset: PresetId;
  title: string;
  description: string;
  projectId: string;
} {
  try {
    const pj = readProjectJson(projectRoot);
    return {
      preset: pj.preset,
      title: pj.title,
      description: pj.description ?? '',
      projectId: pj.project_id,
    };
  } catch {
    return {
      preset: 'film',
      title: '',
      description: '',
      projectId: 'project',
    };
  }
}

export class ProjectScriptService {
  private static writeIndex(projectRoot: string, index: ProjectScriptIndexV2): ProjectScriptIndexV2 {
    const validated = ProjectScriptIndexV2Schema.parse({
      ...index,
      updatedAt: new Date().toISOString(),
    });
    const indexPath = RelativePathGuard.resolveInsideProject(projectRoot, INDEX_REL_PATH);
    ensureDir(path.dirname(indexPath));
    writeJsonAtomic(indexPath, validated);
    return validated;
  }

  private static createInitialIndex(projectRoot: string): ProjectScriptIndexV2 {
    const meta = getProjectPresetSafe(projectRoot);
    const profile = SCRIPT_PRESET_PROFILES[meta.preset];
    const now = new Date().toISOString();
    const defaultTitle =
      profile.defaultStructure === 'reel'
        ? meta.title || '主序列'
        : profile.preset === 'film'
          ? '第 1 章'
          : `第 1 ${profile.unitLabelZh}`;

    const initialUnit: ScriptUnitMeta = {
      id: 'u01',
      code: `${profile.codePrefix}01`,
      title: defaultTitle,
      sortOrder: 0,
      sourceRelPath: null,
      sourceSha256: null,
      sourceCharCount: 0,
      expandedRelPath: null,
      storyHash: null,
      storySummary: '',
      storyStatus: 'empty',
      storyCharCount: 0,
      scriptVersion: 1,
      scriptRelPath: null,
      derivedFromStoryHash: null,
      scriptStatus: 'empty',
      scriptCharCount: 0,
      estimatedDurationSec: 0,
      updatedAt: now,
    };

    return ProjectScriptIndexV2Schema.parse({
      schemaVersion: '2.0',
      structureMode: profile.defaultStructure,
      title: meta.title,
      bible: {
        logline: meta.description,
        styleNotes: '',
        charactersNote: '',
        worldNotes: '',
      },
      imports: [],
      units: [initialUnit],
      updatedAt: now,
    });
  }

  /**
   * Loads `01_brief/story_script.json` as v2.0.
   * Automatically performs a lossless migration from v1.0 (keeping `story_script.v1.bak.json`).
   */
  static getIndex(projectRoot: string): ProjectScriptIndexV2 {
    const indexPath = RelativePathGuard.resolveInsideProject(projectRoot, INDEX_REL_PATH);
    if (!fs.existsSync(indexPath)) {
      const initial = ProjectScriptService.createInitialIndex(projectRoot);
      return ProjectScriptService.writeIndex(projectRoot, initial);
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    } catch {
      const initial = ProjectScriptService.createInitialIndex(projectRoot);
      return ProjectScriptService.writeIndex(projectRoot, initial);
    }

    if (
      typeof rawJson === 'object' &&
      rawJson !== null &&
      (rawJson as Record<string, unknown>).schemaVersion === '2.0'
    ) {
      return ProjectScriptIndexV2Schema.parse(rawJson);
    }

    // Lossless migration from v1.0 ProjectScriptDoc
    const v1Parsed = ProjectScriptDocSchema.safeParse(rawJson);
    if (!v1Parsed.success) {
      const initial = ProjectScriptService.createInitialIndex(projectRoot);
      return ProjectScriptService.writeIndex(projectRoot, initial);
    }

    const v1 = v1Parsed.data;
    const backupPath = RelativePathGuard.resolveInsideProject(projectRoot, V1_BACKUP_REL_PATH);
    if (!fs.existsSync(backupPath)) {
      writeJsonAtomic(backupPath, v1);
    }

    const meta = getProjectPresetSafe(projectRoot);
    const profile = SCRIPT_PRESET_PROFILES[meta.preset];
    const now = new Date().toISOString();

    let expandedRelPath: string | null = null;
    let storyHash: string | null = null;
    let storyCharCount = 0;
    let storyStatus: ScriptUnitMeta['storyStatus'] = 'empty';

    if (v1.storyOutline.trim()) {
      expandedRelPath = `${STORY_DIR_REL}/u01_expanded.md`;
      writeTextAtomic(
        RelativePathGuard.resolveInsideProject(projectRoot, expandedRelPath),
        v1.storyOutline
      );
      storyHash = sha256String(v1.storyOutline.trim());
      storyCharCount = countNonWhitespaceChars(v1.storyOutline);
      storyStatus = 'expanded';
    }

    let scriptRelPath: string | null = null;
    let scriptCharCount = 0;
    let estimatedDurationSec = 0;
    let scriptStatus: ScriptUnitMeta['scriptStatus'] = 'empty';
    let derivedFromStoryHash: string | null = null;

    if (v1.scriptMarkdown.trim()) {
      scriptRelPath = `${SCRIPTS_DIR_REL}/u01_v001.md`;
      writeTextAtomic(
        RelativePathGuard.resolveInsideProject(projectRoot, scriptRelPath),
        v1.scriptMarkdown
      );
      scriptCharCount = countNonWhitespaceChars(v1.scriptMarkdown);
      estimatedDurationSec = estimateScriptDurationSec(v1.scriptMarkdown);
      scriptStatus = 'draft';
      derivedFromStoryHash = storyHash;
    }

    const migrated: ProjectScriptIndexV2 = ProjectScriptIndexV2Schema.parse({
      schemaVersion: '2.0',
      structureMode: profile.defaultStructure,
      title: v1.title || meta.title,
      bible: {
        logline: v1.logline || meta.description,
        styleNotes: v1.styleNotes,
        charactersNote: v1.charactersNote,
        worldNotes: '',
      },
      imports: [],
      units: [
        {
          id: 'u01',
          code: `${profile.codePrefix}01`,
          title: v1.title || (profile.defaultStructure === 'reel' ? '主序列' : '第 1 章'),
          sortOrder: 0,
          sourceRelPath: null,
          sourceSha256: null,
          sourceCharCount: 0,
          expandedRelPath,
          storyHash,
          storySummary: '',
          storyStatus,
          storyCharCount,
          scriptVersion: 1,
          scriptRelPath,
          derivedFromStoryHash,
          scriptStatus,
          scriptCharCount,
          estimatedDurationSec,
          updatedAt: v1.updatedAt || now,
        },
      ],
      updatedAt: now,
    });

    return ProjectScriptService.writeIndex(projectRoot, migrated);
  }

  static saveIndexMeta(projectRoot: string, rawPatch: SaveScriptIndexPatch): ProjectScriptIndexV2 {
    const patch = SaveScriptIndexPatchSchema.parse(rawPatch);
    const current = ProjectScriptService.getIndex(projectRoot);
    const next: ProjectScriptIndexV2 = {
      ...current,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.structureMode !== undefined ? { structureMode: patch.structureMode } : {}),
      bible: {
        ...current.bible,
        ...(patch.bible ?? {}),
      },
    };
    return ProjectScriptService.writeIndex(projectRoot, next);
  }

  static listScriptVersions(projectRoot: string, unitId: string): number[] {
    const scriptsDir = RelativePathGuard.resolveInsideProject(projectRoot, SCRIPTS_DIR_REL);
    if (!fs.existsSync(scriptsDir)) return [];
    const regex = new RegExp(`^${unitId}_v(\\d{3})\\.md$`);
    const versions: number[] = [];
    for (const name of fs.readdirSync(scriptsDir)) {
      const m = name.match(regex);
      if (m?.[1]) {
        versions.push(Number.parseInt(m[1], 10));
      }
    }
    return versions.sort((a, b) => a - b);
  }

  static readUnitContent(projectRoot: string, unitId: string): ScriptUnitContent {
    const index = ProjectScriptService.getIndex(projectRoot);
    const unit = index.units.find((u) => u.id === unitId);
    if (!unit) {
      throw new Error(`Script unit not found: "${unitId}"`);
    }
    return {
      unitId: unit.id,
      sourceText: readTextIfExists(projectRoot, unit.sourceRelPath),
      expandedText: readTextIfExists(projectRoot, unit.expandedRelPath),
      scriptText: readTextIfExists(projectRoot, unit.scriptRelPath),
      scriptVersions: ProjectScriptService.listScriptVersions(projectRoot, unit.id),
    };
  }

  static readUnitScriptVersion(projectRoot: string, unitId: string, version: number): string {
    const index = ProjectScriptService.getIndex(projectRoot);
    const unit = index.units.find((u) => u.id === unitId);
    if (!unit) {
      throw new Error(`Script unit not found: "${unitId}"`);
    }
    const relPath = RelativePathGuard.assertValidRelPath(
      `${SCRIPTS_DIR_REL}/${unit.id}_${formatVersionTag(version)}.md`
    );
    return readTextIfExists(projectRoot, relPath);
  }

  static saveUnitContent(
    projectRoot: string,
    rawInput: SaveUnitContentInput
  ): { index: ProjectScriptIndexV2; content: ScriptUnitContent } {
    const input = SaveUnitContentInputSchema.parse(rawInput);
    const index = ProjectScriptService.getIndex(projectRoot);
    const unitIdx = index.units.findIndex((u) => u.id === input.unitId);
    if (unitIdx === -1) {
      throw new Error(`Script unit not found: "${input.unitId}"`);
    }

    const unit = { ...index.units[unitIdx]! };
    const normalized = input.content.replace(/\r\n?/g, '\n');
    const now = new Date().toISOString();

    if (input.field === 'source') {
      if (unit.storyStatus === 'locked') {
        throw new Error('该章节故事已锁定，请先解锁后再修改。');
      }
      const relPath = RelativePathGuard.assertValidRelPath(
        `${STORY_DIR_REL}/${unit.id}_source.md`
      );
      writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, relPath), normalized);
      unit.sourceRelPath = relPath;
      unit.sourceSha256 = normalized.trim() ? sha256String(normalized.trim()) : null;
      unit.sourceCharCount = countNonWhitespaceChars(normalized);

      const expandedText = readTextIfExists(projectRoot, unit.expandedRelPath);
      const effectiveStory = expandedText.trim() || normalized.trim();
      unit.storyHash = effectiveStory ? sha256String(effectiveStory) : null;
      unit.storyCharCount = countNonWhitespaceChars(effectiveStory);
      unit.storyStatus = expandedText.trim()
        ? 'expanded'
        : normalized.trim()
          ? 'raw'
          : 'empty';

      if (
        unit.scriptStatus === 'draft' &&
        unit.derivedFromStoryHash &&
        unit.storyHash !== unit.derivedFromStoryHash
      ) {
        unit.scriptStatus = 'stale';
      }
    } else if (input.field === 'expanded') {
      if (unit.storyStatus === 'locked') {
        throw new Error('该章节故事已锁定，请先解锁后再修改。');
      }
      const relPath = RelativePathGuard.assertValidRelPath(
        `${STORY_DIR_REL}/${unit.id}_expanded.md`
      );
      writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, relPath), normalized);
      unit.expandedRelPath = relPath;

      const sourceText = readTextIfExists(projectRoot, unit.sourceRelPath);
      const effectiveStory = normalized.trim() || sourceText.trim();
      unit.storyHash = effectiveStory ? sha256String(effectiveStory) : null;
      unit.storyCharCount = countNonWhitespaceChars(effectiveStory);
      unit.storyStatus = normalized.trim()
        ? 'expanded'
        : sourceText.trim()
          ? 'raw'
          : 'empty';

      if (
        unit.scriptStatus === 'draft' &&
        unit.derivedFromStoryHash &&
        unit.storyHash !== unit.derivedFromStoryHash
      ) {
        unit.scriptStatus = 'stale';
      }
    } else {
      if (unit.scriptStatus === 'locked') {
        throw new Error('该章节剧本已锁定（只读保护），请先解锁并递增版本号后再编辑。');
      }
      const relPath = RelativePathGuard.assertValidRelPath(
        `${SCRIPTS_DIR_REL}/${unit.id}_${formatVersionTag(unit.scriptVersion)}.md`
      );
      writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, relPath), normalized);
      unit.scriptRelPath = relPath;
      unit.scriptCharCount = countNonWhitespaceChars(normalized);
      unit.estimatedDurationSec = estimateScriptDurationSec(normalized);
      if (normalized.trim()) {
        unit.scriptStatus = 'draft';
        unit.derivedFromStoryHash = unit.storyHash;
      } else {
        unit.scriptStatus = 'empty';
        unit.derivedFromStoryHash = null;
      }
    }

    if (input.storySummary !== undefined) {
      unit.storySummary = input.storySummary;
    }
    unit.updatedAt = now;

    const nextUnits = [...index.units];
    nextUnits[unitIdx] = unit;
    const savedIndex = ProjectScriptService.writeIndex(projectRoot, {
      ...index,
      units: nextUnits,
    });
    const content = ProjectScriptService.readUnitContent(projectRoot, unit.id);
    return { index: savedIndex, content };
  }

  static createUnit(
    projectRoot: string,
    rawInput: CreateScriptUnitInput
  ): { index: ProjectScriptIndexV2; unitId: string } {
    const input = CreateScriptUnitInputSchema.parse(rawInput);
    const index = ProjectScriptService.getIndex(projectRoot);
    const meta = getProjectPresetSafe(projectRoot);
    const prefix = getCodePrefixForMode(meta.preset, index.structureMode);
    const id = allocateUnitId(index.units);
    const code = allocateUnitCode(index.units, prefix);
    const now = new Date().toISOString();

    let sourceRelPath: string | null = null;
    let sourceSha256: string | null = null;
    let sourceCharCount = 0;
    let storyHash: string | null = null;
    let storyStatus: ScriptUnitMeta['storyStatus'] = 'empty';
    let storyCharCount = 0;

    if (input.sourceText?.trim()) {
      const normalized = input.sourceText.replace(/\r\n?/g, '\n');
      sourceRelPath = RelativePathGuard.assertValidRelPath(`${STORY_DIR_REL}/${id}_source.md`);
      writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, sourceRelPath), normalized);
      sourceSha256 = sha256String(normalized.trim());
      sourceCharCount = countNonWhitespaceChars(normalized);
      storyHash = sourceSha256;
      storyCharCount = sourceCharCount;
      storyStatus = 'raw';
    }

    const newUnit: ScriptUnitMeta = {
      id,
      code,
      title: input.title.trim(),
      sortOrder: index.units.length,
      sourceRelPath,
      sourceSha256,
      sourceCharCount,
      expandedRelPath: null,
      storyHash,
      storySummary: '',
      storyStatus,
      storyCharCount,
      scriptVersion: 1,
      scriptRelPath: null,
      derivedFromStoryHash: null,
      scriptStatus: 'empty',
      scriptCharCount: 0,
      estimatedDurationSec: 0,
      updatedAt: now,
    };

    const nextUnits = [...index.units];
    if (input.insertAfterId) {
      const idx = nextUnits.findIndex((u) => u.id === input.insertAfterId);
      if (idx !== -1) {
        nextUnits.splice(idx + 1, 0, newUnit);
      } else {
        nextUnits.push(newUnit);
      }
    } else {
      nextUnits.push(newUnit);
    }

    const renumbered = nextUnits.map((u, i) => ({ ...u, sortOrder: i }));
    const saved = ProjectScriptService.writeIndex(projectRoot, {
      ...index,
      units: renumbered,
    });
    return { index: saved, unitId: id };
  }

  static updateUnitMeta(
    projectRoot: string,
    rawInput: UpdateScriptUnitMetaInput
  ): ProjectScriptIndexV2 {
    const input = UpdateScriptUnitMetaInputSchema.parse(rawInput);
    const index = ProjectScriptService.getIndex(projectRoot);
    const idx = index.units.findIndex((u) => u.id === input.unitId);
    if (idx === -1) {
      throw new Error(`Script unit not found: "${input.unitId}"`);
    }
    const nextUnits = [...index.units];
    nextUnits[idx] = {
      ...nextUnits[idx]!,
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.storySummary !== undefined ? { storySummary: input.storySummary } : {}),
      updatedAt: new Date().toISOString(),
    };
    return ProjectScriptService.writeIndex(projectRoot, { ...index, units: nextUnits });
  }

  static deleteUnit(projectRoot: string, unitId: string): ProjectScriptIndexV2 {
    const index = ProjectScriptService.getIndex(projectRoot);
    const remaining = index.units.filter((u) => u.id !== unitId);
    if (remaining.length === index.units.length) {
      throw new Error(`Script unit not found: "${unitId}"`);
    }
    const renumbered = remaining.map((u, i) => ({ ...u, sortOrder: i }));
    return ProjectScriptService.writeIndex(projectRoot, {
      ...index,
      units: renumbered,
    });
  }

  static reorderUnits(projectRoot: string, orderedUnitIds: string[]): ProjectScriptIndexV2 {
    const index = ProjectScriptService.getIndex(projectRoot);
    const map = new Map(index.units.map((u) => [u.id, u]));
    const reordered: ScriptUnitMeta[] = [];

    for (const id of orderedUnitIds) {
      const u = map.get(id);
      if (u) {
        reordered.push(u);
        map.delete(id);
      }
    }
    for (const leftover of map.values()) {
      reordered.push(leftover);
    }

    const finalUnits = reordered.map((u, i) => ({ ...u, sortOrder: i }));
    return ProjectScriptService.writeIndex(projectRoot, { ...index, units: finalUnits });
  }

  static mergeUnits(projectRoot: string, rawInput: MergeUnitsInput): ProjectScriptIndexV2 {
    const input = MergeUnitsInputSchema.parse(rawInput);
    if (input.firstUnitId === input.secondUnitId) {
      throw new Error('Cannot merge a chapter with itself.');
    }
    const index = ProjectScriptService.getIndex(projectRoot);
    const first = index.units.find((u) => u.id === input.firstUnitId);
    const second = index.units.find((u) => u.id === input.secondUnitId);
    if (!first || !second) {
      throw new Error('Target chapters for merge were not found.');
    }
    if (first.storyStatus === 'locked' || first.scriptStatus === 'locked') {
      throw new Error('目标章节已锁定，请先解锁后再合并。');
    }

    const firstContent = ProjectScriptService.readUnitContent(projectRoot, first.id);
    const secondContent = ProjectScriptService.readUnitContent(projectRoot, second.id);

    const mergedSource = [firstContent.sourceText.trim(), secondContent.sourceText.trim()]
      .filter(Boolean)
      .join('\n\n');
    const mergedExpanded = [firstContent.expandedText.trim(), secondContent.expandedText.trim()]
      .filter(Boolean)
      .join('\n\n');
    const mergedScript = [firstContent.scriptText.trim(), secondContent.scriptText.trim()]
      .filter(Boolean)
      .join('\n\n');

    if (mergedSource) {
      ProjectScriptService.saveUnitContent(projectRoot, {
        unitId: first.id,
        field: 'source',
        content: mergedSource,
      });
    }
    if (mergedExpanded) {
      ProjectScriptService.saveUnitContent(projectRoot, {
        unitId: first.id,
        field: 'expanded',
        content: mergedExpanded,
      });
    }
    if (mergedScript) {
      ProjectScriptService.saveUnitContent(projectRoot, {
        unitId: first.id,
        field: 'script',
        content: mergedScript,
      });
    }

    return ProjectScriptService.deleteUnit(projectRoot, second.id);
  }

  static splitUnit(
    projectRoot: string,
    rawInput: SplitUnitInput
  ): { index: ProjectScriptIndexV2; newUnitId: string } {
    const input = SplitUnitInputSchema.parse(rawInput);
    const index = ProjectScriptService.getIndex(projectRoot);
    const unit = index.units.find((u) => u.id === input.unitId);
    if (!unit) {
      throw new Error(`Script unit not found: "${input.unitId}"`);
    }
    if (
      (input.stage === 'story' && unit.storyStatus === 'locked') ||
      (input.stage === 'script' && unit.scriptStatus === 'locked')
    ) {
      throw new Error('当前章节已锁定，请先解锁后再拆分。');
    }

    const content = ProjectScriptService.readUnitContent(projectRoot, unit.id);
    const targetField: 'source' | 'expanded' | 'script' =
      input.stage === 'script'
        ? 'script'
        : content.expandedText.trim()
          ? 'expanded'
          : 'source';
    const rawText =
      targetField === 'script'
        ? content.scriptText
        : targetField === 'expanded'
          ? content.expandedText
          : content.sourceText;

    if (input.splitOffset <= 0 || input.splitOffset >= rawText.length) {
      throw new Error('Split offset must be strictly inside the chapter text.');
    }

    const partA = rawText.slice(0, input.splitOffset).trim();
    const partB = rawText.slice(input.splitOffset).trim();
    if (!partA || !partB) {
      throw new Error('拆分点两侧必须都包含非空文本。');
    }

    ProjectScriptService.saveUnitContent(projectRoot, {
      unitId: unit.id,
      field: targetField,
      content: partA,
    });

    const created = ProjectScriptService.createUnit(projectRoot, {
      title: input.newTitle?.trim() || `${unit.title}（续）`,
      insertAfterId: unit.id,
      ...(targetField === 'source' ? { sourceText: partB } : {}),
    });

    if (targetField !== 'source') {
      const saved = ProjectScriptService.saveUnitContent(projectRoot, {
        unitId: created.unitId,
        field: targetField,
        content: partB,
      });
      return { index: saved.index, newUnitId: created.unitId };
    }

    return { index: created.index, newUnitId: created.unitId };
  }

  /**
   * Locks or unlocks a unit stage.
   * Unlocking a locked script preserves the previous snapshot file (`v001`) untouched
   * and advances `scriptVersion` (`v002`) with a cloned working file.
   */
  static lockUnit(
    projectRoot: string,
    rawInput: LockUnitInput
  ): { index: ProjectScriptIndexV2; content: ScriptUnitContent } {
    const input = LockUnitInputSchema.parse(rawInput);
    const index = ProjectScriptService.getIndex(projectRoot);
    const unitIdx = index.units.findIndex((u) => u.id === input.unitId);
    if (unitIdx === -1) {
      throw new Error(`Script unit not found: "${input.unitId}"`);
    }

    const unit = { ...index.units[unitIdx]! };
    const now = new Date().toISOString();

    if (input.stage === 'story') {
      if (input.locked) {
        if (unit.storyStatus === 'empty') {
          throw new Error('空白章节无法锁定，请先导入或编写内容。');
        }
        unit.storyStatus = 'locked';
      } else if (unit.storyStatus === 'locked') {
        const content = ProjectScriptService.readUnitContent(projectRoot, unit.id);
        unit.storyStatus = content.expandedText.trim()
          ? 'expanded'
          : content.sourceText.trim()
            ? 'raw'
            : 'empty';
      }
    } else {
      if (input.locked) {
        if (unit.scriptStatus === 'empty') {
          throw new Error('空白剧本无法锁定，请先转换或编写剧本。');
        }
        unit.scriptStatus = 'locked';
      } else if (unit.scriptStatus === 'locked') {
        const currentScript = readTextIfExists(projectRoot, unit.scriptRelPath);
        const nextVersion = unit.scriptVersion + 1;
        const nextRelPath = RelativePathGuard.assertValidRelPath(
          `${SCRIPTS_DIR_REL}/${unit.id}_${formatVersionTag(nextVersion)}.md`
        );
        writeTextAtomic(
          RelativePathGuard.resolveInsideProject(projectRoot, nextRelPath),
          currentScript
        );
        unit.scriptVersion = nextVersion;
        unit.scriptRelPath = nextRelPath;
        unit.scriptStatus =
          unit.storyHash &&
          unit.derivedFromStoryHash &&
          unit.storyHash !== unit.derivedFromStoryHash
            ? 'stale'
            : currentScript.trim()
              ? 'draft'
              : 'empty';
      }
    }

    unit.updatedAt = now;
    const nextUnits = [...index.units];
    nextUnits[unitIdx] = unit;
    const savedIndex = ProjectScriptService.writeIndex(projectRoot, {
      ...index,
      units: nextUnits,
    });
    return {
      index: savedIndex,
      content: ProjectScriptService.readUnitContent(projectRoot, unit.id),
    };
  }

  /**
   * Imports an external local plain-text novel/essay file (.txt / .md),
   * decodes UTF-8 or GB18030 cleanly, archives an immutable copy to `01_brief/sources/`,
   * and returns the decoded text + SHA-256 metadata for the split preview modal.
   */
  static archiveImportedTextFile(
    projectRoot: string,
    sourceAbsPath: string
  ): ImportedTextFilePayload {
    const ext = path.extname(sourceAbsPath).toLowerCase();
    if (!ALLOWED_IMPORT_TEXT_EXTS.has(ext)) {
      throw new Error(
        `不支持的文件格式 "${ext || '未知'}"，目前支持纯文本文件：.txt、.md`
      );
    }

    const stat = fs.statSync(sourceAbsPath);
    if (!stat.isFile()) {
      throw new Error('所选路径不是普通文件。');
    }
    if (stat.size > MAX_IMPORT_TEXT_BYTES) {
      throw new Error('导入文件超过 10 MB 限制，请拆分后分批导入。');
    }

    const buffer = fs.readFileSync(sourceAbsPath);
    const { text, encoding } = decodeTextBuffer(buffer);
    const originalFileName = path.basename(sourceAbsPath);
    return ProjectScriptService.persistArchivedSource(projectRoot, originalFileName, text, encoding);
  }

  /**
   * Archives raw text pasted from Gemini / Doubao clipboard into `01_brief/sources/`.
   */
  static archivePastedText(
    projectRoot: string,
    input: { fileName?: string; text: string }
  ): ImportedTextFilePayload {
    const normalized = input.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (!normalized.trim()) {
      throw new Error('粘贴的文本内容为空。');
    }
    if (Buffer.byteLength(normalized, 'utf8') > MAX_IMPORT_TEXT_BYTES) {
      throw new Error('粘贴文本超过 10 MB 限制。');
    }
    const fileName = input.fileName?.trim() || 'pasted_story.txt';
    return ProjectScriptService.persistArchivedSource(projectRoot, fileName, normalized, 'utf-8');
  }

  private static persistArchivedSource(
    projectRoot: string,
    fileName: string,
    text: string,
    encoding: string
  ): ImportedTextFilePayload {
    const sha256 = sha256String(text);
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const slug = sanitizeFileSlug(fileName);
    const shortHash = sha256.slice(0, 8);
    const relPath = RelativePathGuard.assertValidRelPath(
      `${SOURCES_DIR_REL}/${stamp}_${slug}_${shortHash}.txt`
    );

    writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, relPath), text);
    const charCount = countNonWhitespaceChars(text);
    const importRecord: ScriptImportRecord = {
      id: `imp_${crypto.randomBytes(4).toString('hex')}`,
      fileName,
      relPath,
      sha256,
      encoding,
      charCount,
      importedAt: new Date().toISOString(),
    };

    return {
      fileName,
      text,
      encoding,
      sha256,
      relPath,
      charCount,
      importRecord,
    };
  }

  /**
   * Commits user-reviewed split chapters from the Import Modal into `01_brief/story/` and index.
   */
  static commitSplitUnits(
    projectRoot: string,
    rawInput: CommitSplitUnitsInput
  ): ProjectScriptIndexV2 {
    const input = CommitSplitUnitsInputSchema.parse(rawInput);
    const current = ProjectScriptService.getIndex(projectRoot);
    const meta = getProjectPresetSafe(projectRoot);
    const now = new Date().toISOString();

    // Auto-upgrade from reel to episodic/segmented when importing multiple chapters
    let nextStructureMode: ScriptStructureMode = current.structureMode;
    if (input.units.length > 1 && nextStructureMode === 'reel') {
      nextStructureMode = meta.preset === 'film' ? 'episodic' : 'segmented';
    }
    const prefix = getCodePrefixForMode(meta.preset, nextStructureMode);

    const baseUnits: ScriptUnitMeta[] =
      input.mode === 'replace'
        ? []
        : current.units.filter(
            (u) => !(u.storyStatus === 'empty' && u.scriptStatus === 'empty')
          );

    const createdUnits: ScriptUnitMeta[] = [];
    const workingList = [...baseUnits];

    for (const draft of input.units) {
      const id = allocateUnitId(workingList);
      const code = allocateUnitCode(workingList, prefix);
      const normalized = draft.sourceText.replace(/\r\n?/g, '\n').trim();
      const sourceRelPath = RelativePathGuard.assertValidRelPath(
        `${STORY_DIR_REL}/${id}_source.md`
      );
      writeTextAtomic(RelativePathGuard.resolveInsideProject(projectRoot, sourceRelPath), normalized);

      const sha = normalized ? sha256String(normalized) : null;
      const chars = countNonWhitespaceChars(normalized);
      const unit: ScriptUnitMeta = {
        id,
        code,
        title: draft.title.trim(),
        sortOrder: workingList.length,
        sourceRelPath,
        sourceSha256: sha,
        sourceCharCount: chars,
        expandedRelPath: null,
        storyHash: sha,
        storySummary: '',
        storyStatus: chars > 0 ? 'raw' : 'empty',
        storyCharCount: chars,
        scriptVersion: 1,
        scriptRelPath: null,
        derivedFromStoryHash: null,
        scriptStatus: 'empty',
        scriptCharCount: 0,
        estimatedDurationSec: 0,
        updatedAt: now,
      };
      workingList.push(unit);
      createdUnits.push(unit);
    }

    const finalUnits = workingList.map((u, i) => ({ ...u, sortOrder: i }));
    const nextImports = [...current.imports, ...(input.importRecords ?? [])];

    return ProjectScriptService.writeIndex(projectRoot, {
      ...current,
      structureMode: nextStructureMode,
      imports: nextImports,
      units: finalUnits,
    });
  }

  /**
   * Exports current chaptered scripts as an AirDirector Shooting Script v1.1 JSON
   * into `01_brief/exports/` with zero absolute paths.
   */
  static exportShootingScriptV1_1(projectRoot: string): ExportShootingScriptResult {
    const index = ProjectScriptService.getIndex(projectRoot);
    const meta = getProjectPresetSafe(projectRoot);
    const presetDef = GENRE_PRESETS[meta.preset];

    const groups: Array<Record<string, unknown>> = [];
    const combinedStoryParts: string[] = [];
    let totalShots = 0;

    for (const unit of index.units) {
      const content = ProjectScriptService.readUnitContent(projectRoot, unit.id);
      const effectiveStory = content.expandedText.trim() || content.sourceText.trim();
      if (effectiveStory) {
        combinedStoryParts.push(`# ${unit.title}\n\n${effectiveStory}`);
      }

      const scriptSource = content.scriptText.trim() || effectiveStory;
      const paragraphs = scriptSource
        ? scriptSource
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean)
        : [];

      const shots = (paragraphs.length > 0 ? paragraphs : [unit.title]).map((para, sIdx) => {
        const clean = para.replace(/^\[画面\]\s*/, '').replace(/\s+/g, ' ').trim();
        totalShots += 1;
        return {
          shotUid: `${unit.code.toLowerCase()}_s${String((sIdx + 1) * 10).padStart(3, '0')}`,
          shotNo: (sIdx + 1) * 10,
          title: clean.slice(0, 24) + (clean.length > 24 ? '…' : ''),
          durationSec: 5,
          preferredMode: 'ingredients',
          prompt: clean.slice(0, 1200),
        };
      });

      const kind =
        index.structureMode === 'episodic'
          ? 'scene'
          : index.structureMode === 'reel'
            ? 'reel'
            : meta.preset === 'tutorial'
              ? 'section'
              : 'segment';

      groups.push({
        code: unit.code.toLowerCase(),
        kind,
        title: unit.title,
        ...(unit.storySummary.trim() ? { summary: unit.storySummary.trim() } : {}),
        ...(content.scriptText.trim() ? { scriptExcerpt: content.scriptText.trim() } : {}),
        shots,
      });
    }

    const exportsDir = RelativePathGuard.resolveInsideProject(projectRoot, EXPORTS_DIR_REL);
    ensureDir(exportsDir);
    const existingCount = fs
      .readdirSync(exportsDir)
      .filter((f) => f.endsWith('.script.json')).length;
    const versionTag = formatVersionTag(existingCount + 1);
    const fileName = `${sanitizeFileSlug(meta.projectId)}_${versionTag}.script.json`;
    const relPath = RelativePathGuard.assertValidRelPath(`${EXPORTS_DIR_REL}/${fileName}`);

    const payload = {
      format: 'airdirector-script',
      schemaVersion: '1.1',
      version: versionTag,
      status: index.units.every((u) => u.scriptStatus === 'locked') ? 'locked' : 'draft',
      structure: index.structureMode,
      meta: {
        title: index.title || meta.title || 'Untitled',
        preset: meta.preset,
        logline: index.bible.logline,
        styleNotes: index.bible.styleNotes,
        aspectRatio: presetDef.aspectRatio,
        fps: presetDef.fps,
      },
      ...(index.structureMode === 'episodic'
        ? {
            episode: {
              episodeNo: 1,
              title: index.title || meta.title || 'Episode 1',
              totalEpisodes: Math.max(1, index.units.length),
            },
          }
        : {}),
      story: {
        language: 'zh-CN',
        markdown: combinedStoryParts.join('\n\n---\n\n'),
      },
      groups,
    };

    writeJsonAtomic(RelativePathGuard.resolveInsideProject(projectRoot, relPath), payload);
    return {
      relPath,
      fileName,
      groupCount: groups.length,
      shotCount: totalShots,
    };
  }
}
