import { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, X } from 'lucide-react';

export type FloatingToastTone = 'ok' | 'warn' | 'err';

export interface FloatingToastMessage {
  tone: FloatingToastTone;
  text: string;
}

interface FloatingToastProps {
  message: FloatingToastMessage | null;
  onDismiss: () => void;
  /** Auto-dismiss delay in milliseconds. Defaults to 3200ms (5000ms for errors). */
  durationMs?: number;
}

export function FloatingToast({
  message,
  onDismiss,
  durationMs,
}: FloatingToastProps): React.JSX.Element | null {
  const [paused, setPaused] = useState(false);

  const effectiveDuration =
    durationMs ?? (message?.tone === 'err' ? 5000 : 3200);

  useEffect(() => {
    if (!message || paused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, effectiveDuration);
    return () => window.clearTimeout(timer);
  }, [message, paused, effectiveDuration, onDismiss]);

  if (!message) return null;

  const toneBorder =
    message.tone === 'ok'
      ? 'border-emerald-500/40'
      : message.tone === 'warn'
        ? 'border-amber-500/40'
        : 'border-rose-500/45';

  const Icon =
    message.tone === 'ok'
      ? CheckCircle2
      : message.tone === 'warn'
        ? AlertTriangle
        : AlertCircle;

  const iconColor =
    message.tone === 'ok'
      ? 'text-emerald-500'
      : message.tone === 'warn'
        ? 'text-amber-500'
        : 'text-rose-500';

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="pointer-events-none fixed bottom-6 left-1/2 z-50 flex max-w-[min(560px,calc(100vw-32px))] -translate-x-1/2 justify-center"
    >
      <div
        className={`toast-enter pointer-events-auto flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium backdrop-blur-xl ${toneBorder}`}
        style={{
          background: 'var(--bg-elevated)',
          color: 'var(--text-primary)',
          boxShadow: 'var(--shadow-float)',
        }}
      >
        <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} />
        <span className="leading-snug break-words">{message.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="ml-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md opacity-60 transition hover:bg-white/10 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
