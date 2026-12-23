import type { ReactNode } from 'react';

interface PageHeroHeaderProps {
  /** Theme-related cover image rendered on the left and smoothly faded into solid background on the right. */
  coverUrl: string;
  icon: ReactNode;
  title: string;
  /** Compact metadata pills (e.g. scene code, shot count, aspect ratio) shown cleanly next to/below title. */
  badges?: ReactNode;
  /** Right-aligned action buttons. */
  actions?: ReactNode;
}

export function PageHeroHeader({
  coverUrl,
  icon,
  title,
  badges,
  actions,
}: PageHeroHeaderProps): React.JSX.Element {
  return (
    <div
      className="relative flex shrink-0 flex-wrap items-center justify-between gap-4 overflow-hidden border-b px-5 py-3.5"
      style={{
        background: 'var(--bg-strip)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left-anchored theme image fading smoothly into solid background color on the right */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-[48%] min-w-[260px] max-w-[520px] overflow-hidden"
        style={{
          maskImage:
            'linear-gradient(to right, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.72) 48%, rgba(0,0,0,0.22) 78%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to right, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.72) 48%, rgba(0,0,0,0.22) 78%, transparent 100%)',
        }}
      >
        <img
          src={coverUrl}
          alt=""
          className="h-full w-full scale-105 object-cover object-center"
          style={{ opacity: 'var(--hero-img-opacity)' }}
        />
        <div
          className="absolute inset-0"
          style={{ background: 'var(--hero-scrim)' }}
        />
      </div>

      {/* Subtle bottom accent hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-blue-500/35 via-indigo-400/20 to-transparent"
      />

      {/* Left: Beautified Icon + Title + Compact Pills */}
      <div className="relative z-10 flex min-w-0 items-center gap-3">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-blue-400 shadow-sm backdrop-blur-md"
          style={{
            background: 'var(--hero-pill-bg)',
            borderColor: 'var(--hero-pill-border)',
          }}
        >
          {icon}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1
            className="truncate text-[15px] font-semibold tracking-tight"
            style={{
              color: 'var(--text-primary)',
              textShadow: 'var(--hero-title-shadow)',
            }}
          >
            {title}
          </h1>
          {badges && <div className="flex flex-wrap items-center gap-1.5">{badges}</div>}
        </div>
      </div>

      {/* Right: Action Buttons */}
      {actions && (
        <div className="relative z-10 flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function HeroMetaPill({
  children,
  accent,
  mono,
}: {
  children: ReactNode;
  accent?: boolean;
  mono?: boolean;
}): React.JSX.Element {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] backdrop-blur-md ${
        mono ? 'mono text-[10px]' : ''
      }`}
      style={{
        background: accent ? 'var(--accent-blue-soft)' : 'var(--hero-pill-bg)',
        borderColor: accent ? 'var(--border-accent)' : 'var(--hero-pill-border)',
        color: accent ? 'var(--accent-blue)' : 'var(--text-secondary)',
      }}
    >
      {children}
    </span>
  );
}

export function HeroActionButton({
  children,
  onClick,
  variant = 'secondary',
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: 'secondary' | 'primary';
}): React.JSX.Element {
  if (variant === 'primary') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-b from-blue-500 to-blue-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-[0_2px_10px_rgba(37,99,235,0.35),inset_0_1px_0_rgba(255,255,255,0.22)] transition duration-150 hover:-translate-y-[0.5px] hover:from-blue-400 hover:to-blue-600 hover:shadow-[0_4px_14px_rgba(37,99,235,0.45),inset_0_1px_0_rgba(255,255,255,0.28)] active:translate-y-0"
      >
        {children}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-sm backdrop-blur-md transition duration-150 hover:-translate-y-[0.5px] hover:brightness-110 active:translate-y-0"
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
