/**
 * Milon brand assets — single source of truth.
 *
 * The official logo is stored unmodified at client/public/brand/milon-store-logo.png.
 * Favicon and app-icon files in the same folder are resized copies of that file only.
 * Every screen, invoice, print template and SEO block must reference these constants
 * instead of hard-coding image paths.
 */

export const BRAND_SITE_URL = "https://x-milon.com";

/** Official Milon logo (original file, unmodified). */
export const BRAND_LOGO_URL = "/brand/milon-store-logo.png";

/** Absolute logo URL for structured data and external consumers. */
export const BRAND_LOGO_ABSOLUTE_URL = `${BRAND_SITE_URL}${BRAND_LOGO_URL}`;

export const BRAND_ICONS = {
  ico: "/brand/favicon.ico",
  png16: "/brand/favicon-16.png",
  png32: "/brand/favicon-32.png",
  png48: "/brand/favicon-48.png",
  appleTouch: "/brand/apple-touch-icon.png",
  app192: "/brand/icon-192.png",
  app512: "/brand/icon-512.png",
} as const;

/**
 * Retired system logos. Stores that saved settings while one of these was the default
 * still have the old path stored in the database; they are mapped to the official logo.
 */
export const LEGACY_LOGO_KEYS = [
  "logo_option_2_7b12dd74",
  "logo_bcd85d2c",
  "milon-logo-nobg_82146518",
  "milon-logo-full_c1466812",
  "/images/logo.png",
] as const;

export function isLegacyLogoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return LEGACY_LOGO_KEYS.some((key) => url.includes(key));
}

/**
 * Resolve the logo a store should display.
 * A logo the store owner uploaded from Settings is kept as-is; an empty value or a
 * retired system logo falls back to the official Milon logo.
 */
export function resolveStoreLogoUrl(url: string | null | undefined): string {
  const trimmed = url?.trim();
  if (!trimmed || isLegacyLogoUrl(trimmed)) return BRAND_LOGO_URL;
  return trimmed;
}
