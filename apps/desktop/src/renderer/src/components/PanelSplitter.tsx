import type React from 'react';

interface PanelSplitterProps {
  orientation: 'vertical' | 'horizontal';
  active?: boolean;
  ariaLabel: string;
  title?: string;
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
}

/**
 * Zero-gap hairline splitter with a generous invisible hit area (9px).
 * - Vertical: 0px layout footprint, sits flush over the adjacent 1px panel border.
 * - Horizontal: 1px subtle hairline border between upper/lower panes.
 * - Hover / Active: reveals a crisp 2px blue indicator line without widening or shifting layout.
 */
export function PanelSplitter({
  orientation,
  active = false,
  ariaLabel,
  title,
  onMouseDown,
  onDoubleClick,
}: PanelSplitterProps): React.JSX.Element {
  const isVertical = orientation === 'vertical';

  return (
    <div
      className={
        isVertical
          ? 'relative z-20 w-0 shrink-0 select-none'
          : 'relative z-20 h-px w-full shrink-0 select-none'
      }
      style={isVertical ? undefined : { background: 'var(--border-subtle)' }}
    >
      <div
        role="separator"
        aria-orientation={orientation}
        aria-label={ariaLabel}
        title={title}
        onMouseDown={onMouseDown}
        onDoubleClick={onDoubleClick}
        className={
          isVertical
            ? 'group absolute inset-y-0 -left-[4px] flex w-[9px] cursor-col-resize items-center justify-center'
            : 'group absolute inset-x-0 -top-[4px] flex h-[9px] cursor-row-resize items-center justify-center'
        }
      >
        <div
          className={
            isVertical
              ? `h-full w-[2px] rounded-full transition-colors duration-150 ${
                  active
                    ? 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.55)]'
                    : 'bg-transparent group-hover:bg-blue-400/75'
                }`
              : `h-[2px] w-full rounded-full transition-colors duration-150 ${
                  active
                    ? 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.55)]'
                    : 'bg-transparent group-hover:bg-blue-400/75'
                }`
          }
        />
      </div>
    </div>
  );
}
