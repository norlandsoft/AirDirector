import { z } from 'zod';
import { PresetIdSchema } from './presets.js';
import { EngineTierSchema } from './project.js';

export const EngineIdSchema = z.enum([
  'godot',
  'gemini',
  'minimax_h3',
  'ffmpeg',
  'local_asr',
  'dsh',
]);

export type EngineId = z.infer<typeof EngineIdSchema>;

export const EngineHealthStateSchema = z.enum([
  'online',
  'syncing',
  'offline',
  'error',
]);

export type EngineHealthState = z.infer<typeof EngineHealthStateSchema>;

export interface EngineHealthStatus {
  engineId: EngineId;
  state: EngineHealthState;
  latencyMs?: number;
  message?: string;
  checkedAt: string;
}

export type TaskPriority = 'interactive' | 'export' | 'mediaPrep' | 'maintenance';

export type TaskKind =
  | 'shoot_video'
  | 'asset_image'
  | 'agent_cli'
  | 'workstation_sync'
  | 'other';

export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface TaskProgress {
  taskId: string;
  kind: TaskKind;
  projectId: string | null;
  shotId?: string;
  scope?: 'global' | 'project';
  workstationId?: string;
  priority: TaskPriority;
  label: string;
  percent: number;
  step?: number;
  maxSteps?: number;
  status: TaskStatus;
  message?: string;
  error?: string;
  resultSummary?: string;
  engine?: string;
  costCny?: number;
  createdAt: string;
  startedAt?: string;
  updatedAt: string;
  finishedAt?: string;
  durationMs?: number;
}

export interface GenerationRequest {
  projectId: string;
  chapterId: string;
  shotId: string;
  engineId: EngineId;
  tier: z.infer<typeof EngineTierSchema>;
  prompt: string;
  contextIr?: string;
  params: Record<string, unknown>;
  referenceSha256s: string[];
}

export interface GenerationArtifact {
  fileRelPath: string;
  fileSha256: string;
  durationMs?: number;
  width?: number;
  height?: number;
  fps?: number;
  costCny: number;
}

export interface BudgetSummary {
  projectId: string;
  todaySpentCny: number;
  dailyLimitCny: number;
  sessionSpentCny: number;
  sessionLimitCny: number;
  level: 'ok' | 'warn' | 'blocked';
}

export const CreateProjectInputSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  preset: PresetIdSchema,
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  parentDir: z.string().min(1).optional(),
  dailyLimitCny: z.number().nonnegative().optional(),
  sessionLimitCny: z.number().nonnegative().optional(),
});

export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;
