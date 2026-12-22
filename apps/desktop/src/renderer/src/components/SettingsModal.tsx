import { Moon, Settings, Sun, X } from 'lucide-react';
import { useAppStore, type AppTheme } from '../stores/useAppStore';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  {
    id: 'light',
    label: 'Light Theme',
    description: '明亮浅色工作台，适合日间环境与文档审阅',
    icon: Sun,
  },
  {
    id: 'dark',
    label: 'Dark Theme',
    description: '深色 NLE 影视工作台，降低长时间监看视觉疲劳',
    icon: Moon,
  },
];

export function SettingsModal({ open, onClose }: SettingsModalProps): React.JSX.Element | null {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div
        className="w-full max-w-lg rounded-xl border p-5 shadow-2xl"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-blue-400" />
            <h2 className="text-sm font-semibold text-slate-100">应用设置</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-200"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <div className="text-[11px] font-semibold tracking-wider text-slate-400">
              显示（DISPLAY）
            </div>
            <p className="mt-1 text-xs text-slate-400">选择工作台界面主题外观：</p>

            <div className="mt-3 grid grid-cols-2 gap-3">
              {THEME_OPTIONS.map(({ id, label, description, icon: Icon }) => {
                const active = theme === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTheme(id)}
                    className={`flex flex-col items-start rounded-lg border p-3.5 text-left transition ${
                      active
                        ? 'border-blue-500 bg-blue-500/15'
                        : 'border-white/10 bg-[#11141b] hover:border-white/25'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                        <Icon className={`h-4 w-4 ${active ? 'text-blue-400' : 'text-slate-400'}`} />
                        {label}
                      </span>
                      <span
                        className={`h-2.5 w-2.5 rounded-full border ${
                          active
                            ? 'border-blue-400 bg-blue-500'
                            : 'border-slate-500 bg-transparent'
                        }`}
                      />
                    </div>
                    <div
                      className={`mt-2.5 flex h-10 w-full items-center gap-1.5 rounded border px-2 ${
                        id === 'light'
                          ? 'border-slate-300 bg-[#f4f6fa]'
                          : 'border-white/10 bg-[#0f1115]'
                      }`}
                    >
                      <span
                        className={`h-5 w-4 rounded-sm ${
                          id === 'light' ? 'bg-white border border-slate-200' : 'bg-[#1a1e28]'
                        }`}
                      />
                      <span
                        className={`h-5 flex-1 rounded-sm ${
                          id === 'light' ? 'bg-white border border-slate-200' : 'bg-[#1a1e28]'
                        }`}
                      />
                      <span className="h-5 w-6 rounded-sm bg-blue-500/80" />
                    </div>
                    <p className="mt-2 text-[11px] leading-snug text-slate-400">{description}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
