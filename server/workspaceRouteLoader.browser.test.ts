/* @vitest-environment jsdom */
import React, { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteLoader } from "@/components/WorkspaceRouteLoader";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";
import { PageLoader } from "@/App";

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount()); container.remove(); localStorage.clear();
  document.documentElement.classList.remove("dark");
  expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("immediate workspace chunk fallback", () => {
  it.each(["ar", "en"])("is meaningful on the first commit in %s and retains pending semantics", language => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
    act(() => root.render(h(WorkspaceLocaleProvider, null, h(RouteLoader))));
    const fallback = container.querySelector<HTMLElement>("[data-launcher-route-pending]")!;
    const label = language === "ar" ? "جاري فتح الصفحة" : "Opening page";
    expect(fallback.getAttribute("aria-label")).toBe(label);
    expect(fallback.textContent).toContain(label);
    expect(fallback.getAttribute("aria-busy")).toBe("true");
    expect(fallback.getAttribute("aria-live")).toBe("polite");
    expect(fallback.lang).toBe(language);
    expect(fallback.dir).toBe(language === "ar" ? "rtl" : "ltr");
    expect(fallback.querySelectorAll('[aria-hidden="true"] .bg-muted, [aria-hidden="true"] [class*="bg-muted/"]').length).toBeGreaterThan(4);
    expect(fallback.querySelector('[data-counter-page], header, button, input')).toBeNull();
    expect(fallback.innerHTML).not.toMatch(/animate-|#[0-9a-fA-F]{3,8}/);
  });

  it("keeps theme-owned neutral tokens and no delayed visibility or animation", () => {
    document.documentElement.classList.add("dark");
    act(() => root.render(h(RouteLoader)));
    expect(container.textContent).toContain("جاري فتح الصفحة");
    const source = readFileSync("client/src/components/WorkspaceRouteLoader.tsx", "utf8");
    expect(source).toContain("bg-muted"); expect(source).toContain("border-border"); expect(source).toContain("text-muted-foreground");
    expect(source).not.toMatch(/setTimeout|requestAnimationFrame|useState|animate-|#[0-9a-fA-F]{3,8}/);
    const app = readFileSync("client/src/App.tsx", "utf8");
    const internal = app.slice(app.indexOf("function SuperAdminRoutes()"), app.indexOf("function PublicRoutes()"));
    expect(internal.match(/fallback=\{<RouteLoader \/>\}/g)).toHaveLength(9);
    expect(internal).not.toContain("fallback={<PageLoader />}");
    expect(app).not.toContain("window.setTimeout(() => setVisible(true), 250)");
  });
});

describe("top-level chunk loader presentation", () => {
  it.each(["/login", "/about", "/attendance/enroll/example", "/sales", "/super-admin/usage", "/agent/dashboard"])("uses the correct independent locale on %s without persisting anything", path => {
    const internal = path === "/sales" || path.startsWith("/super-admin") || path === "/agent/dashboard";
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, internal ? "ar" : "en");
    localStorage.setItem(WORKSPACE_LOCALE_KEY, internal ? "en" : "ar");
    const before = { ...localStorage };
    history.replaceState(null, "", path);
    act(() => root.render(h(PageLoader)));
    const loader = container.querySelector<HTMLElement>(".xm-access-surface")!;
    expect(loader.getAttribute("aria-label")).toBe("Loading Milon");
    expect(loader.getAttribute("aria-busy")).toBe("true");
    expect(loader.lang).toBe("en"); expect(loader.dir).toBe("ltr");
    expect(loader.querySelector(".xm-transit-spinner")?.getAttribute("aria-hidden")).toBe("true");
    expect(loader.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect({ ...localStorage }).toEqual(before);
  });
});
