/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, canView: () => true }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: vi.fn(), prefetchRoutesWhenIdle: () => () => undefined }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
import { AppLayout } from "@/components/AppLayout";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { clearWorkspaceLeaveGuards, installWorkspaceLeaveGuard, registerWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useLocation } from "wouter";
let root: Root;
let container: HTMLDivElement;
let uninstall: () => void;
function Route() { const [path] = useLocation(); return h("section", { "data-counter-page": path }, h("h1", null, path)); }
async function render() { await act(async () => root.render(h(ThemeProvider, { switchable: true }, h(AppLayout, null, h(Route))))); }
async function visit(path: string) { await act(async () => history.pushState(null, "", path)); }
function button() { return container.querySelector<HTMLButtonElement>('button[aria-label="Back to previous page"]')!; }
async function click(node: HTMLElement) { await act(async () => node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))); }
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in leave fixture"); }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  sessionStorage.clear(); localStorage.clear(); localStorage.setItem(WORKSPACE_LOCALE_KEY, "en"); clearWorkspaceLeaveGuards();
  history.replaceState(null, "", "/reports?tab=stock#first"); uninstall = installWorkspaceLeaveGuard();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); uninstall(); clearWorkspaceLeaveGuards(); localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("shell integration with parent workspace leave guard", () => {
  it("confirms once before app Back and consumes only its matching native-pop approval", async () => {
    await render(); await visit("/inventory?filter=available#second"); await visit("/sales?status=paid#third");
    const release = registerWorkspaceLeaveGuard("Synthetic unsaved draft"); const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const done = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    await act(async () => { button().click(); await done; });
    expect(location.pathname + location.search + location.hash).toBe("/inventory?filter=available#second");
    expect(confirm).toHaveBeenCalledTimes(1); expect(confirm).toHaveBeenCalledWith("Synthetic unsaved draft");
    const next = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    await act(async () => { history.back(); await next; });
    expect(location.pathname + location.search + location.hash).toBe("/reports?tab=stock#first"); expect(confirm).toHaveBeenCalledTimes(2);
    release();
  });

  it("does not unmount a rejected draft or call native Back when app Back is denied", async () => {
    await render(); await visit("/inventory?filter=low#draft"); const release = registerWorkspaceLeaveGuard("Synthetic unsaved draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false); const back = vi.spyOn(history, "back"); const surface = container.querySelector("section[data-counter-page]");
    await click(button()); expect(confirm).toHaveBeenCalledTimes(1); expect(back).not.toHaveBeenCalled(); expect(location.pathname).toBe("/inventory"); expect(container.querySelector("section[data-counter-page]")).toBe(surface);
    release();
  });

  it("confirms once per Home click and keeps the draft in place when cancelled", async () => {
    await render(); await visit("/inventory");
    const release = registerWorkspaceLeaveGuard("Synthetic unsaved draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      const home = container.querySelector<HTMLAnchorElement>("a.xm-home-link")!;
      await click(home);
      expect(location.pathname).toBe("/inventory");
      expect(confirm).toHaveBeenCalledTimes(1);
      confirm.mockReturnValue(true);
      await click(home);
      expect(location.pathname).toBe("/dashboard");
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally { release(); }
  });
  it("leaves native top shortcut/brand links to document capture with one confirmation and no duplicate shell prompt", async () => {
    await render(); await visit("/sales"); const release = registerWorkspaceLeaveGuard("Synthetic unsaved draft"); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const shortcut = container.querySelector<HTMLAnchorElement>('.tp-shortcuts a.xm-group-route[href="/inventory"]')!;
    expect(shortcut).not.toBeNull();
    await click(shortcut); expect(location.pathname).toBe("/sales"); expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true); await click(shortcut); expect(location.pathname).toBe("/inventory"); expect(confirm).toHaveBeenCalledTimes(2);
    await click(container.querySelector<HTMLAnchorElement>("a.pearl-brand")!); expect(location.pathname).toBe("/dashboard"); expect(confirm).toHaveBeenCalledTimes(3);
    release();
  });
});
