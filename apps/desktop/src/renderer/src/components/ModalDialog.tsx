import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalDragContextValue {
  onHeaderPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  dragging: boolean;
}

const ModalDragContext = createContext<ModalDragContextValue | null>(null);

/**
 * Returns pointer props to turn any custom header element inside a `<ModalDialog hideHeader>`
 * into the dialog's drag handle.
 */
export function useModalDragHandle(): Pick<HTMLAttributes<HTMLElement>, 'onPointerDown'> & {
  dragging: boolean;
} {
  const ctx = useContext(ModalDragContext);
  return {
    onPointerDown: ctx?.onHeaderPointerDown,
    dragging: ctx?.dragging ?? false,
  };
}

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  /** Dialog title shown in the draggable header (ignored when `hideHeader` is true). */
  title?: ReactNode;
  /** Optional subtitle below the title. */
  subtitle?: ReactNode;
  /** Optional leading icon in the header. */
  icon?: ReactNode;
  /** Optional badge or extra inline element next to the title. */
  badge?: ReactNode;
  /** Hide the built-in header (for custom multi-column layouts like SettingsModal). */
  hideHeader?: boolean;
  /** Disable the header close button (e.g. while an async action is running). */
  closeDisabled?: boolean;
  /** Aria label for the close button. */
  closeLabel?: string;
  /** Tailwind z-index utility class for the backdrop (default `z-50`). */
  zIndexClass?: string;
  /** Extra classes for the dialog panel (width, max-height, flex layout, etc.). */
  panelClassName?: string;
  /** Extra classes for the header bar. */
  headerClassName?: string;
  /** Extra classes for the body container (only applies when `hideHeader` is false). */
  bodyClassName?: string;
  /** Optional footer content rendered below the body. */
  footer?: ReactNode;
  children: ReactNode;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, option, [role="button"], [data-no-drag="true"]';

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  icon,
  badge,
  hideHeader = false,
  closeDisabled = false,
  closeLabel = '关闭',
  zIndexClass = 'z-50',
  panelClassName = 'max-w-lg',
  headerClassName = '',
  bodyClassName = '',
  footer,
  children,
}: ModalDialogProps): React.JSX.Element | null {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } | null>(null);

  // Reset position whenever the dialog opens
  useEffect(() => {
    if (open) {
      setOffset({ x: 0, y: 0 });
      setDragging(false);
      dragStateRef.current = null;
    }
  }, [open]);

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(INTERACTIVE_SELECTOR)) return;

      const panel = panelRef.current;
      if (!panel) return;

      e.preventDefault();
      const rect = panel.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const marginX = Math.min(80, rect.width / 2);
      const topPadding = 8;
      const bottomVisible = 48;

      // Natural (untranslated) box coordinates
      const baseLeft = rect.left - offset.x;
      const baseTop = rect.top - offset.y;

      dragStateRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: offset.x,
        originY: offset.y,
        minX: marginX - rect.width - baseLeft,
        maxX: vw - marginX - baseLeft,
        minY: topPadding - baseTop,
        maxY: vh - bottomVisible - baseTop,
      };
      setDragging(true);
    },
    [offset.x, offset.y]
  );

  useEffect(() => {
    if (!dragging) return;

    const handlePointerMove = (e: PointerEvent): void => {
      const state = dragStateRef.current;
      if (!state) return;
      const rawX = state.originX + (e.clientX - state.startClientX);
      const rawY = state.originY + (e.clientY - state.startClientY);
      const clampedX = Math.min(state.maxX, Math.max(state.minX, rawX));
      const clampedY = Math.min(state.maxY, Math.max(state.minY, rawY));
      setOffset({ x: clampedX, y: clampedY });
    };

    const handlePointerUp = (): void => {
      dragStateRef.current = null;
      setDragging(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [dragging]);

  if (!open) return null;

  const content = (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm`}
      role="dialog"
      aria-modal="true"
    >
      <div
        ref={panelRef}
        className={`w-full overflow-hidden rounded-2xl border shadow-2xl ${panelClassName}`}
        style={{
          background: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
          willChange: dragging ? 'transform' : undefined,
        }}
      >
        <ModalDragContext.Provider value={{ onHeaderPointerDown, dragging }}>
          {hideHeader ? (
            children
          ) : (
            <>
              <header
                onPointerDown={onHeaderPointerDown}
                className={`flex shrink-0 select-none items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5 ${
                  dragging ? 'cursor-grabbing' : 'cursor-grab'
                } ${headerClassName}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {icon && <span className="shrink-0">{icon}</span>}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {typeof title === 'string' ? (
                        <h2 className="truncate text-sm font-semibold text-slate-100">{title}</h2>
                      ) : (
                        title
                      )}
                      {badge}
                    </div>
                    {subtitle && (
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">{subtitle}</p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={closeDisabled}
                  onClick={onClose}
                  aria-label={closeLabel}
                  className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-slate-100 disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </header>

              {bodyClassName ? <div className={bodyClassName}>{children}</div> : children}

              {footer}
            </>
          )}
        </ModalDragContext.Provider>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
