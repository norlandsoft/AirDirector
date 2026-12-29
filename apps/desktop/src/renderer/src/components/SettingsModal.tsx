import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Database,
  FileText,
  HardDrive,
  Info,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { UI_MESSAGES, type AppLanguage } from '../i18n';
import { AboutSection } from './AboutSection';
import { AgentsSection } from './AgentsSection';
import { ModalDialog, useModalDragHandle } from './ModalDialog';
import { ModelStorageSection } from './ModelStorageSection';
import { PromptsSection } from './PromptsSection';
import { SelectMenu } from './SelectMenu';
import { StorageSection } from './StorageSection';
import { WorkstationsSection } from './WorkstationsSection';
import {
  DEFAULT_FONT_FAMILY,
  useAppStore,
  type AppThemeMode,
} from '../stores/useAppStore';

type SettingsSection =
  | 'display'
  | 'general'
  | 'workstations'
  | 'engines'
  | 'prompts'
  | 'modelStorage'
  | 'storage'
  | 'shortcuts'
  | 'about';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const FONT_PRESETS: Array<{ label: string; value: string }> = [
  { label: 'System Default (SF Pro / PingFang SC)', value: DEFAULT_FONT_FAMILY },
  { label: 'PingFang SC', value: '"PingFang SC", -apple-system, sans-serif' },
  { label: 'SF Pro Text', value: '"SF Pro Text", -apple-system, sans-serif' },
  { label: 'Inter', value: '"Inter", -apple-system, sans-serif' },
  { label: 'Helvetica Neue', value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Noto Sans SC', value: '"Noto Sans SC", "PingFang SC", sans-serif' },
  { label: 'JetBrains Mono', value: '"JetBrains Mono", "SF Mono", ui-monospace, monospace' },
];

const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20];

function SettingsDragHeader({
  title,
  subtitle,
  onClose,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
}): React.JSX.Element {
  const { onPointerDown } = useModalDragHandle();
  return (
    <header
      onPointerDown={onPointerDown}
      className="flex shrink-0 cursor-default select-none items-start justify-between border-b px-4 py-3"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div>
        <h2 className="text-base font-semibold text-slate-100">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close settings"
        className="rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-200"
      >
        <X className="h-4 w-4" />
      </button>
    </header>
  );
}

function SettingsSidebarDragTitle({ title }: { title: string }): React.JSX.Element {
  const { onPointerDown } = useModalDragHandle();
  return (
    <div
      onPointerDown={onPointerDown}
      className="mb-3 cursor-default select-none px-2 text-sm font-semibold text-slate-100"
    >
      {title}
    </div>
  );
}

export function SettingsModal({ open, onClose }: SettingsModalProps): React.JSX.Element | null {
  const [activeSection, setActiveSection] = useState<SettingsSection>('display');
  const [query, setQuery] = useState('');
  const [appVersionLabel, setAppVersionLabel] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.airDirector
      ?.getAppVersionInfo()
      .then((info) => {
        if (!active) return;
        setAppVersionLabel(
          `v${info.appVersion}${info.gitCommit ? ` · ${info.gitCommit}` : ''}`
        );
      })
      .catch(() => {
        // Ignore preview mode
      });
    return () => {
      active = false;
    };
  }, [open]);

  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const themeMode = useAppStore((s) => s.themeMode);
  const setThemeMode = useAppStore((s) => s.setThemeMode);
  const fontFamily = useAppStore((s) => s.fontFamily);
  const setFontFamily = useAppStore((s) => s.setFontFamily);
  const fontSize = useAppStore((s) => s.fontSize);
  const setFontSize = useAppStore((s) => s.setFontSize);
  const resetDisplayDefaults = useAppStore((s) => s.resetDisplayDefaults);

  const t = UI_MESSAGES[language].settings;

  const selectedFontValue = useMemo(
    () => (FONT_PRESETS.some((preset) => preset.value === fontFamily) ? fontFamily : FONT_PRESETS[0].value),
    [fontFamily]
  );

  const navGroups = useMemo(() => {
    const groups = [
      {
        label: t.groups.preferences,
        items: [
          { id: 'display' as const, label: t.sections.display, icon: Palette },
          { id: 'general' as const, label: t.sections.general, icon: Settings },
          { id: 'shortcuts' as const, label: t.sections.shortcuts, icon: Keyboard },
        ],
      },
      {
        label: t.groups.system,
        items: [
          { id: 'workstations' as const, label: t.sections.workstations, icon: Server },
          { id: 'engines' as const, label: t.sections.engines, icon: Bot },
          { id: 'prompts' as const, label: t.sections.prompts, icon: FileText },
          { id: 'modelStorage' as const, label: t.sections.modelStorage, icon: Database },
          { id: 'storage' as const, label: t.sections.storage, icon: HardDrive },
          { id: 'about' as const, label: t.sections.about, icon: Info },
        ],
      },
    ];
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter((item) => item.label.toLowerCase().includes(q)),
      }))
      .filter((g) => g.items.length > 0);
  }, [query, t]);

  if (!open) return null;

  const themeOptions: Array<{ id: AppThemeMode; label: string; icon: typeof Sun }> = [
    { id: 'light', label: t.display.themeLight, icon: Sun },
    { id: 'dark', label: t.display.themeDark, icon: Moon },
    { id: 'system', label: t.display.themeSystem, icon: Monitor },
  ];

  const activeNavLabel =
    activeSection === 'display'
      ? t.display.heading
      : t.sections[activeSection];

  const activeSubtitle =
    activeSection === 'display'
      ? t.display.subtitle
      : activeSection === 'engines'
        ? t.agents.subtitle
        : activeSection === 'prompts'
          ? t.prompts.subtitle
          : activeSection === 'modelStorage'
            ? t.modelStorage.subtitle
            : activeSection === 'storage'
              ? t.storage.subtitle
              : undefined;

  const isPrompts = activeSection === 'prompts';

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      hideHeader
      panelClassName="flex !w-[85vw] max-w-[85vw] h-[85vh]"
    >
        {/* Left Navigation Sidebar */}
        <aside
          className="flex w-52 shrink-0 flex-col border-r"
          style={{ background: 'var(--bg-strip)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="px-3 pt-3">
            <SettingsSidebarDragTitle title={t.title} />

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full rounded-lg border border-white/10 bg-[#11141b] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-3">
            {navGroups.map((group) => (
              <div key={group.label}>
                <div className="mb-1.5 px-2 text-xs font-semibold tracking-wide text-slate-400">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {group.items.map(({ id, label, icon: Icon }) => {
                    const active = activeSection === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveSection(id)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                          active
                            ? 'bg-blue-500/15 text-blue-300 border border-blue-500/35'
                            : 'text-slate-300 hover:bg-white/5 border border-transparent'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {appVersionLabel && (
            <button
              type="button"
              onClick={() => setActiveSection('about')}
              className="mono flex items-center justify-between border-t px-4 py-2 text-[10px] text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
              style={{ borderColor: 'var(--border-subtle)' }}
              title={t.sections.about}
            >
              <span>AirDirector</span>
              <span className="text-slate-300">{appVersionLabel}</span>
            </button>
          )}
        </aside>

        {/* Right Content Pane */}
        <section className="flex flex-1 flex-col min-w-0">
          <SettingsDragHeader
            title={activeNavLabel}
            subtitle={activeSubtitle}
            onClose={onClose}
          />

          <div
            className={
              isPrompts
                ? 'flex flex-1 min-h-0 flex-col overflow-hidden px-4 py-3'
                : 'flex-1 overflow-y-auto px-4 py-3.5 space-y-4'
            }
          >
            {activeSection === 'display' ? (
              <>
                {/* General Display Card: Language & Theme */}
                <div>
                  <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                    {t.display.generalCard}
                  </div>
                  <div
                    className="divide-y rounded-lg border"
                    style={{
                      background: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {/* Language */}
                    <div className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <div className="text-xs font-medium text-slate-100">
                          {t.display.languageLabel}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {t.display.languageDesc}
                        </div>
                      </div>
                      <SelectMenu
                        value={language}
                        onChange={(val) => setLanguage(val as AppLanguage)}
                        ariaLabel={t.display.languageLabel}
                        align="right"
                        minMenuWidth={140}
                        options={[
                          { value: 'zh', label: '中文 (简体)' },
                          { value: 'en', label: 'English' },
                        ]}
                        triggerClassName="rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                      />
                    </div>

                    {/* Appearance 3-way selector */}
                    <div className="p-4">
                      <div className="mb-2.5 text-xs font-medium text-slate-100">
                        {t.display.appearanceLabel}
                      </div>
                      <div className="grid grid-cols-3 gap-2.5">
                        {themeOptions.map(({ id, label, icon: Icon }) => {
                          const active = themeMode === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => setThemeMode(id)}
                              className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border py-3.5 text-xs font-medium transition ${
                                active
                                  ? 'border-blue-500 bg-blue-500/15 text-blue-300'
                                  : 'border-white/10 bg-[#11141b] text-slate-300 hover:border-white/25'
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Typography Card: Font Family & Font Size */}
                <div>
                  <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400">
                    {t.display.typographyCard}
                  </div>
                  <div
                    className="divide-y rounded-lg border"
                    style={{
                      background: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {/* Font Family */}
                    <div className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <div className="text-xs font-medium text-slate-100">
                          {t.display.fontFamilyLabel}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {t.display.fontFamilyDesc}
                        </div>
                      </div>
                      <SelectMenu
                        value={selectedFontValue}
                        onChange={(val) => setFontFamily(val)}
                        ariaLabel={t.display.fontFamilyLabel}
                        align="right"
                        minMenuWidth={220}
                        options={FONT_PRESETS.map((preset) => ({
                          value: preset.value,
                          label: preset.label,
                        }))}
                        triggerClassName="max-w-56 rounded-lg border border-white/10 bg-[#11141b] px-3 py-1.5 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                      />
                    </div>

                    {/* Font Size */}
                    <div className="flex items-center justify-between gap-4 p-4">
                      <div>
                        <div className="text-xs font-medium text-slate-100">
                          {t.display.fontSizeLabel}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {t.display.fontSizeDesc}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setFontSize(fontSize - 1)}
                          className="h-7 w-7 rounded-md border border-white/10 bg-[#11141b] text-sm text-slate-200 hover:bg-white/5"
                        >
                          -
                        </button>
                        <SelectMenu
                          value={String(fontSize)}
                          onChange={(val) => setFontSize(Number(val))}
                          ariaLabel={t.display.fontSizeLabel}
                          align="right"
                          minMenuWidth={92}
                          options={[
                            ...(!FONT_SIZES.includes(fontSize)
                              ? [{ value: String(fontSize), label: `${fontSize} px` }]
                              : []),
                            ...FONT_SIZES.map((size) => ({
                              value: String(size),
                              label: `${size} px`,
                            })),
                          ]}
                          triggerClassName="mono rounded-lg border border-white/10 bg-[#11141b] px-2.5 py-1 text-xs text-slate-100 hover:border-white/20 focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => setFontSize(fontSize + 1)}
                          className="h-7 w-7 rounded-md border border-white/10 bg-[#11141b] text-sm text-slate-200 hover:bg-white/5"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Live Preview */}
                    <div className="p-4">
                      <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-slate-400">
                        {t.display.previewLabel}
                      </div>
                      <div
                        className="rounded-lg border border-white/10 bg-[#11141b] px-3.5 py-2.5 text-slate-100"
                        style={{
                          fontFamily,
                          fontSize: `${fontSize}px`,
                        }}
                      >
                        {t.display.previewText}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            ) : activeSection === 'workstations' ? (
              <WorkstationsSection />
            ) : activeSection === 'engines' ? (
              <AgentsSection />
            ) : activeSection === 'prompts' ? (
              <PromptsSection />
            ) : activeSection === 'modelStorage' ? (
              <ModelStorageSection />
            ) : activeSection === 'storage' ? (
              <StorageSection />
            ) : activeSection === 'about' ? (
              <AboutSection />
            ) : (
              <div
                className="rounded-lg border border-dashed p-5 text-center"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <div className="text-sm font-medium text-slate-200">{t.comingSoonTitle}</div>
                <p className="mt-1.5 text-xs text-slate-400">{t.comingSoonDesc}</p>
              </div>
            )}
          </div>

          <footer
            className="flex items-center justify-between border-t px-4 py-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {activeSection === 'display' ? (
              <button
                type="button"
                onClick={resetDisplayDefaults}
                className="rounded-md border border-white/10 bg-[#1d222e] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#242a38]"
              >
                {t.display.resetDefaults}
              </button>
            ) : (
              <div />
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
            >
              {t.done}
            </button>
          </footer>
        </section>
    </ModalDialog>
  );
}
