import { Check } from 'lucide-react';
import { GENRE_PRESETS, type PresetId } from '@airdirector/shared';
import filmCover from '../assets/presets/film.jpg';
import adCover from '../assets/presets/ad.jpg';
import natureCover from '../assets/presets/nature.jpg';
import podcastCover from '../assets/presets/podcast.jpg';
import vlogCover from '../assets/presets/vlog.jpg';
import tutorialCover from '../assets/presets/tutorial.jpg';

export const PRESET_COVERS: Record<PresetId, string> = {
  film: filmCover,
  ad: adCover,
  nature: natureCover,
  podcast: podcastCover,
  vlog: vlogCover,
  tutorial: tutorialCover,
};

interface PresetCardProps {
  id: PresetId;
  selected?: boolean;
  onClick?: () => void;
  showSpec?: boolean;
  compact?: boolean;
}

export function PresetCard({
  id,
  selected = false,
  onClick,
  showSpec = false,
  compact = false,
}: PresetCardProps): React.JSX.Element {
  const preset = GENRE_PRESETS[id];
  const cover = PRESET_COVERS[id];
  const specLabel = `${preset.height >= 2160 ? '4K' : '1080p'} · ${preset.fps}fps`;

  return (
    <button
      type="button"
      onClick={onClick}
      data-preset={id}
      data-selected={selected ? 'true' : 'false'}
      className={`preset-card group relative flex w-full flex-col justify-end overflow-hidden rounded-[20px] text-left transition-all duration-200 ${
        compact ? 'h-[116px] p-3.5' : 'h-[138px] p-4'
      } ${selected ? 'preset-card-selected' : ''}`}
    >
      {/* Full-bleed background artwork */}
      <img
        src={cover}
        alt={preset.label}
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
        draggable={false}
      />

      {/* High-contrast directional scrim for legible foreground text */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(105deg, rgba(8, 11, 18, 0.84) 0%, rgba(8, 11, 18, 0.56) 44%, rgba(8, 11, 18, 0.14) 78%, rgba(8, 11, 18, 0.06) 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(0deg, rgba(8, 11, 18, 0.72) 0%, rgba(8, 11, 18, 0.18) 55%, rgba(8, 11, 18, 0) 100%)',
        }}
      />

      {/* Subtle inner glass border */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[20px] border border-white/15 transition-colors group-hover:border-white/30"
      />

      {/* Top-right spec pill or selected indicator */}
      <div className="relative z-10 mb-auto flex w-full items-start justify-end">
        {selected ? (
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full text-white shadow-md"
            style={{ background: 'var(--accent-blue)' }}
          >
            <Check className="h-3 w-3 stroke-[2.5]" />
          </span>
        ) : showSpec ? (
          <span className="mono rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-medium text-white/90 backdrop-blur-md border border-white/15">
            {specLabel}
          </span>
        ) : null}
      </div>

      {/* Foreground high-contrast typography */}
      <div className="relative z-10 max-w-[82%]">
        <div
          className={`truncate font-semibold tracking-tight text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.55)] ${
            compact ? 'text-[16px] leading-tight' : 'text-[18px] leading-tight'
          }`}
        >
          {preset.label}
        </div>
        <div
          className="mt-1 line-clamp-1 text-[11px] font-medium text-white/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.55)]"
        >
          {preset.subtitle}
        </div>
      </div>
    </button>
  );
}
