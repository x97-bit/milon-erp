import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
const css = read("client/src/styles/workspace.css");
const sizeLayer = css.slice(css.indexOf("/* Pass 6 sizing layer"));

describe("comfortable store-workspace sizing", () => {
  it("scales progressively with browser-relative units, without zoom or layout transforms", () => {
    expect(css).toContain("html.milon-workspace-scale { font-size: 112.5%; }");
    for (const [width, scale] of [[640, 115.625], [1024, 118.75], [1280, 121.875], [1440, 125]]) {
      expect(css).toContain(`@media (min-width: ${width}px) { html.milon-workspace-scale { font-size: ${scale}%; } }`);
    }
    expect(sizeLayer).not.toMatch(/\bzoom\s*:|transform\s*:\s*scale/);
    expect(css).toContain("@media print { html.milon-workspace-scale { font-size: 100%; } }");
  });

  it("keeps sizing screen-only and attached to the existing store scope, including portals", () => {
    expect(sizeLayer).toContain("@media screen {");
    expect(sizeLayer).toContain("body.milon-workspace-active");
    const layout = read("client/src/components/AppLayout.tsx");
    expect(layout).toContain("if (isLauncher) return;");
    expect(layout).toContain("document.body.classList.remove(WORKSPACE_BODY_CLASS)");
    expect(layout).toContain("document.documentElement.classList.remove(WORKSPACE_SCALE_CLASS)");
    expect(read("client/src/index.css")).not.toContain("Pass 6 sizing layer");
  });

  it("normalizes UI tables without selecting inline-styled invoice document tables", () => {
    expect(sizeLayer).toContain("table[class] { font-size: 0.9375rem; }");
    expect(sizeLayer).not.toMatch(/(?:store-workspace|milon-workspace-active)\s+table\s*[{,]/);
    expect(sizeLayer).toContain('[data-slot="table-head"] { height: 3rem; }');
    expect(sizeLayer).toContain(':not([class*="py-"], [class*="p-0"])');
    expect(sizeLayer).toContain(':not([class*="px-"], [class*="p-0"])');
    const invoice = read("client/src/components/Invoice.tsx");
    expect(invoice).toContain('width: "210mm"');
    expect(invoice).not.toMatch(/<table\b[^>]*className/);
  });

  it("sets consistent targets while retaining calendar geometry and non-text input types", () => {
    expect(sizeLayer).toContain('[data-slot="button"]:not([data-slot="calendar"] *)');
    expect(sizeLayer).toContain("min-height: 2.5rem;");
    expect(sizeLayer).toContain("min-width: 2.5rem;");
    expect(sizeLayer).toContain('[data-slot="input"]:not([type="checkbox"], [type="radio"], [type="hidden"])');
    expect(sizeLayer).toContain('[data-slot="select-trigger"]');
    expect(sizeLayer).toContain('[data-slot="tabs-trigger"] { font-size: 0.9375rem; }');
  });

  it("uses one responsive page-title hierarchy and preserves small notification badges", () => {
    expect(sizeLayer).toContain('main h1:not([role="alert"] *)');
    expect(sizeLayer).toContain("font-size: 1.75rem;");
    expect(sizeLayer).toContain("@media screen and (max-width: 640px)");
    expect(sizeLayer).toContain("@media screen and (max-width: 375px)");
    expect(sizeLayer).toContain(".text-\\[0\\.75rem\\]:not(.h-4, .h-5, .h-6, .w-4, .w-5, .w-6)");
  });

  it("keeps quiet launcher labels readable in its local style layer without a new runtime", () => {
    const launcher = read("client/src/styles/launcher-quiet.css");
    const composition = read("client/src/styles/pearl-01-workspace.css");
    const page = read("client/src/pages/StoreAppLauncher.tsx");
    expect(page).toContain('import "@/styles/pearl-01-workspace.css"');
    expect(page).not.toContain('from "framer-motion"');
    expect(composition).toMatch(/\.counter-launcher-page \.launcher-tile-label\s*\{[^}]*font-size: 19px;/);
    const phone = composition.slice(composition.indexOf("@media (max-width: 580px)"), composition.indexOf("@media (max-width: 380px)"));
    expect(phone).toMatch(/\.counter-launcher-page \.launcher-tile\s*\{[^}]*padding: 8px 2px 12px;[^}]*min-block-size: 148px;/);
    expect(phone).toMatch(/\.counter-launcher-page \.launcher-icon-wrap\s*\{[^}]*inline-size: min\(100%, 124px\);/);
    // Desktop labels are 19px; both container-query and fallback phone labels are 18px.
    expect([...composition.matchAll(/\.launcher-tile-label\s*\{[^}]*font-size:\s*(\d+)px/g)].map(match => Number(match[1]))).toEqual([19, 18, 18]);
    expect(launcher).toMatch(/\.counter-launcher-page \.launcher-category-select\s*\{[^}]*min-height: 48px;[^}]*font-size: 17px;/);
    expect(launcher).toContain('.counter-launcher-page .launcher-tile:focus-visible { outline: 2px solid var(--launcher-focus); outline-offset: 3px; }');
    expect(launcher).toContain("@media (prefers-reduced-motion: reduce)");
    expect(composition).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("unifies the same sizes in the super-admin shell and its dialogs without the store palette", () => {
    const admin = read("client/src/components/SuperAdminLayout.tsx");
    expect(admin).toContain('export const ADMIN_SCALE_CLASS = "milon-workspace-scale";');
    expect(admin).toContain('export const ADMIN_SIZING_CLASS = "milon-admin-sizing";');
    expect(admin).toContain("document.documentElement.classList.remove(ADMIN_SCALE_CLASS)");
    expect(admin).toContain("document.body.classList.remove(ADMIN_SIZING_CLASS)");
    expect(admin).toContain('className="milon-admin-shell');
    for (const rule of [
      'body.milon-admin-sizing) table[class] { font-size: 0.9375rem; }',
      'body.milon-admin-sizing) [data-slot="table-head"] { height: 3rem; }',
      'body.milon-admin-sizing) [data-slot="tabs-trigger"] { font-size: 0.9375rem; }',
      ':is(.store-workspace, .milon-admin-shell) main h1:not([role="alert"] *)',
    ]) expect(sizeLayer).toContain(rule);
    // Admin keeps its own colours and night mode: the warm store tokens stay store-only.
    const palette = css.slice(css.indexOf(".store-workspace,\nbody.milon-workspace-active {"), css.indexOf("/* Quiet KPI tile"));
    expect(palette).toContain("--primary: #112b4f;");
    expect(palette).not.toContain("milon-admin");
  });

  it("uses tokenized sizes with a 12px floor on every admin and agent screen", () => {
    const files = [
      "client/src/components/SuperAdminLayout.tsx",
      "client/src/pages/AgentDashboard.tsx",
      ...readdirSync(path.resolve(import.meta.dirname, "..", "client/src/pages"))
        .filter(name => /^SuperAdmin.*\.tsx$/.test(name))
        .map(name => `client/src/pages/${name}`),
    ];
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = read(file);
      for (const match of text.matchAll(/text-\[(\d*\.?\d+)px\]/g)) expect(Number(match[1]), file).toBeGreaterThanOrEqual(12);
      for (const match of text.matchAll(/text-\[(\d*\.?\d+)rem\]/g)) expect(Number(match[1]), file).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("scales the agent portal only while it is open and never in print", () => {
    const agent = read("client/src/pages/AgentDashboard.tsx");
    expect(agent).toContain('export const AGENT_SCALE_CLASS = "milon-agent-scale";');
    expect(agent).toContain("document.documentElement.classList.remove(AGENT_SCALE_CLASS)");
    const agentCss = read("client/src/styles/public-secondary.css");
    expect(agentCss).toContain("html.milon-agent-scale { font-size: 112.5%; }");
    expect(agentCss).toContain("@media (min-width: 1440px) { html.milon-agent-scale { font-size: 125%; } }");
    expect(agentCss).toContain("@media print { html.milon-agent-scale { font-size: 100%; } }");
    expect(read("client/src/pages/AgentLogin.tsx")).not.toContain("milon-agent-scale");
  });

  it("keeps centred dialogs centred on phones (no margin on top of translate(-50%))", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 640px) {"), css.indexOf("@media (max-width: 375px)"));
    expect(phone).toContain("width: calc(100% - 1rem);");
    expect(phone).toMatch(/\[data-slot="dialog-content"\]\[role="dialog"\],[\s\S]*?\{ margin: 0; \}/);
    expect(read("client/src/components/ui/dialog.tsx")).toContain("translate-x-[-50%]");
  });
});
