import fs from 'node:fs';
import path from 'node:path';
import {
  GENRE_PRESETS,
  PROJECT_SUBDIRS,
  ProjectJsonSchema,
  type CreateProjectInput,
  type ProjectJson,
  type ProjectSummary,
} from '@airdirector/shared';
import { ProjectDB } from './database.js';

function formatDateCompact(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readProjectJson(projectRoot: string): ProjectJson {
  const jsonPath = path.join(projectRoot, 'project.json');
  const raw = fs.readFileSync(jsonPath, 'utf8');
  return ProjectJsonSchema.parse(JSON.parse(raw));
}

export function toProjectSummary(projectRoot: string, json: ProjectJson): ProjectSummary {
  return {
    projectId: json.project_id,
    title: json.title,
    ...(json.description ? { description: json.description } : {}),
    preset: json.preset,
    rootName: path.basename(projectRoot),
    videoSpec: json.video_spec,
    budget: json.budget,
    defaultExportProfile: json.export_summary.default_profile,
    updatedAt: json.updated_at,
  };
}

export interface CreatedProjectResult {
  projectRoot: string;
  projectJson: ProjectJson;
  summary: ProjectSummary;
}

/**
 * Atomically scaffolds a strictly isolated project directory containing:
 * - 5 standard subdirs (01_brief, 02_takes, 03_edit, 04_out, archive)
 * - project.json (validated against schema v2.2)
 * - project.db (WAL enabled, migrated, cleanly checkpointed)
 */
export async function createProjectScaffold(
  projectsRootDir: string,
  input: CreateProjectInput
): Promise<CreatedProjectResult> {
  const preset = GENRE_PRESETS[input.preset];
  const datePart = formatDateCompact();
  const projectId = `${input.preset}-${datePart}-${input.slug}`;
  const projectRoot = path.join(projectsRootDir, projectId);

  if (fs.existsSync(projectRoot)) {
    throw new Error(`Project directory already exists: "${projectId}"`);
  }

  fs.mkdirSync(projectRoot, { recursive: true });
  for (const subdir of PROJECT_SUBDIRS) {
    fs.mkdirSync(path.join(projectRoot, subdir), { recursive: true });
  }
  fs.mkdirSync(path.join(projectRoot, '01_brief', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '01_brief', 'story_sketches'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '02_frames'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '03_edit', 'proxies'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '03_edit', 'segment_cache'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, 'archive', 'refs_snapshot'), { recursive: true });

  const now = new Date().toISOString();
  const trimmedDescription = input.description?.trim();
  const projectJson: ProjectJson = ProjectJsonSchema.parse({
    schema_version: '2.2',
    project_id: projectId,
    title: input.title,
    ...(trimmedDescription ? { description: trimmedDescription } : {}),
    preset: input.preset,
    created_at: now,
    updated_at: now,
    video_spec: {
      aspect_ratio: preset.aspectRatio,
      ...(preset.letterbox ? { letterbox: preset.letterbox } : {}),
      width: preset.width,
      height: preset.height,
      fps: preset.fps,
      proxy_enabled: true,
    },
    budget: {
      daily_limit_cny: input.dailyLimitCny ?? 50,
      session_limit_cny: input.sessionLimitCny ?? 30,
      total_spent_cny: 0,
    },
    export_summary: {
      default_profile: preset.defaultExportProfile,
      last_export_at: null,
      last_archive_at: null,
    },
  });

  writeJsonAtomic(path.join(projectRoot, 'project.json'), projectJson);

  const db = new ProjectDB(path.join(projectRoot, 'project.db'));
  const initialCode = input.preset === 'film' ? 'SC01' : 'ch01';
  await db.createChapter({
    id: `${projectId}-${initialCode}`,
    code: initialCode,
    title: 'Opening',
    sortOrder: 1,
  });
  await db.closeSafely();

  return {
    projectRoot,
    projectJson,
    summary: toProjectSummary(projectRoot, projectJson),
  };
}

/**
 * Scans a directory of isolated project folders by reading only `project.json`
 * (never opening SQLite files just to build the project switcher list).
 */
export function scanProjects(projectsRootDir: string): ProjectSummary[] {
  if (!fs.existsSync(projectsRootDir)) {
    return [];
  }
  const entries = fs.readdirSync(projectsRootDir, { withFileTypes: true });
  const summaries: ProjectSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const projectRoot = path.join(projectsRootDir, entry.name);
    const jsonPath = path.join(projectRoot, 'project.json');
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const json = readProjectJson(projectRoot);
      summaries.push(toProjectSummary(projectRoot, json));
    } catch {
      // Skip corrupted or non-AirDirector folders safely without blocking others.
    }
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
