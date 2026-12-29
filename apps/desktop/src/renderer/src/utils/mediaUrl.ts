/**
 * Converts an `airmedia://` URL to its SHA-256 cached thumbnail URL (`?thumb=1&v=2&sha=...`).
 * For images, returns a 1280px JPEG thumbnail; for videos, returns a 1280px first-frame JPEG.
 * Original full-resolution media is only loaded when using the base URL directly (preview / play).
 */
export function toThumbUrl(
  baseUrl: string | null | undefined,
  sha256?: string | null
): string | null {
  if (!baseUrl) return null;
  if (!baseUrl.startsWith('airmedia://')) return baseUrl;
  const sep = baseUrl.includes('?') ? '&' : '?';
  const shaParam =
    sha256 && /^[a-f0-9]{64}$/i.test(sha256.trim())
      ? `&sha=${encodeURIComponent(sha256.trim().toLowerCase())}`
      : '';
  return `${baseUrl}${sep}thumb=1&v=2${shaParam}`;
}

export function encodeMediaRelPath(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function isShotFrameRelPath(relPath: string | null | undefined): boolean {
  return typeof relPath === 'string' && relPath.startsWith('02_frames/') && relPath.length > '02_frames/'.length;
}

/**
 * Builds an isolated `airmedia://shot-frame/...` URL exclusively for shot start/end frame resources
 * stored under `02_frames/<scene>/<shot>/`. Resource asset paths (`01_brief/assets/`) are rejected.
 */
export function buildShotFrameMediaUrl(
  projectId: string | null | undefined,
  relPath: string | null | undefined,
  sha256?: string | null,
  thumb = true
): string | null {
  if (!projectId || !isShotFrameRelPath(relPath)) return null;
  const raw = `airmedia://shot-frame/${encodeURIComponent(projectId)}/${encodeMediaRelPath(relPath!)}`;
  return thumb ? toThumbUrl(raw, sha256) : raw;
}

/**
 * Builds an `airmedia://` URL for project/global resource assets (strictly forbidding `02_frames/`).
 */
export function buildResourceAssetMediaUrl(
  projectId: string | null | undefined,
  relPath: string | null | undefined,
  source: 'local' | 'global_link' = 'local',
  sha256?: string | null,
  thumb = true
): string | null {
  if (!relPath || isShotFrameRelPath(relPath)) return null;
  const raw =
    source === 'global_link'
      ? `airmedia://library/${encodeMediaRelPath(relPath)}`
      : projectId
        ? `airmedia://project/${encodeURIComponent(projectId)}/${encodeMediaRelPath(relPath)}`
        : null;
  if (!raw) return null;
  return thumb ? toThumbUrl(raw, sha256) : raw;
}
