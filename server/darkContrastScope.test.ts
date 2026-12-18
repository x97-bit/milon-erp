import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const cssRoot = "client/src/styles/";
const load = (path: string) => readFileSync(path, "utf8");
const index = load(cssRoot + "dark-contrast.css");
const slices = readdirSync(cssRoot).filter(name => /^dark-fix-[a-z-]+\.css$/.test(name)).sort();
const refs = [...index.matchAll(/@import\s+"\.\/(dark-fix-[a-z-]+\.css)"\s*;/g)].map(m => m[1]).sort();

describe("Authenticated dark contrast stylesheet", () => {
  it("loads from both authenticated layouts, never from the public entry", () => {
    for (const layout of ["AppLayout", "SuperAdminLayout"]) {
      const source = load(`client/src/components/${layout}.tsx`);
      expect(source.match(/import "@\/styles\/dark-contrast\.css";/g)).toHaveLength(1);
    }
    for (const file of ["client/src/main.tsx", "client/src/App.tsx", "client/src/index.css", "client/src/styles/public-unified.css"]) {
      expect(load(file)).not.toMatch(/dark-(?:contrast|fix-)/);
    }
  });
  it("wires every maintained contrast partial exactly once", () => {
    expect(slices.length).toBeGreaterThan(0);
    expect(refs).toEqual(slices.filter(name => name !== "dark-fix-agent.css"));
    expect(load("client/src/pages/AgentDashboard.tsx")).toContain('import "@/styles/dark-fix-agent.css";');
    expect(load("client/src/pages/AgentLogin.tsx")).not.toContain("dark-fix-agent");
    expect(index).toContain("--xm-dark-release");
  });
  it.each(slices)("keeps %s screen-only and independent of assets, animation and layout", name => {
    const css = load(cssRoot + name).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css.trim()).toMatch(/^@media\s+screen\b/);
    expect(css).toMatch(/\.dark\b/);
    expect(css).not.toMatch(/@(?:font-face|keyframes|import)|url\s*\(|@media\s+print|(?:^|[;{])\s*(?:display|position|font-size|direction|transform|opacity|pointer-events|visibility)\s*:/im);
  });
});
