import { Check } from 'lucide-react';
import { GENRE_PRESETS, type PresetId } from '@airdirector/shared';
import filmCover from '../assets/presets/film.jpg';
import adCover from '../assets/presets/ad.jpg';
import natureCover from '../assets/presets/nature.jpg';
import podcastCover from '../assets/presets/podcast.jpg';
import vlogCover from '../assets/presets/vlog.jpg';
import tutorialCover from '../assets/presets/tutorial.jpg';

const PRESET_COVERS: Record<PresetId, string> = {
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
      className={`preset-card group relative flex w-full items-stretch gap-3 overflow-hidden rounded-2xl border p-1.5 text-left transition-all duration-150 ${
        compact ? 'min-h-[108px]' : 'min-h-[126px]'
      } ${selected ? 'preset-card-selected' : ''}`}
    >
      <div
        className={`relative shrink-0 overflow-hidden rounded-xl ${
          compact ? 'w-[57%] min-w-[140px]' : 'w-[58%] min-w-[152px]'
        }`}
      >
        <img
          src={cover}
          alt={preset.label}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          draggable={false}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center pr-2">
        <div className="flex items-center gap-1.5">
          <span
            className={`truncate font-semibold tracking-tight ${
              compact ? 'text-[14px]' : 'text-[15px]'
            }`}
            style={{ color: 'var(--text-primary)' }}
          >
            {preset.label}
          </span>
        </div>
        <div
          className="mt-1 line-clamp-2 text-[11px] leading-snug"
          style={{ color: 'var(--text-secondary)' }}
        >
          {preset.subtitle}
        </div>
        {showSpec && (
          <div
            className="mono mt-2 inline-flex w-fit items-center rounded-md px-1.5 py-0.5 text-[10px]"
            style={{
              background: 'var(--bg-hover)',
              color: 'var(--text-muted)',
            }}
          >
            {specLabel}
          </div>
        )}
      </div>

      {selected && (
        <span
          className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full text-white shadow-sm"
          style={{ background: 'var(--accent-blue)' }}
        >
          <Check className="h-3 w-3 stroke-[2.5]" />
        </span>
      )}
    </button>
  );
}
