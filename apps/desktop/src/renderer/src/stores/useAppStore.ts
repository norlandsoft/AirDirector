import { create } from 'zustand';
import {
  createDefaultPromptSettings,
  type AgentCliProvider,
  type ChapterRecord,
  type ProjectSummary,
  type PromptTemplateSettings,
  type ShotRecord,
  type TaskProgress,
} from '@airdirector/shared';
import type { AppLanguage } from '../i18n';

export type WorkbenchRoute =
  | 'script'
  | 'workbench'
  | 'shot-editor'
  | 'shoot'
  | 'shot-studio'
  | 'assembly'
  | 'deliver'
  | 'project-assets'
  | 'asset-pool'
  | 'tasks';
export type AppThemeMode = 'dark' | 'light' | 'system';

const STORAGE_KEYS = {
  themeMode: 'airdirector.themeMode',
  legacyTheme: 'airdirector.theme',
  language: 'airdirector.language',
  fontFamily: 'airdirector.fontFamily',
  fontSize: 'airdirector.fontSize',
  sidebarCollapsed: 'airdirector.sidebarCollapsed',
} as const;

export const DEFAULT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "PingFang SC", sans-serif';
export const DEFAULT_FONT_SIZE = 13;

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function loadInitialThemeMode(): AppThemeMode {
  const saved = safeGet(STORAGE_KEYS.themeMode) ?? safeGet(STORAGE_KEYS.legacyTheme);
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'dark';
}

function loadInitialLanguage(): AppLanguage {
  const saved = safeGet(STORAGE_KEYS.language);
  if (saved === 'zh' || saved === 'en') return saved;
  return 'zh';
}

function loadInitialFontFamily(): string {
  return safeGet(STORAGE_KEYS.fontFamily) || DEFAULT_FONT_FAMILY;
}

function loadInitialFontSize(): number {
  const raw = Number(safeGet(STORAGE_KEYS.fontSize));
  if (!Number.isNaN(raw) && raw >= 11 && raw <= 22) return raw;
  return DEFAULT_FONT_SIZE;
}

function loadInitialSidebarCollapsed(): boolean {
  return safeGet(STORAGE_KEYS.sidebarCollapsed) === 'true';
}

interface AppState {
  activeRoute: WorkbenchRoute;
  previousRoute: WorkbenchRoute;
  sidebarCollapsed: boolean;
  themeMode: AppThemeMode;
  language: AppLanguage;
  fontFamily: string;
  fontSize: number;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  chapters: ChapterRecord[];
  selectedChapterId: string | null;
  shots: ShotRecord[];
  selectedShotId: string | null;
  activeAiTask: { runId: string; label: string; scope: 'global' | 'copilot' } | null;
  tasks: TaskProgress[];
  globalToast: { tone: 'ok' | 'err'; text: string } | null;
  promptSettings: PromptTemplateSettings;
  defaultAgentId: AgentCliProvider;
  preferredProjectAssetCategory: string | null;
  hydrateDisplaySettings: (settings: {
    themeMode: AppThemeMode;
    language: AppLanguage;
    fontFamily: string;
    fontSize: number;
  }) => void;
  setActiveRoute: (route: WorkbenchRoute) => void;
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setThemeMode: (mode: AppThemeMode) => void;
  setLanguage: (lang: AppLanguage) => void;
  setFontFamily: (family: string) => void;
  setFontSize: (size: number) => void;
  resetDisplayDefaults: () => void;
  setProjects: (projects: ProjectSummary[]) => void;
  setActiveProject: (project: ProjectSummary | null) => void;
  setChapters: (chapters: ChapterRecord[]) => void;
  setSelectedChapterId: (chapterId: string | null) => void;
  setShots: (shots: ShotRecord[]) => void;
  setSelectedShotId: (shotId: string | null) => void;
  setActiveAiTask: (task: { runId: string; label: string; scope: 'global' | 'copilot' } | null) => void;
  setTasks: (tasks: TaskProgress[]) => void;
  upsertTask: (task: TaskProgress) => void;
  setGlobalToast: (toast: { tone: 'ok' | 'err'; text: string } | null) => void;
  setPromptSettings: (settings: PromptTemplateSettings) => void;
  setDefaultAgentId: (agentId: AgentCliProvider) => void;
  setPreferredProjectAssetCategory: (category: string | null) => void;
  resetProjectState: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeRoute: 'script',
  previousRoute: 'script',
  sidebarCollapsed: loadInitialSidebarCollapsed(),
  themeMode: loadInitialThemeMode(),
  language: loadInitialLanguage(),
  fontFamily: loadInitialFontFamily(),
  fontSize: loadInitialFontSize(),
  projects: [],
  activeProject: null,
  chapters: [],
  selectedChapterId: null,
  shots: [],
  selectedShotId: null,
  activeAiTask: null,
  tasks: [],
  globalToast: null,
  promptSettings: createDefaultPromptSettings(),
  defaultAgentId: 'dsh',
  preferredProjectAssetCategory: null,
  setActiveRoute: (activeRoute) =>
    set((state) => ({
      activeRoute,
      previousRoute:
        state.activeRoute !== activeRoute && state.activeRoute !== 'tasks'
          ? state.activeRoute
          : state.previousRoute,
    })),
  toggleSidebar: () =>
    set((state) => {
      const next = !state.sidebarCollapsed;
      safeSet(STORAGE_KEYS.sidebarCollapsed, String(next));
      return { sidebarCollapsed: next };
    }),
  setSidebarCollapsed: (sidebarCollapsed) => {
    safeSet(STORAGE_KEYS.sidebarCollapsed, String(sidebarCollapsed));
    set({ sidebarCollapsed });
  },
  hydrateDisplaySettings: (settings) => {
    safeSet(STORAGE_KEYS.themeMode, settings.themeMode);
    safeSet(STORAGE_KEYS.language, settings.language);
    safeSet(STORAGE_KEYS.fontFamily, settings.fontFamily);
    safeSet(STORAGE_KEYS.fontSize, String(settings.fontSize));
    set(settings);
  },
  setThemeMode: (themeMode) => {
    safeSet(STORAGE_KEYS.themeMode, themeMode);
    void window.airDirector?.setDisplaySettings({ themeMode });
    set({ themeMode });
  },
  setLanguage: (language) => {
    safeSet(STORAGE_KEYS.language, language);
    void window.airDirector?.setDisplaySettings({ language });
    set({ language });
  },
  setFontFamily: (fontFamily) => {
    const value = fontFamily.trim() || DEFAULT_FONT_FAMILY;
    safeSet(STORAGE_KEYS.fontFamily, value);
    void window.airDirector?.setDisplaySettings({ fontFamily: value });
    set({ fontFamily: value });
  },
  setFontSize: (fontSize) => {
    const clamped = Math.max(11, Math.min(22, Math.round(fontSize)));
    safeSet(STORAGE_KEYS.fontSize, String(clamped));
    void window.airDirector?.setDisplaySettings({ fontSize: clamped });
    set({ fontSize: clamped });
  },
  resetDisplayDefaults: () => {
    const defaults = {
      themeMode: 'dark' as const,
      language: 'zh' as const,
      fontFamily: DEFAULT_FONT_FAMILY,
      fontSize: DEFAULT_FONT_SIZE,
    };
    safeSet(STORAGE_KEYS.themeMode, defaults.themeMode);
    safeSet(STORAGE_KEYS.language, defaults.language);
    safeSet(STORAGE_KEYS.fontFamily, defaults.fontFamily);
    safeSet(STORAGE_KEYS.fontSize, String(defaults.fontSize));
    void window.airDirector?.setDisplaySettings(defaults);
    set(defaults);
  },
  setProjects: (projects) => set({ projects }),
  setActiveProject: (activeProject) =>
    set((state) => {
      const switchedProject =
        activeProject !== null &&
        activeProject.projectId !== state.activeProject?.projectId;
      return switchedProject
        ? { activeProject, activeRoute: 'script' }
        : { activeProject };
    }),
  setChapters: (chapters) =>
    set((state) => ({
      chapters,
      selectedChapterId:
        state.selectedChapterId && chapters.some((c) => c.id === state.selectedChapterId)
          ? state.selectedChapterId
          : (chapters[0]?.id ?? null),
    })),
  setSelectedChapterId: (selectedChapterId) => set({ selectedChapterId }),
  setShots: (shots) =>
    set((state) => ({
      shots,
      selectedShotId:
        state.selectedShotId && shots.some((s) => s.id === state.selectedShotId)
          ? state.selectedShotId
          : (shots[0]?.id ?? null),
    })),
  setSelectedShotId: (selectedShotId) => set({ selectedShotId }),
  setActiveAiTask: (activeAiTask) => set({ activeAiTask }),
  setTasks: (tasks) => set({ tasks }),
  upsertTask: (task) =>
    set((state) => {
      const rest = state.tasks.filter((t) => t.taskId !== task.taskId);
      const merged = [...rest, task];
      const active = merged
        .filter((t) => t.status === 'queued' || t.status === 'running')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const finished = merged
        .filter((t) => t.status !== 'queued' && t.status !== 'running')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(-200);
      return { tasks: [...active, ...finished] };
    }),
  setGlobalToast: (globalToast) => set({ globalToast }),
  setPromptSettings: (promptSettings) => set({ promptSettings }),
  setDefaultAgentId: (defaultAgentId) => set({ defaultAgentId }),
  setPreferredProjectAssetCategory: (preferredProjectAssetCategory) =>
    set({ preferredProjectAssetCategory }),
  resetProjectState: () =>
    set({
      activeProject: null,
      chapters: [],
      selectedChapterId: null,
      shots: [],
      selectedShotId: null,
      activeAiTask: null,
    }),
}));
