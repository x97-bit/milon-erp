/**
 * Milon v3 brand assets — shared, same-origin source of truth.
 *
 * Copy reviewed final raster assets to client/public/milon-brand/v3/ before merging.
 * Names and export dimensions are specified in the integration package ASSET-MAPPING.md.
 * Full/mark constants identify the platform only, not a merchant. Merchant-owned slots
 * must use resolveStoreLogoUrl and omit the image when it returns an empty string.
 * PNG is intentional: print/PDF raster validation must not depend on remote SVG,
 * storage redirects, authenticated requests or canvas-based image conversion.
 * Dark variants are screen-only; printed documents use the light variants.
 */
export const BRAND_SITE_URL = "https://x-milon.com";

/** Approved v3 master raster. SEO / structured data only. */
export const BRAND_LOGO_MASTER_URL = "/milon-brand/v3/milon-logo-master.png";
/** Full v3 logo, transparent — light surfaces and printed documents. */
export const BRAND_LOGO_URL = "/milon-brand/v3/milon-logo-light.png";
/** Full v3 logo, transparent — dark screen surfaces only. */
export const BRAND_LOGO_DARK_URL = "/milon-brand/v3/milon-logo-dark.png";
/** V3 mark only, transparent — small screen and print placements. */
export const BRAND_MARK_URL = "/milon-brand/v3/milon-mark-light.png";
/** V3 mark, transparent — small placements on dark screen surfaces only. */
export const BRAND_MARK_DARK_URL = "/milon-brand/v3/milon-mark-dark.png";

/** Absolute, permanent HTTPS URL of the master logo (structured data, app config, external consumers). */
export const BRAND_LOGO_ABSOLUTE_URL = `${BRAND_SITE_URL}${BRAND_LOGO_MASTER_URL}`;

export const BRAND_ICONS = {
  ico: "/milon-brand/v3/favicon.ico",
  png16: "/milon-brand/v3/favicon-16.png",
  png32: "/milon-brand/v3/favicon-32.png",
  png48: "/milon-brand/v3/favicon-48.png",
  appleTouch: "/milon-brand/v3/apple-touch-icon.png",
  app192: "/milon-brand/v3/icon-192.png",
  app512: "/milon-brand/v3/icon-512.png",
} as const;

/** Every official brand file. */
export const BRAND_ASSET_URLS = [
  BRAND_LOGO_MASTER_URL,
  BRAND_LOGO_URL,
  BRAND_LOGO_DARK_URL,
  BRAND_MARK_URL,
  BRAND_MARK_DARK_URL,
  ...Object.values(BRAND_ICONS),
] as const;

/** Previous official defaults may still be stored in shop settings. Render-only migration:
 * exact known paths on the platform origin, never arbitrary filenames on an owner's CDN.
 * Legacy recognition below applies the same origin/path boundary.
 */
export const PREVIOUS_BRAND_ASSET_URLS = [
  "/manus-storage/milon-store-logo_c72cc568.png",
  "/manus-storage/milon-store-logo-light_cc6c32cb.png",
  "/manus-storage/milon-store-logo-dark_5850a11a.png",
  "/manus-storage/milon-octopus-mark_d3974022.png",
  "/manus-storage/milon-octopus-mark-dark_318b2a14.png",
  "/manus-storage/favicon_db7ba253.ico",
  "/manus-storage/favicon-16_fd563b4a.png",
  "/manus-storage/favicon-32_cda4c274.png",
  "/manus-storage/favicon-48_270d8d86.png",
  "/manus-storage/apple-touch-icon_989af671.png",
  "/manus-storage/icon-192_0a659ac2.png",
  "/manus-storage/icon-512_3778154b.png",
] as const;

/** Exact public aliases shipped in 3.1, including secondary/launcher icon paths.
 * Used only to distinguish platform identity from merchant logos; no asset URLs are changed.
 */
export const PLATFORM_LOGO_ALIAS_URLS = [
  "/apple-touch-icon.png",
  "/favicon-128.png",
  "/favicon-16.png",
  "/favicon-256.png",
  "/favicon-32.png",
  "/favicon-48.png",
  "/favicon-64.png",
  "/favicon.ico",
  "/favicon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/milon-brand/v3/apple-touch-icon.png",
  "/milon-brand/v3/favicon-128.png",
  "/milon-brand/v3/favicon-16.png",
  "/milon-brand/v3/favicon-256.png",
  "/milon-brand/v3/favicon-32.png",
  "/milon-brand/v3/favicon-48.png",
  "/milon-brand/v3/favicon-64.png",
  "/milon-brand/v3/favicon.ico",
  "/milon-brand/v3/icon-192.png",
  "/milon-brand/v3/icon-512.png",
  "/milon-brand/v3/icon-maskable-192.png",
  "/milon-brand/v3/icon-maskable-512.png",
  "/milon-brand/v3/milon-logo-dark.png",
  "/milon-brand/v3/milon-logo-light.png",
  "/milon-brand/v3/milon-logo-master.png",
  "/milon-brand/v3/milon-mark-dark.png",
  "/milon-brand/v3/milon-mark-light.png",

] as const;

function isKnownBrandAssetUrl(value: string, assets: readonly string[]): boolean {
  try {
    const parsed = new URL(value, BRAND_SITE_URL);
    if (parsed.origin !== BRAND_SITE_URL || parsed.username || parsed.password) return false;
    return assets.includes(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Retired system logos. Stores that saved settings while one of these was the default still have
 * the old path stored in the database; merchant renderers omit these without writing settings.
 */
export const LEGACY_LOGO_KEYS = [
  "milon-logo-nobg_82146518",
  "logo_option_2_7b12dd74",
  "milon-logo-full_c1466812",
  "logo_bcd85d2c",
  "milon-favicon",
  "milon-apple-touch-icon_",
  "/images/logo.png",
  // Interim PNG export superseded by the official SVG artwork.
  "milon-store-logo_3f32f315",
  "milon-store-logo-light_3a074852",
  "milon-store-logo-dark_a8c81655",
  "milon-octopus-mark_81d770d8",
  // Black-wordmark SimpleSuitsStoreBlackLogo.svg export, replaced by the purple/orange artwork.
  "milon-store-logo_e8a68f9b",
  "milon-store-logo-light_cf89e680",
  "milon-store-logo-dark_65d5f6c0",
  "milon-octopus-mark_0fb96795",
  "favicon_e18d98eb",
  "favicon-16_21d9007d",
  "favicon-32_5eed448c",
  "favicon-48_81fcf4e8",
  "apple-touch-icon_7e907517",
  "icon-192_6ac61bb1",
  "icon-512_0ac9d865",
  // Ring-emblem / white-tile icon draft uploaded during the same change, never released.
  "milon-octopus-mark_a4925bed",
  "favicon_09d015d4",
  "favicon-16_b118dbb9",
  "favicon-32_dd7f199c",
  "favicon-48_7c3e5097",
  "apple-touch-icon_1bd9750f",
  "icon-192_c3a1cfe1",
  "icon-512_f70009f4",
  "milon-store-logo-dark_1a6957c4",
] as const;

/** Recognize only known platform locations, never a matching filename on an owner's host.
 * Fingerprinted keys are exact filenames. The two historical unversioned icon families
 * are constrained to the platform storage root, a short fingerprint and raster extension.
 */
export function isLegacyLogoUrl(url: string | null | undefined): boolean {
  const value = url?.trim();
  if (!value) return false;
  let parsed: URL;
  try { parsed = new URL(value, BRAND_SITE_URL); } catch { return false; }
  if (parsed.origin !== BRAND_SITE_URL || parsed.username || parsed.password) return false;
  return LEGACY_LOGO_KEYS.some(key => {
    if (key.startsWith("/")) return parsed.pathname === key;
    if (key === "milon-favicon" || key === "milon-apple-touch-icon_") {
      const stem = key === "milon-favicon" ? "milon-favicon(?:-(?:16|32|48|64|128|256))?(?:_[0-9a-f]{8})?" : "milon-apple-touch-icon_[0-9a-f]{8}";
      return new RegExp(`^/manus-storage/${stem}\\.(?:png|ico|webp)$`, "i").test(parsed.pathname);
    }
    return parsed.pathname === `/manus-storage/${key}.png` || parsed.pathname === `/manus-storage/${key}.ico`;
  });
}

/** Empty, retired or official platform identity is not a merchant-uploaded logo. */
export function isSystemLogoUrl(url: string | null | undefined): boolean {
  const value = url?.trim();
  if (!value) return true;
  return isLegacyLogoUrl(value)
    || isKnownBrandAssetUrl(value, BRAND_ASSET_URLS)
    || isKnownBrandAssetUrl(value, PREVIOUS_BRAND_ASSET_URLS)
    || isKnownBrandAssetUrl(value, PLATFORM_LOGO_ALIAS_URLS);
}

/** Render-only merchant identity: preserve custom URLs; otherwise omit the image.
 * This does not validate image bytes or HTML attributes: exporters retain their safety gates.
 * No fallback argument: platform assets must never be inserted as a fictitious shop logo.
 */
export function resolveStoreLogoUrl(url: string | null | undefined): string {
  const value = url?.trim();
  return !value || isSystemLogoUrl(value) ? "" : value;
}
