// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { allNavItems } from "../client/src/config/storeNavigation";
import { pearlNavigationGroups } from "../client/src/lib/pearlNavigation";
import { WorkspaceLocaleProvider, useWorkspaceLanguage, WORKSPACE_LOCALE_KEY, WORKSPACE_LOCALE_EVENT } from "../client/src/contexts/WorkspaceLocale";
import { BrandLogo } from "../client/src/components/branding/BrandLogo";
import { containsCode } from "./fixtures/sourceSyntaxContains";

let container: HTMLDivElement;
let root: Root;
function Fixture() {
  const { language, isRtl, setLanguage, text } = useWorkspaceLanguage();
  return React.createElement("section", { lang: language, dir: isRtl ? "rtl" : "ltr" },
    React.createElement("span", { "data-copy": true }, text("المبيعات", "Sales")),
    React.createElement("button", { onClick: () => setLanguage(language === "ar" ? "en" : "ar") }, "language"));
}
function render() { act(() => root.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(Fixture)))); }
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  document.documentElement.setAttribute("lang", "ar");
  document.documentElement.setAttribute("dir", "rtl");
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("Pearl navigation receives no grants and invents no destinations", () => {
  it("cannot add a forbidden destination absent from the input", () => {
    const input = allNavItems.filter(item => ["/sales", "/inventory"].includes(item.href));
    const groups = pearlNavigationGroups(input);
    expect(groups).toHaveLength(1);
    expect(groups.flatMap(g => g.items).map(i => i.href)).toEqual(["/sales", "/inventory"]);
    expect(groups.flatMap(g => g.items).some(i => i.href === "/admin" || i.href === "/cash-register")).toBe(false);
  });
  it("returns no group during permission hydration", () => { expect(pearlNavigationGroups([])).toEqual([]); });
  it("preserves original destination objects and permission metadata", () => {
    const item = allNavItems.find(i => i.href === "/new-sale")!;
    expect(pearlNavigationGroups([item])[0].items[0]).toBe(item);
    expect(pearlNavigationGroups([item])[0].items[0].permission).toBe("newSale");
  });
  it("keeps statistics before settings and does not mutate input order", () => {
    const input = [...allNavItems].reverse(); const before = [...input];
    const system = pearlNavigationGroups(input).find(g => g.id === "system")!;
    expect(system.items.map(i => i.href).slice(0, 2)).toEqual(["/reports", "/settings"]);
    expect(input).toEqual(before);
  });
});

describe("Workspace presentation locale", () => {
  it("switches all descendants, document and existing preference key together", () => {
    render(); expect(container.querySelector("section")?.getAttribute("dir")).toBe("rtl");
    act(() => container.querySelector("button")!.click());
    expect(container.querySelector("[data-copy]")?.textContent).toBe("Sales");
    expect(container.querySelector("section")?.getAttribute("dir")).toBe("ltr");
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("en");
  });
  it("bridges existing permission-copy preference and event without another locale store", () => {
    const events: string[] = [];
    const listener = (event: Event) => events.push((event as CustomEvent<string>).detail);
    window.addEventListener("milon:permission-language", listener);
    render(); act(() => container.querySelector("button")!.click());
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    expect(events).toEqual(["ar", "en"]);
    window.removeEventListener("milon:permission-language", listener);
  });
  it("restores public language and direction on unmount", () => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "en"); render();
    expect(document.documentElement.lang).toBe("en");
    act(() => root.render(null));
    expect(document.documentElement.lang).toBe("ar"); expect(document.documentElement.dir).toBe("rtl");
  });
  it("responds to existing key storage changes and ignores invalid locale events", () => {
    render();
    act(() => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "invalid" })));
    expect(container.querySelector("section")?.getAttribute("lang")).toBe("ar");
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: WORKSPACE_LOCALE_KEY })));
    expect(container.querySelector("section")?.getAttribute("lang")).toBe("en");
  });
  it("does not modify authentication storage values", () => {
    sessionStorage.setItem("authRole", "branch_manager"); sessionStorage.setItem("authOpenId", "synthetic");
    render(); act(() => container.querySelector("button")!.click());
    expect(sessionStorage.getItem("authRole")).toBe("branch_manager"); expect(sessionStorage.getItem("authOpenId")).toBe("synthetic");
    sessionStorage.clear();
  });
});

describe("Scoped design contract", () => {
  const css = readFileSync(resolve(process.cwd(), "client/src/styles/pearl-system.css"), "utf8");
  const layout = readFileSync(resolve(process.cwd(), "client/src/components/AppLayout.tsx"), "utf8");
  it("contains approved tokens, real uploaded fonts and reduced-motion rules", () => {
    for (const token of ["#F5F6F8", "#FFFFFF", "#DCE1E7", "#18283E", "#5D6A7A"]) expect(css).toContain(token);
    expect(css).toContain("font-display: swap"); expect(css).toContain("milon-noto-arabic-regular_5dde0600.woff2");
    expect(css).toContain("prefers-reduced-motion"); expect(css).not.toMatch(/url\(["']?https?:/);
  });
  it("makes dialogs scrollable without hiding content and keeps print separate", () => {
    expect(css).toContain("overflow-y: auto"); expect(css).toContain("100dvh"); expect(css).toContain("safe-area-inset-top");
    expect(css).toContain("@media print");
    // The shipped 3.2 signature already includes the X; the controls must not replace it with a mark.
    expect(layout).toContain('data-xm-brand="platform"');
    expect(layout).toContain('<BrandLogo variant="full"');
    expect(containsCode(layout, '<BrandLogo variant="full" tone="dark" alt="" width={104} height={28} />')).toBe(true);
    expect(layout).toContain('aria-label={text("X-Milon — مساحة العمل", "X-Milon — workspace")}');
    // The shared BrandLogo now supplies identity attributes instead of the retired CSS class.
    act(() => root.render(React.createElement(BrandLogo, { variant: "full", tone: "dark", alt: "", width: 104, height: 28 })));
    const signature = container.querySelector('img')!;
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(signature.getAttribute('data-xm-brand')).toBe('platform');
    expect(signature.getAttribute('data-xm-brand-variant')).toBe('full');
    expect(signature.getAttribute('src')).toBe('/milon-brand/v3/milon-logo-dark.png');
    expect(signature.getAttribute('alt')).toBe('');
    expect(signature.getAttribute('width')).toBe('104'); expect(signature.getAttribute('height')).toBe('28');
    expect(signature.getAttribute('decoding')).toBe('async');
    expect(signature.getAttribute('draggable')).toBe('false');
    expect(layout).not.toContain("counter-desktop-sidebar");
  });
});
