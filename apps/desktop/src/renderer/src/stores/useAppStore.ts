import { create } from 'zustand';
import type { BudgetSummary, ChapterRecord, ProjectSummary } from '@airdirector/shared';

export type WorkbenchRoute = 'workbench' | 'shot-studio' | 'asset-pool' | 'assembly';
export type AppTheme = 'dark' | 'light';

const THEME_STORAGE_KEY = 'airdirector.theme';

function loadInitialTheme(): AppTheme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  return 'dark';
}

interface AppState {
  activeRoute: WorkbenchRoute;
  theme: AppTheme;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  chapters: ChapterRecord[];
  selectedChapterId: string | null;
  budget: BudgetSummary | null;
  setActiveRoute: (route: WorkbenchRoute) => void;
  setTheme: (theme: AppTheme) => void;
  setProjects: (projects: ProjectSummary[]) => void;
  setActiveProject: (project: ProjectSummary | null) => void;
  setChapters: (chapters: ChapterRecord[]) => void;
  setSelectedChapterId: (chapterId: string | null) => void;
  setBudget: (budget: BudgetSummary | null) => void;
  resetProjectState: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeRoute: 'workbench',
  theme: loadInitialTheme(),
  projects: [],
  activeProject: null,
  chapters: [],
  selectedChapterId: null,
  budget: null,
  setActiveRoute: (activeRoute) => set({ activeRoute }),
  setTheme: (theme) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
    set({ theme });
  },
  setProjects: (projects) => set({ projects }),
  setActiveProject: (activeProject) => set({ activeProject }),
  setChapters: (chapters) =>
    set((state) => ({
      chapters,
      selectedChapterId:
        state.selectedChapterId && chapters.some((c) => c.id === state.selectedChapterId)
          ? state.selectedChapterId
          : (chapters[0]?.id ?? null),
    })),
  setSelectedChapterId: (selectedChapterId) => set({ selectedChapterId }),
  setBudget: (budget) => set({ budget }),
  resetProjectState: () =>
    set({
      activeProject: null,
      chapters: [],
      selectedChapterId: null,
      budget: null,
    }),
}));
