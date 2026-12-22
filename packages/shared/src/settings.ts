import { z } from 'zod';

export const AppThemeModeSchema = z.enum(['dark', 'light', 'system']);
export type AppThemeMode = z.infer<typeof AppThemeModeSchema>;

export const AppLanguageSchema = z.enum(['zh', 'en']);
export type AppLanguage = z.infer<typeof AppLanguageSchema>;

export const DisplaySettingsSchema = z.object({
  themeMode: AppThemeModeSchema.default('dark'),
  language: AppLanguageSchema.default('zh'),
  fontFamily: z
    .string()
    .min(1)
    .default('-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif'),
  fontSize: z.number().int().min(11).max(22).default(13),
});

export type DisplaySettings = z.infer<typeof DisplaySettingsSchema>;

export const WorkstationProviderSchema = z.enum(['autodl', 'runpod', 'local', 'custom']);
export type WorkstationProvider = z.infer<typeof WorkstationProviderSchema>;

export const WorkstationServiceTypeSchema = z.enum(['comfyui', 'tela', 'custom']);
export type WorkstationServiceType = z.infer<typeof WorkstationServiceTypeSchema>;

export const WorkstationInputSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(100),
  provider: WorkstationProviderSchema,
  serviceType: WorkstationServiceTypeSchema,
  baseUrl: z
    .string()
    .url('请输入有效的 HTTP/HTTPS 地址')
    .refine(
      (u) => u.startsWith('http://') || u.startsWith('https://'),
      '仅支持 http:// 或 https:// 协议'
    ),
  sshHost: z.string().max(255).optional().default(''),
  sshPort: z.number().int().min(1).max(65535).nullable().optional().default(null),
  authToken: z.string().max(512).optional().default(''),
  enabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  notes: z.string().max(500).optional().default(''),
});

export type WorkstationInput = z.infer<typeof WorkstationInputSchema>;

export interface WorkstationRecord {
  id: string;
  name: string;
  provider: WorkstationProvider;
  serviceType: WorkstationServiceType;
  baseUrl: string;
  sshHost: string;
  sshPort: number | null;
  authToken: string;
  enabled: boolean;
  isDefault: boolean;
  notes: string;
  lastStatus: 'unknown' | 'online' | 'offline';
  lastLatencyMs: number | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkstationTestResult {
  workstationId: string;
  online: boolean;
  statusCode: number | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
}
