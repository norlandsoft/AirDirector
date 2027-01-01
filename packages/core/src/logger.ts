import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  ts: string;
  level: LogLevel;
  event: string;
  taskId?: string;
  projectId?: string;
  chapter?: string;
  shot?: string;
  engine?: string;
  elapsedMs?: number;
  cacheHit?: boolean;
  costCny?: number;
  message?: string;
  meta?: Record<string, unknown>;
}

const SENSITIVE_KEY_RE =
  /(api[_-]?key|token|secret|password|passwd|authorization|cookie|credential|private[_-]?key)/i;

/**
 * Recursively strips/redacts sensitive keys and Bearer/sk- token patterns before logging.
 */
export function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, '[REDACTED_KEY]');
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeLogValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitizeLogValue(v, depth + 1);
    }
  }
  return out;
}

/**
 * Appends structured JSONL operational records under `<logsDir>/airdirector-YYYY-MM-DD.jsonl`.
 * Never throws on write errors so logging never crashes production pipelines.
 */
export class StructuredLogger {
  constructor(private readonly resolveLogsDir: () => string) {}

  log(entry: Omit<StructuredLogEntry, 'ts'>): StructuredLogEntry {
    const full: StructuredLogEntry = {
      ts: new Date().toISOString(),
      level: entry.level,
      event: entry.event,
      ...(entry.taskId ? { taskId: entry.taskId } : {}),
      ...(entry.projectId ? { projectId: entry.projectId } : {}),
      ...(entry.chapter ? { chapter: entry.chapter } : {}),
      ...(entry.shot ? { shot: entry.shot } : {}),
      ...(entry.engine ? { engine: entry.engine } : {}),
      ...(typeof entry.elapsedMs === 'number' ? { elapsedMs: entry.elapsedMs } : {}),
      ...(typeof entry.cacheHit === 'boolean' ? { cacheHit: entry.cacheHit } : {}),
      ...(typeof entry.costCny === 'number' ? { costCny: entry.costCny } : {}),
      ...(entry.message ? { message: String(sanitizeLogValue(entry.message)) } : {}),
      ...(entry.meta
        ? { meta: sanitizeLogValue(entry.meta) as Record<string, unknown> }
        : {}),
    };

    try {
      const logsDir = this.resolveLogsDir();
      fs.mkdirSync(logsDir, { recursive: true });
      const day = full.ts.slice(0, 10);
      const filePath = path.join(logsDir, `airdirector-${day}.jsonl`);
      fs.appendFileSync(filePath, `${JSON.stringify(full)}\n`, 'utf8');
    } catch {
      // Never block main workflow if disk logging fails
    }

    return full;
  }

  info(event: string, data: Omit<StructuredLogEntry, 'ts' | 'level' | 'event'> = {}): StructuredLogEntry {
    return this.log({ level: 'info', event, ...data });
  }

  warn(event: string, data: Omit<StructuredLogEntry, 'ts' | 'level' | 'event'> = {}): StructuredLogEntry {
    return this.log({ level: 'warn', event, ...data });
  }

  error(event: string, data: Omit<StructuredLogEntry, 'ts' | 'level' | 'event'> = {}): StructuredLogEntry {
    return this.log({ level: 'error', event, ...data });
  }
}
