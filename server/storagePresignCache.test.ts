import { beforeEach, describe, expect, it } from "vitest";
import {
  PRESIGN_CACHE_MAX_ENTRIES,
  PRESIGN_MAX_CACHE_MS,
  PRESIGN_SAFETY_MARGIN_MS,
  clearPresignCache,
  getCachedPresign,
  redirectMaxAgeSeconds,
  rememberPresign,
  signedUrlExpiresAt,
} from "./storagePresignCache";

const NOW = Date.UTC(2026, 9, 4, 12, 0, 0);
const cloudFront = (expiresAtMs: number, tag = "a") =>
  `https://d1.cloudfront.net/file-${tag}.png?Expires=${Math.floor(expiresAtMs / 1000)}&Signature=sig${tag}&Key-Pair-Id=K1`;
const s3 = (signedAt: string, seconds: number) =>
  `https://bucket.s3.amazonaws.com/file.png?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Date=${signedAt}&X-Amz-Expires=${seconds}&X-Amz-Signature=abc`;

describe("presigned storage URL cache", () => {
  beforeEach(() => clearPresignCache());

  it("reads CloudFront and S3 SigV4 expiry, and refuses URLs without one", () => {
    expect(signedUrlExpiresAt(cloudFront(NOW + 3_600_000))).toBe(NOW + 3_600_000);
    expect(signedUrlExpiresAt(s3("20261004T120000Z", 3600))).toBe(NOW + 3_600_000);
    expect(signedUrlExpiresAt("https://example.com/file.png")).toBeNull();
    expect(signedUrlExpiresAt("not a url")).toBeNull();
    expect(signedUrlExpiresAt(s3("2026-10-04", 3600))).toBeNull();
  });

  it("reuses a signed URL until the safety margin and caps the reuse window", () => {
    const url = cloudFront(NOW + 3_600_000);
    const reuseMs = rememberPresign("milon-octopus-mark.png", url, NOW);
    expect(reuseMs).toBe(PRESIGN_MAX_CACHE_MS);
    expect(getCachedPresign("milon-octopus-mark.png", NOW + 10 * 60_000)).toEqual({
      url,
      remainingMs: PRESIGN_MAX_CACHE_MS - 10 * 60_000,
    });
    // Past the reuse window the proxy must sign again.
    expect(getCachedPresign("milon-octopus-mark.png", NOW + PRESIGN_MAX_CACHE_MS)).toBeNull();
    expect(getCachedPresign("milon-octopus-mark.png", NOW + 10 * 60_000)).toBeNull();
  });

  it("never serves a URL close to its real expiry", () => {
    const url = cloudFront(NOW + 20 * 60_000);
    const reuseMs = rememberPresign("short.png", url, NOW);
    expect(reuseMs).toBe(20 * 60_000 - PRESIGN_SAFETY_MARGIN_MS);
    expect(getCachedPresign("short.png", NOW + reuseMs - 30_000)).toBeNull();
    expect(rememberPresign("nearly-expired.png", cloudFront(NOW + PRESIGN_SAFETY_MARGIN_MS + 30_000), NOW)).toBe(0);
    expect(getCachedPresign("nearly-expired.png", NOW)).toBeNull();
    expect(rememberPresign("unknown.png", "https://example.com/unknown.png", NOW)).toBe(0);
  });

  it("keys entries by storage path and stays bounded", () => {
    rememberPresign("a.png", cloudFront(NOW + 3_600_000, "a"), NOW);
    rememberPresign("b.png", cloudFront(NOW + 3_600_000, "b"), NOW);
    expect(getCachedPresign("a.png", NOW)?.url).toContain("file-a.png");
    expect(getCachedPresign("b.png", NOW)?.url).toContain("file-b.png");
    for (let index = 0; index < PRESIGN_CACHE_MAX_ENTRIES + 5; index += 1) {
      rememberPresign(`bulk-${index}.png`, cloudFront(NOW + 3_600_000, String(index)), NOW);
    }
    expect(getCachedPresign("a.png", NOW)).toBeNull();
    expect(getCachedPresign(`bulk-${PRESIGN_CACHE_MAX_ENTRIES + 4}.png`, NOW)).not.toBeNull();
  });

  it("turns the remaining reuse time into a whole-second browser cache lifetime", () => {
    expect(redirectMaxAgeSeconds(PRESIGN_MAX_CACHE_MS)).toBe(3000);
    expect(redirectMaxAgeSeconds(1_999)).toBe(1);
    expect(redirectMaxAgeSeconds(-5)).toBe(0);
  });
});
