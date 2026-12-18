import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
const file = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const css = file("client/src/styles/counter-system.css");

describe("Counter visual-only shared style contract", () => {
  it("scopes its visual rules to screen and the Counter identity rather than document invoices", () => {
    expect(css).toContain("@media screen");
    expect(css).toContain("body.milon-counter-active");
    expect(css).toContain('[data-slot="table"]');
    expect(css).not.toMatch(/(?:^|\n)\s*table\s*\{/);
    expect(css).toContain("@media print");
    expect(css).toContain(".counter-desktop-sidebar, .counter-workspace-topbar");
  });
  it("leaves the approved POS field geometry and portalled dialog border owned by POS", () => {
    expect(css).toContain(':not(.milon-pos *, .milon-pos-dialog *)');
    expect(css).toContain(':not(.milon-pos-dialog, .milon-pos-dialog *)');
    expect(css).toContain(':is([data-slot="button"], [data-counter-button]):not(.milon-pos *, [data-slot="calendar"] *)');
    const pos = file("client/src/components/sales/pos/pos.css");
    expect(pos).toContain("--field-h: 38px");
    expect(pos).toContain(".milon-pos-dialog");
  });
  it("keeps shared touch controls at least44px and provides visible focus and disabled states", () => {
    expect(css).toContain("min-height: 44px");
    expect(css).toContain(":focus-visible");
    expect(css).toContain(":disabled");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain(".dark");
  });
  it("renders public and store navigation as vertical lists without changing iOS document reservation", () => {
    expect(css).toContain(".counter-public-nav-list");
    expect(css).toContain("flex-direction: column");
    const landing = file("client/src/pages/Landing.tsx");
    const publicShell = file("client/src/components/public/PublicShell.tsx");
    expect(landing).not.toContain('aria-label="التنقل في الصفحة"');
    expect(landing).toContain('<PublicHeader mode="marketing" />');
    expect(publicShell).toContain('aria-controls="landing-mobile-menu"');
    expect(file("client/index.html")).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
  });
});
