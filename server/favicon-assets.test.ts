import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Milon favicon configuration", () => {
  const root = resolve(import.meta.dirname, "..");
  const html = readFileSync(resolve(root, "client/index.html"), "utf8");
  const manifest = JSON.parse(
    readFileSync(resolve(root, "client/public/manifest.json"), "utf8"),
  );

  it("links the branded favicon formats in the HTML head", () => {
    expect(html).toContain("milon-favicon_06535b38.ico");
    expect(html).toContain("milon-favicon-16_07055888.png");
    expect(html).toContain("milon-favicon-32_6fb25e27.png");
    expect(html).toContain("milon-apple-touch-icon_03539cc1.png");
  });

  it("uses the Milon app icons and orange brand theme in the manifest", () => {
    expect(manifest.theme_color).toBe("#e67e22");
    expect(manifest.background_color).toBe("#ffffff");
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192", src: expect.stringContaining("milon-favicon-192") }),
        expect.objectContaining({ sizes: "512x512", src: expect.stringContaining("milon-favicon-512") }),
      ]),
    );
  });
});
