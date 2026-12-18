import { describe, expect, it } from "vitest";
import { BRAND_LOGO_ABSOLUTE_URL, isLegacyLogoUrl, resolveStoreLogoUrl } from "../shared/brand";

// VITE_APP_LOGO is the platform-level app logo (this project has no app.config.ts).
// It is only present in the WebDev environment, so the checks skip in hermetic CI runs.
const appLogo = process.env.VITE_APP_LOGO?.trim();
const live = process.env.CHECK_APP_LOGO_URL === "1";

describe("platform app logo setting", () => {
  it("keeps the platform logo distinct from a merchant-owned same-basename URL", () => {
    expect(resolveStoreLogoUrl(BRAND_LOGO_ABSOLUTE_URL)).toBe("");
    const owner = `https://owner.example.test${new URL(BRAND_LOGO_ABSOLUTE_URL).pathname}`;
    expect(resolveStoreLogoUrl(owner)).toBe(owner);
    expect(isLegacyLogoUrl(owner)).toBe(false);
  });
  it.skipIf(!appLogo)("points at the permanent HTTPS URL of the official logo", () => {
    expect(appLogo).toBe(BRAND_LOGO_ABSOLUTE_URL);
    expect(new URL(appLogo!).origin).toBe("https://x-milon.com");
    expect(isLegacyLogoUrl(appLogo)).toBe(false);
  });

  it.skipIf(!appLogo || !live)("serves a PNG image from that URL", async () => {
    const response = await fetch(appLogo!, { method: "GET" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }, 30_000);
});
