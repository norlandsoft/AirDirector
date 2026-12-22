import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  HardDrive,
  Layers,
  RotateCcw,
  Save,
} from 'lucide-react';
import {
  PLATFORM_LIBRARY_SUBDIRS,
  type PlatformWorkspaceSubdir,
  type WorkspaceConfigInfo,
} from '@airdirector/shared';
import { UI_MESSAGES } from '../i18n';
import { useAppStore } from '../stores/useAppStore';

const SUBDIR_ICONS: Record<PlatformWorkspaceSubdir, typeof Folder> = {
  config: Database,
  library: Layers,
  projects: Folder,
  cache: HardDrive,
  logs: FileText,
};

export function StorageSection(): React.JSX.Element {
  const language = useAppStore((s) => s.language);
  const t = UI_MESSAGES[language].settings.storage;

  const [config, setConfig] = useState<WorkspaceConfigInfo | null>(null);
  const [draftPath, setDraftPath] = useState('');
  const [migrateSettings, setMigrateSettings] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const loadConfig = useCallback(async () => {
    const bridge = window.airDirector;
    if (!bridge) {
      setLoading(false);
      return;
    }
    try {
      const info = await bridge.getWorkspaceConfig();
      setConfig(info);
      setDraftPath(info.workspaceDir);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleChooseDir = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) {
      setNotice({ kind: 'error', text: t.electronOnly });
      return;
    }
    const selected = await bridge.selectDirectory();
    if (selected) {
      setDraftPath(selected);
      setNotice(null);
    }
  };

  const handleApply = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) {
      setNotice({ kind: 'error', text: t.electronOnly });
      return;
    }
    const trimmed = draftPath.trim();
    if (!trimmed) {
      setNotice({ kind: 'error', text: t.emptyPathError });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await bridge.setWorkspaceDir({
        workspaceDir: trimmed,
        migrateSettings,
      });
      setConfig(res.config);
      setDraftPath(res.config.workspaceDir);
      setNotice({
        kind: 'success',
        text: res.migratedSettings
          ? t.appliedMigrated
          : res.reloadedExistingSettings
            ? t.appliedReloaded
            : t.appliedSuccess,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async (): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await bridge.resetWorkspaceDir();
      setConfig(res.config);
      setDraftPath(res.config.workspaceDir);
      setNotice({
        kind: 'success',
        text: t.resetSuccess,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleOpenPath = async (subdir?: PlatformWorkspaceSubdir): Promise<void> => {
    const bridge = window.airDirector;
    if (!bridge) return;
    await bridge.openWorkspacePath(subdir);
  };

  const hasPathChanged = config ? draftPath.trim() !== config.workspaceDir : false;

  if (loading) {
    return (
      <div className="rounded-xl border border-white/10 bg-[#11141b] p-6 text-xs text-slate-400">
        {t.loading}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Platform Workspace Root Card */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400">
            {t.workspaceCard}
          </span>
          {config && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                config.isDefault
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  : 'border-blue-500/35 bg-blue-500/10 text-blue-300'
              }`}
            >
              {config.isDefault ? t.badgeDefault : t.badgeCustom}
            </span>
          )}
        </div>

        <div
          className="divide-y rounded-xl border"
          style={{
            background: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="p-4 space-y-3">
            <div>
              <div className="text-xs font-medium text-slate-100">{t.workspacePathLabel}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">{t.workspacePathDesc}</div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draftPath}
                onChange={(e) => {
                  setDraftPath(e.target.value);
                  setNotice(null);
                }}
                placeholder={config?.defaultWorkspaceDir ?? '/opt/AirDirector/workspace'}
                className="mono flex-1 min-w-0 rounded-lg border border-white/10 bg-[#11141b] px-3 py-2 text-xs text-slate-100 outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={() => void handleChooseDir()}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-2 text-xs text-slate-200 transition hover:bg-[#242a38]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-blue-400" />
                <span>{t.chooseDir}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleOpenPath()}
                title={t.openInFinder}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-2 text-xs text-slate-200 transition hover:bg-[#242a38]"
              >
                <ExternalLink className="h-3.5 w-3.5 text-slate-300" />
                <span>{t.openInFinder}</span>
              </button>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-slate-300 select-none cursor-pointer">
              <input
                type="checkbox"
                checked={migrateSettings}
                onChange={(e) => setMigrateSettings(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-white/20 bg-[#11141b] accent-blue-500"
              />
              <span>{t.migrateSettingsLabel}</span>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500 truncate">
                {t.defaultPathHint}{' '}
                <span className="mono text-slate-400">
                  {config?.defaultWorkspaceDir ?? '/opt/AirDirector/workspace'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {config && !config.isDefault && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleResetDefault()}
                    className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-200 transition hover:bg-[#242a38] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.resetDefault}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving || !hasPathChanged}
                  onClick={() => void handleApply()}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-blue-500 disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? t.saving : t.applyPath}</span>
                </button>
              </div>
            </div>

            {notice && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  notice.kind === 'success'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-red-500/40 bg-red-500/10 text-red-300'
                }`}
              >
                {notice.text}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Standardized Subdirectory Layout Card */}
      <div>
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
          {t.layoutCard}
        </div>
        <div
          className="divide-y rounded-xl border"
          style={{
            background: 'var(--bg-card)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {(config?.directories ?? []).map((dir) => {
            const Icon = SUBDIR_ICONS[dir.key];
            const meta = t.subdirs[dir.key];
            return (
              <div key={dir.key} className="p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#11141b] text-blue-400">
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="mono text-xs font-semibold text-slate-100">
                          {dir.relPath}/
                        </span>
                        <span className="text-xs font-medium text-slate-300">{meta.title}</span>
                        {dir.exists && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{meta.desc}</div>
                      {dir.key === 'library' && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {PLATFORM_LIBRARY_SUBDIRS.map((sub) => (
                            <span
                              key={sub}
                              className="mono rounded-md border border-white/10 bg-[#11141b] px-1.5 py-0.5 text-[10px] text-slate-400"
                            >
                              {sub}/
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenPath(dir.key)}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-[#11141b] px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-white/20 hover:text-slate-100"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t.openDir}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
