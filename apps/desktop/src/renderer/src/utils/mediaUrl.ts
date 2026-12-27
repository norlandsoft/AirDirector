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
