import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectMenuOption {
  value: string;
  label: string;
  description?: string;
  leading?: React.ReactNode;
  disabled?: boolean;
}

export interface SelectMenuProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectMenuOption[];
  placeholder?: string;
  className?: string;
  triggerClassName?: string;
  menuClassName?: string;
  align?: 'left' | 'right';
  placement?: 'bottom' | 'top';
  disabled?: boolean;
  ariaLabel?: string;
  minMenuWidth?: number;
}

interface MenuCoords {
  left: number;
  top?: number;
  bottom?: number;
  minWidth: number;
  maxHeight: number;
}

export function SelectMenu({
  value,
  onChange,
  options,
  placeholder = '',
  className = '',
  triggerClassName = '',
  menuClassName = '',
  align = 'left',
  placement = 'bottom',
  disabled = false,
  ariaLabel,
  minMenuWidth = 140,
}: SelectMenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selectedOption = options.find((opt) => opt.value === value);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const gap = 6;
    const viewportPadding = 8;
    const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPadding;
    const spaceAbove = rect.top - gap - viewportPadding;

    let openUp = placement === 'top';
    if (!openUp && spaceBelow < 180 && spaceAbove > spaceBelow) {
      openUp = true;
    } else if (openUp && spaceAbove < 180 && spaceBelow > spaceAbove) {
      openUp = false;
    }

    const minWidth = Math.max(rect.width, minMenuWidth);
    let left = align === 'right' ? rect.right - minWidth : rect.left;
    if (left + minWidth > window.innerWidth - viewportPadding) {
      left = Math.max(viewportPadding, window.innerWidth - minWidth - viewportPadding);
    }
    if (left < viewportPadding) {
      left = viewportPadding;
    }

    const maxHeight = Math.max(120, openUp ? spaceAbove : spaceBelow);

    setCoords({
      left,
      top: openUp ? undefined : rect.bottom + gap,
      bottom: openUp ? window.innerHeight - rect.top + gap : undefined,
      minWidth,
      maxHeight,
    });
  }, [align, minMenuWidth, placement]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const currentIndex = options.findIndex((opt) => opt.value === value && !opt.disabled);
    setActiveIndex(currentIndex >= 0 ? currentIndex : options.findIndex((opt) => !opt.disabled));

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = (): void => {
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, options, updatePosition, value]);

  const moveActive = (delta: number): void => {
    if (options.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleSelect = (opt: SelectMenuOption): void => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        moveActive(event.key === 'ArrowDown' ? 1 : -1);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (activeIndex >= 0 && options[activeIndex]) {
        handleSelect(options[activeIndex]);
      }
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setActiveIndex(options.findIndex((opt) => !opt.disabled));
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          setActiveIndex(i);
          break;
        }
      }
    }
  };

  return (
    <div className={`relative inline-flex ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`flex w-full items-center justify-between gap-1.5 text-left outline-none transition disabled:cursor-not-allowed disabled:opacity-50 ${triggerClassName}`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {selectedOption?.leading}
          <span className="truncate">{selectedOption?.label ?? placeholder}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 opacity-70 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              top: coords.top !== undefined ? `${coords.top}px` : undefined,
              bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
              minWidth: `${coords.minWidth}px`,
              maxHeight: `${coords.maxHeight}px`,
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-float)',
            }}
            className={`z-[100] flex flex-col gap-[1px] overflow-y-auto rounded-lg border p-1 backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${menuClassName}`}
          >
            {options.length === 0 ? (
              <div
                className="px-2.5 py-2 text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {placeholder || 'No options'}
              </div>
            ) : (
              options.map((opt, idx) => {
                const selected = opt.value === value;
                const active = idx === activeIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={opt.disabled}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(opt)}
                    className="flex h-8 w-full shrink-0 items-center justify-between gap-3 rounded-md px-2.5 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-40"
                    style={{
                      background: selected
                        ? 'var(--accent-blue-soft)'
                        : active
                          ? 'var(--bg-hover)'
                          : 'transparent',
                      color: selected ? 'var(--accent-blue)' : 'var(--text-primary)',
                    }}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      {opt.leading}
                      <span className="truncate whitespace-nowrap font-medium">{opt.label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {opt.description && (
                        <span
                          className="mono whitespace-nowrap text-[10px]"
                          style={{
                            color: selected ? 'var(--accent-blue)' : 'var(--text-muted)',
                            opacity: selected ? 0.85 : 1,
                          }}
                        >
                          {opt.description}
                        </span>
                      )}
                      <span className="flex w-3.5 shrink-0 items-center justify-center">
                        {selected && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
