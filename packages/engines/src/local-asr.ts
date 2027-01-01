import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AsrSegmentRecord, BrollGapItem, EditTimelineDoc } from '@airdirector/shared';
import { runFfmpegCommand } from './ffmpeg-adapter.js';

export type LocalAsrKind = 'whisper-cli' | 'whisper-cpp' | 'whisper' | 'mlx_whisper';

export interface LocalAsrProbeResult {
  available: boolean;
  executable?: string;
  kind?: LocalAsrKind;
}

const ASR_CANDIDATES: Array<{ bin: string; kind: LocalAsrKind }> = [
  { bin: 'whisper-cli', kind: 'whisper-cli' },
  { bin: 'whisper-cpp', kind: 'whisper-cpp' },
  { bin: 'mlx_whisper', kind: 'mlx_whisper' },
  { bin: 'whisper', kind: 'whisper' },
];

function checkBinaryExists(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['--help'], { shell: false, stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => {
      // Some whisper builds exit 0 or 1/2 on --help; reaching `close` without ENOENT means installed.
      resolve(code !== null);
    });
  });
}

/**
 * Probes local Whisper CLI installations safely using `{ shell: false }`.
 */
export async function probeLocalAsrBinary(): Promise<LocalAsrProbeResult> {
  for (const cand of ASR_CANDIDATES) {
    // eslint-disable-next-line no-await-in-loop
    if (await checkBinaryExists(cand.bin)) {
      return { available: true, executable: cand.bin, kind: cand.kind };
    }
  }
  return { available: false };
}

function parseSrtTimeToMs(ts: string): number {
  const m = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(ts.trim());
  if (!m) return 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const msRaw = m[4].padEnd(3, '0').slice(0, 3);
  const ms = Number(msRaw);
  return ((h * 60 + min) * 60 + s) * 1000 + ms;
}

/**
 * Parses standard SRT/WebVTT subtitle text into normalized `AsrSegmentRecord[]`.
 */
export function parseSrtToAsrSegments(
  srtText: string,
  chapterId: string | null = null
): AsrSegmentRecord[] {
  const blocks = srtText
    .replace(/\r\n/g, '\n')
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .split(/\n{2,}/);

  const out: AsrSegmentRecord[] = [];
  let seq = 1;
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;
    const [startRaw, endRaw] = lines[arrowIdx].split('-->').map((p) => p.trim());
    const startMs = parseSrtTimeToMs(startRaw ?? '');
    const endMs = parseSrtTimeToMs((endRaw ?? '').split(/\s+/)[0] ?? '');
    const rawText = lines.slice(arrowIdx + 1).join(' ').trim();
    if (!rawText || endMs <= startMs) continue;

    // Optional speaker prefix e.g. `[Host]: hello` or `Host: hello`
    let speaker: string | null = null;
    let text = rawText;
    const speakerMatch = /^\[?([A-Za-z0-9_\u4e00-\u9fa5]{1,18})\]?\s*[:：]\s+(.+)$/.exec(rawText);
    if (speakerMatch) {
      speaker = speakerMatch[1];
      text = speakerMatch[2].trim();
    }

    out.push({
      id: `asr_${String(seq).padStart(4, '0')}`,
      chapterId,
      startMs,
      endMs,
      text,
      speaker,
    });
    seq += 1;
  }
  return out;
}

/**
 * Parses OpenAI Whisper / whisper.cpp / mlx-whisper JSON outputs into `AsrSegmentRecord[]`.
 */
export function parseWhisperJsonToAsrSegments(
  jsonText: string,
  chapterId: string | null = null
): AsrSegmentRecord[] {
  const parsed = JSON.parse(jsonText) as {
    segments?: Array<{ start?: number; end?: number; text?: string; speaker?: string }>;
    transcription?: Array<{
      offsets?: { from?: number; to?: number };
      text?: string;
    }>;
  };
  const out: AsrSegmentRecord[] = [];
  let seq = 1;

  if (Array.isArray(parsed.segments)) {
    for (const seg of parsed.segments) {
      const startMs = Math.max(0, Math.round((Number(seg.start) || 0) * 1000));
      const endMs = Math.max(0, Math.round((Number(seg.end) || 0) * 1000));
      const text = String(seg.text ?? '').trim();
      if (!text || endMs <= startMs) continue;
      out.push({
        id: `asr_${String(seq).padStart(4, '0')}`,
        chapterId,
        startMs,
        endMs,
        text,
        speaker: seg.speaker ? String(seg.speaker) : null,
      });
      seq += 1;
    }
    return out;
  }

  if (Array.isArray(parsed.transcription)) {
    for (const item of parsed.transcription) {
      const startMs = Math.max(0, Math.round(Number(item.offsets?.from ?? 0)));
      const endMs = Math.max(0, Math.round(Number(item.offsets?.to ?? 0)));
      const text = String(item.text ?? '').trim();
      if (!text || endMs <= startMs) continue;
      out.push({
        id: `asr_${String(seq).padStart(4, '0')}`,
        chapterId,
        startMs,
        endMs,
        text,
        speaker: null,
      });
      seq += 1;
    }
  }
  return out;
}

interface TimeInterval {
  startMs: number;
  endMs: number;
}

function mergeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  const sorted = intervals
    .filter((i) => i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (sorted.length === 0) return [];
  const merged: TimeInterval[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = sorted[i];
    if (cur.startMs <= prev.endMs + 200) {
      prev.endMs = Math.max(prev.endMs, cur.endMs);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/**
 * Computes B-Roll visual coverage gaps against ASR speech spans:
 * Any continuous spoken window (>= `minGapMs`) not covered by an active V1 video clip
 * (with playable media) or V2 visual overlay is flagged as a `BrollGapItem` with an
 * auto-extracted transcript excerpt and ready-to-shoot B-Roll prompt hint.
 */
export function detectBrollGaps(
  segments: readonly AsrSegmentRecord[],
  timeline: Pick<EditTimelineDoc, 'videoClips' | 'overlayClips'> | null,
  hasMediaForShot?: (shotId: string | null) => boolean,
  minGapMs = 4000
): BrollGapItem[] {
  if (segments.length === 0) return [];

  const covered: TimeInterval[] = [];
  if (timeline) {
    let cursorMs = 0;
    for (const clip of timeline.videoClips) {
      const durMs = Math.max(
        100,
        Math.round((clip.trimOutMs - clip.trimInMs) / Math.max(0.25, clip.speed || 1))
      );
      const hasMedia = Boolean(
        clip.mediaRelPath || (hasMediaForShot ? hasMediaForShot(clip.shotId) : false)
      );
      if (hasMedia) {
        covered.push({ startMs: cursorMs, endMs: cursorMs + durMs });
      }
      cursorMs += durMs;
    }
    for (const ov of timeline.overlayClips ?? []) {
      if (ov.kind === 'media' && ov.relPath) {
        covered.push({ startMs: ov.startMs, endMs: ov.startMs + ov.durationMs });
      }
    }
  }

  const mergedCovered = mergeIntervals(covered);

  // Merge adjacent speech segments separated by <= 1.2s pause into continuous speaking windows
  const sortedSegs = [...segments].sort((a, b) => a.startMs - b.startMs);
  const speechWindows: Array<{ startMs: number; endMs: number; segs: AsrSegmentRecord[] }> = [];
  for (const seg of sortedSegs) {
    const last = speechWindows[speechWindows.length - 1];
    if (last && seg.startMs <= last.endMs + 1200) {
      last.endMs = Math.max(last.endMs, seg.endMs);
      last.segs.push(seg);
    } else {
      speechWindows.push({ startMs: seg.startMs, endMs: seg.endMs, segs: [seg] });
    }
  }

  const gaps: BrollGapItem[] = [];
  let idx = 1;
  for (const win of speechWindows) {
    let cursor = win.startMs;
    const uncoveredSpans: TimeInterval[] = [];
    for (const cov of mergedCovered) {
      if (cov.endMs <= cursor) continue;
      if (cov.startMs >= win.endMs) break;
      if (cov.startMs > cursor) {
        uncoveredSpans.push({ startMs: cursor, endMs: Math.min(cov.startMs, win.endMs) });
      }
      cursor = Math.max(cursor, cov.endMs);
      if (cursor >= win.endMs) break;
    }
    if (cursor < win.endMs) {
      uncoveredSpans.push({ startMs: cursor, endMs: win.endMs });
    }

    for (const span of uncoveredSpans) {
      const durationMs = span.endMs - span.startMs;
      if (durationMs < minGapMs) continue;
      const excerpt = win.segs
        .filter((s) => s.endMs > span.startMs && s.startMs < span.endMs)
        .map((s) => s.text)
        .join(' ')
        .trim()
        .slice(0, 140);
      gaps.push({
        id: `gap_${String(idx).padStart(3, '0')}`,
        startMs: span.startMs,
        endMs: span.endMs,
        durationMs,
        excerpt,
        suggestedPrompt: excerpt
          ? `Cinematic B-Roll illustrating: ${excerpt}. Natural shallow depth of field, smooth slow camera motion.`
          : 'Cinematic atmospheric B-Roll insert shot, smooth dolly motion.',
      });
      idx += 1;
    }
  }

  return gaps;
}

export interface RunLocalWhisperOptions {
  inputAbsPath: string;
  chapterId?: string | null;
  language?: string;
  model?: string;
  signal?: AbortSignal;
  ffmpegExecutable?: string;
}

/**
 * Runs local Whisper CLI (`whisper-cli` / `whisper-cpp` / `mlx_whisper` / `whisper`)
 * on a local audio or video file (extracting a 16kHz mono WAV first via FFmpeg).
 * Never uses shell string interpolation (`{ shell: false }`).
 */
export async function runLocalWhisperAsr(options: RunLocalWhisperOptions): Promise<{
  engine: string;
  segments: AsrSegmentRecord[];
}> {
  const probe = await probeLocalAsrBinary();
  if (!probe.available || !probe.executable || !probe.kind) {
    throw new Error(
      '未检测到本机 Whisper CLI（支持 whisper-cli / whisper-cpp / mlx_whisper / openai-whisper）。可先用 Homebrew 安装 `brew install whisper-cpp`，或直接点击“导入 SRT”加载字幕文本。'
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'airdirector-asr-'));
  try {
    const wavPath = path.join(tmpDir, 'input_16k.wav');
    const ffRes = await runFfmpegCommand(
      ['-y', '-i', options.inputAbsPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', wavPath],
      options.signal,
      options.ffmpegExecutable ?? 'ffmpeg'
    );
    if (ffRes.exitCode !== 0 || !fs.existsSync(wavPath)) {
      throw new Error(`FFmpeg 音频提取失败: ${ffRes.stderr.slice(-240)}`);
    }

    const outBase = path.join(tmpDir, 'transcript');
    const lang = (options.language ?? 'zh').trim() || 'zh';
    const model = (options.model ?? 'base').trim() || 'base';
    let args: string[];
    if (probe.kind === 'whisper-cli' || probe.kind === 'whisper-cpp') {
      args = ['-f', wavPath, '-l', lang, '-oj', '-osrt', '-of', outBase];
      if (model && fs.existsSync(model)) {
        args.unshift('-m', model);
      }
    } else if (probe.kind === 'mlx_whisper') {
      args = [
        wavPath,
        '--language',
        lang,
        '--output-dir',
        tmpDir,
        '--output-format',
        'json',
      ];
    } else {
      args = [
        wavPath,
        '--language',
        lang,
        '--model',
        model,
        '--output_dir',
        tmpDir,
        '--output_format',
        'json',
      ];
    }

    const cliResult = await new Promise<{ exitCode: number; stderr: string }>((resolve, reject) => {
      const child = spawn(probe.executable!, args, {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (c: Buffer) => {
        stderr += c.toString('utf8');
      });
      const onAbort = () => child.kill('SIGTERM');
      options.signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (err) => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(err);
      });
      child.on('close', (code) => {
        options.signal?.removeEventListener('abort', onAbort);
        resolve({ exitCode: code ?? -1, stderr });
      });
    });

    if (cliResult.exitCode !== 0) {
      throw new Error(
        `本地 ${probe.executable} 执行失败 (exit ${cliResult.exitCode}): ${cliResult.stderr.slice(-300)}`
      );
    }

    // Read generated JSON or SRT output
    const candidatesJson = [
      `${outBase}.json`,
      path.join(tmpDir, 'input_16k.json'),
    ];
    for (const jp of candidatesJson) {
      if (fs.existsSync(jp)) {
        const segs = parseWhisperJsonToAsrSegments(
          fs.readFileSync(jp, 'utf8'),
          options.chapterId ?? null
        );
        return { engine: probe.executable, segments: segs };
      }
    }
    const candidatesSrt = [
      `${outBase}.srt`,
      path.join(tmpDir, 'input_16k.srt'),
    ];
    for (const sp of candidatesSrt) {
      if (fs.existsSync(sp)) {
        const segs = parseSrtToAsrSegments(
          fs.readFileSync(sp, 'utf8'),
          options.chapterId ?? null
        );
        return { engine: probe.executable, segments: segs };
      }
    }
    throw new Error(`本地 ${probe.executable} 未产出 JSON/SRT 转写文件。`);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
