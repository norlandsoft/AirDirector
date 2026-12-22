import { create } from 'zustand';
import type { BudgetSummary, ChapterRecord, ProjectSummary } from '@airdirector/shared';

export type WorkbenchRoute = 'workbench' | 'shot-studio' | 'asset-pool' | 'assembly';

interface AppState {
  activeRoute: WorkbenchRoute;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  chapters: ChapterRecord[];
  selectedChapterId: string | null;
  budget: BudgetSummary | null;
  setActiveRoute: (route: WorkbenchRoute) => void;
  setProjects: (projects: ProjectSummary[]) => void;
  setActiveProject: (project: ProjectSummary | null) => void;
  setChapters: (chapters: ChapterRecord[]) => void;
  setSelectedChapterId: (chapterId: string | null) => void;
  setBudget: (budget: BudgetSummary | null) => void;
  resetProjectState: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  activeRoute: 'workbench',
  projects: [],
  activeProject: null,
  chapters: [],
  selectedChapterId: null,
  budget: null,
  setActiveRoute: (activeRoute) => set({ activeRoute }),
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
