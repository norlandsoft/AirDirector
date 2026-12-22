import type { CacheStatus, ExportProfileId } from '@airdirector/shared';
import { canonicalStringify, sha256String } from './hashing.js';

export interface ChapterShotFingerprint {
  shotId: string;
  approvedTakeSha256: string | null;
  inMs: number;
  outMs: number | null;
}

export interface ChapterFingerprintInput {
  exportProfile: ExportProfileId;
  shots: ChapterShotFingerprint[];
  audioSliceHash: string;
  subtitleSliceHash: string;
}

export function computeChapterContentHash(input: ChapterFingerprintInput): string {
  return sha256String(
    canonicalStringify({
      export_profile: input.exportProfile,
      shots: input.shots.map((s) => ({
        shot_id: s.shotId,
        take_sha256: s.approvedTakeSha256 ?? 'gap',
        in_ms: s.inMs,
        out_ms: s.outMs,
      })),
      audio_slice_hash: input.audioSliceHash,
      subtitle_slice_hash: input.subtitleSliceHash,
    })
  );
}

export function evaluateChapterCacheState(
  storedCacheHash: string | null,
  currentContentHash: string,
  segmentFileExists: boolean
): CacheStatus {
  if (storedCacheHash && storedCacheHash === currentContentHash && segmentFileExists) {
    return 'cached';
  }
  return 'reencode';
}
