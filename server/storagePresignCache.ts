/**
 * Short-lived cache for presigned storage read URLs used by GET /manus-storage/*.
 *
 * Every launcher icon, logo and uploaded image is requested through the
 * /manus-storage proxy. Without a cache, each request makes a server-to-server
 * presign call, and each answer carries a different signature, so the browser can
 * never reuse an image it has already downloaded. Reusing one signed URL until
 * shortly before it expires removes that round trip and lets the browser and CDN
 * serve the image from cache.
 *
 * The cache is bounded and keeps nothing secret: it only remembers URLs that the
 * proxy would hand to any caller of the same public path anyway.
 */

/** Stop reusing a signed URL this long before it really expires. */
export const PRESIGN_SAFETY_MARGIN_MS = 5 * 60_000;
/** Never cache a signed URL for longer than this, whatever its expiry says. */
export const PRESIGN_MAX_CACHE_MS = 50 * 60_000;
/** Below this remaining lifetime the URL is not worth caching. */
export const PRESIGN_MIN_CACHE_MS = 60_000;
export const PRESIGN_CACHE_MAX_ENTRIES = 1_000;

type Entry = { url: string; reuseUntil: number };

const cache = new Map<string, Entry>();

/**
 * Reads the absolute expiry (epoch ms) of a signed URL. Supports CloudFront
 * (`Expires=<unix seconds>`) and S3 SigV4 (`X-Amz-Date` + `X-Amz-Expires`).
 * Returns null when the URL carries no recognisable expiry, so it is not cached.
 */
export function signedUrlExpiresAt(signedUrl: string): number | null {
  let parsed: URL;
  try {
    parsed = new URL(signedUrl);
  } catch {
    return null;
  }
  const cloudFront = parsed.searchParams.get("Expires");
  if (cloudFront && /^\d{9,11}$/.test(cloudFront)) {
    return Number(cloudFront) * 1000;
  }
  const amzDate = parsed.searchParams.get("X-Amz-Date");
  const amzExpires = parsed.searchParams.get("X-Amz-Expires");
  if (amzDate && amzExpires && /^\d+$/.test(amzExpires)) {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(amzDate);
    if (!m) return null;
    const signedAt = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
    return signedAt + Number(amzExpires) * 1000;
  }
  return null;
}

/** Returns a still-valid cached signed URL and its remaining reuse time, if any. */
export function getCachedPresign(key: string, now = Date.now()): { url: string; remainingMs: number } | null {
  const entry = cache.get(key);
  if (!entry) return null;
  const remainingMs = entry.reuseUntil - now;
  if (remainingMs < PRESIGN_MIN_CACHE_MS) {
    cache.delete(key);
    return null;
  }
  return { url: entry.url, remainingMs };
}

/**
 * Remembers a freshly signed URL. Returns how long it may be reused (ms), or 0
 * when it must not be cached (unknown or too-short expiry).
 */
export function rememberPresign(key: string, signedUrl: string, now = Date.now()): number {
  const expiresAt = signedUrlExpiresAt(signedUrl);
  if (expiresAt === null) return 0;
  const reuseMs = Math.min(expiresAt - now - PRESIGN_SAFETY_MARGIN_MS, PRESIGN_MAX_CACHE_MS);
  if (reuseMs < PRESIGN_MIN_CACHE_MS) return 0;
  if (cache.size >= PRESIGN_CACHE_MAX_ENTRIES && !cache.has(key)) {
    // Map keeps insertion order: drop the oldest entry.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { url: signedUrl, reuseUntil: now + reuseMs });
  return reuseMs;
}

/** Browser cache lifetime (whole seconds) for a redirect that stays valid for `remainingMs`. */
export function redirectMaxAgeSeconds(remainingMs: number): number {
  return Math.max(0, Math.floor(remainingMs / 1000));
}

export function clearPresignCache(): void {
  cache.clear();
}
