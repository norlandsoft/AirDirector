import { useEffect, useState, type ReactNode } from 'react';
import assetsDark from '../assets/headers/assets-dark.jpg';
import assetsLight from '../assets/headers/assets-light.jpg';
import assemblyDark from '../assets/headers/assembly-dark.jpg';
import assemblyLight from '../assets/headers/assembly-light.jpg';
import deliverDark from '../assets/headers/deliver-dark.jpg';
import deliverLight from '../assets/headers/deliver-light.jpg';
import libraryDark from '../assets/headers/library-dark.jpg';
import libraryLight from '../assets/headers/library-light.jpg';
import shootDark from '../assets/headers/shoot-dark.jpg';
import shootLight from '../assets/headers/shoot-light.jpg';
import storyboardDark from '../assets/headers/storyboard-dark.jpg';
import storyboardLight from '../assets/headers/storyboard-light.jpg';
import { useAppStore } from '../stores/useAppStore';

export type PageHeroThemeKey =
  | 'assets'
  | 'library'
  | 'storyboard'
  | 'shoot'
  | 'assembly'
  | 'deliver';

const HERO_BANNERS: Record<PageHeroThemeKey, { dark: string; light: string }> = {
  assets: { dark: assetsDark, light: assetsLight },
  library: { dark: libraryDark, light: libraryLight },
  storyboard: { dark: storyboardDark, light: storyboardLight },
  shoot: { dark: shootDark, light: shootLight },
  assembly: { dark: assemblyDark, light: assemblyLight },
  deliver: { dark: deliverDark, light: deliverLight },
};

function useIsLightTheme(): boolean {
  const themeMode = useAppStore((s) => s.themeMode);
  const [systemLight, setSystemLight] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (e: MediaQueryListEvent): void => setSystemLight(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return themeMode === 'light' || (themeMode === 'system' && systemLight);
}

interface PageHeroHeaderProps {
  /** Selects the dedicated Light & Dark vector illustration for this module. */
  themeKey: PageHeroThemeKey;
  icon: ReactNode;
  /** Fixed module title (e.g. 资产 / 公共素材库 / 分镜). */
  title: string;
  /** Current page / sub-view name shown after a clean horizontal gap. */
  subtitle?: string;
  /** Right-aligned action buttons. */
  actions?: ReactNode;
}

export function PageHeroHeader({
  themeKey,
  icon,
  title,
  subtitle,
  actions,
}: PageHeroHeaderProps): React.JSX.Element {
  const isLight = useIsLightTheme();
  const bannerUrl = isLight ? HERO_BANNERS[themeKey].light : HERO_BANNERS[themeKey].dark;

  return (
    <div
      className="relative flex h-16 shrink-0 flex-nowrap items-center justify-between gap-3 overflow-hidden border-b px-4"
      style={{
        background: 'var(--bg-strip)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left-anchored studio photograph covering 65% of window width, slightly blurred, fading smoothly from 40% (61.5% of box) to 65% */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[65%] min-w-[360px] overflow-hidden"
        style={{
          maskImage:
            'linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 61.5%, rgba(0,0,0,0.45) 82%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to right, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 61.5%, rgba(0,0,0,0.45) 82%, transparent 100%)',
        }}
      >
        <img
          src={bannerUrl}
          alt=""
          className="h-full w-full scale-[1.02] object-cover object-left blur-[1px]"
        />
        <div
          className="absolute inset-0"
          style={{
            background: isLight
              ? 'linear-gradient(90deg, rgba(248, 250, 252, 0.52) 0%, rgba(248, 250, 252, 0.24) 38%, rgba(248, 250, 252, 0.30) 61.5%, var(--bg-strip) 100%)'
              : 'linear-gradient(90deg, rgba(18, 21, 28, 0.56) 0%, rgba(18, 21, 28, 0.24) 38%, rgba(18, 21, 28, 0.32) 61.5%, var(--bg-strip) 100%)',
          }}
        />
      </div>

      {/* Subtle bottom accent hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-blue-500/40 via-indigo-400/20 to-transparent"
      />

      {/* Left: Beautified Icon + Clean Title + Spaced Current Page Name */}
      <div className="relative z-10 flex min-w-0 items-center gap-3.5">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-blue-500 shadow-sm backdrop-blur-md"
          style={{
            background: 'var(--hero-pill-bg)',
            borderColor: 'var(--hero-pill-border)',
          }}
        >
          {icon}
        </div>
        <div className="flex min-w-0 items-baseline gap-7">
          <h1
            className="shrink-0 text-[22px] font-normal leading-tight tracking-[0.04em]"
            style={{
              fontFamily: 'var(--font-display)',
              color: 'var(--text-primary)',
              textShadow: 'var(--hero-title-glow)',
            }}
          >
            {title}
          </h1>
          {subtitle && (
            <span
              className="truncate text-[14px] font-medium leading-tight"
              style={{
                color: 'var(--hero-subtitle-color)',
                textShadow: 'var(--hero-subtitle-glow)',
              }}
            >
              {subtitle}
            </span>
          )}
        </div>
      </div>

      {/* Right: Action Buttons */}
      {actions && (
        <div className="relative z-10 flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function HeroActionButton({
  children,
  onClick,
  variant = 'secondary',
  title,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: 'secondary' | 'primary';
  title?: string;
  disabled?: boolean;
}): React.JSX.Element {
  if (variant === 'primary') {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title}
        disabled={disabled}
        className="flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-500 to-blue-600 px-3.5 py-1.5 text-xs font-medium text-white transition duration-150 hover:-translate-y-[0.5px] hover:from-blue-400 hover:to-blue-600 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
        style={{ boxShadow: 'var(--hero-primary-shadow)' }}
      >
        {children}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      className="flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md transition duration-150 hover:-translate-y-[0.5px] hover:brightness-105 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
      style={{
        background: 'var(--hero-btn-bg)',
        borderColor: 'var(--hero-btn-border)',
        color: 'var(--text-primary)',
      }}
    >
      {children}
    </button>
  );
}
