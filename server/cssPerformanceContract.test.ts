import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const source = (path: string) => readFileSync(resolve(root, path), "utf8");
const bytes = (path: string) => statSync(resolve(root, path)).size;

describe("global CSS performance contracts", () => {
  const globalCss = source("client/src/index.css");
  const workspaceCss = source("client/src/styles/workspace.css");
  const publicSecondaryCss = source("client/src/styles/public-secondary.css");
  const appLayout = source("client/src/components/AppLayout.tsx");
  const superAdminLayout = source("client/src/components/SuperAdminLayout.tsx");
  const publicChrome = source("client/src/components/landing/PublicSiteChrome.tsx");

  it("limits the critical Tailwind scan to entry routes and keeps a strict source budget", () => {
    expect(globalCss).toContain('@import "tailwindcss" source(none)');
    expect(globalCss).toContain('@source "./pages/Landing.tsx"');
    expect(globalCss).toContain('@source "./pages/Login.tsx"');
    expect(globalCss).not.toContain('@source "./pages";');
    expect(globalCss).not.toContain('@import "tw-animate-css"');
    expect(bytes("client/src/index.css")).toBeLessThan(8_500);
  });

  it("loads operational utilities and print rules only with authenticated layouts", () => {
    expect(appLayout).toContain('import "@/styles/workspace.css"');
    expect(superAdminLayout).toContain('import "@/styles/workspace.css"');
    expect(workspaceCss).toContain('@tailwind utilities source(none)');
    expect(workspaceCss).toContain('@media print');
    expect(globalCss).not.toContain('@media print');
  });

  it("keeps secondary public routes out of the landing and login stylesheet", () => {
    expect(publicChrome).toContain('import "@/styles/public-secondary.css"');
    expect(publicSecondaryCss).toContain('@source "../pages/About.tsx"');
    expect(publicSecondaryCss).toContain('@source "../pages/Blog.tsx"');
    expect(publicSecondaryCss).not.toContain('@source "../components/ui";');
    expect(publicSecondaryCss).not.toContain('@import "tw-animate-css"');
  });

  it("preserves RTL tokens and reduced-motion safeguards without legacy animations", () => {
    expect(globalCss).toContain("--font-sans: \"Cairo\"");
    expect(globalCss).not.toContain('"Inter"');
    expect(globalCss).not.toContain('"JetBrains Mono"');
    expect(globalCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(workspaceCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(globalCss).not.toMatch(/shimmer-gold|animate-float|animate-pulse-glow|animate-scale-pulse|@keyframes aurora/);
  });
});
