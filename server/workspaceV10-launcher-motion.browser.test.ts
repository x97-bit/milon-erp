/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Same page-level React fixture/mocks as workspaceV8-StoreAppLauncher: keep
// permission, locale, theme, navigation and private banner side effects isolated.
const state = vi.hoisted(() => ({
  language: "en", theme: "light", navigate: vi.fn(), prefetch: vi.fn(), toggleTheme: vi.fn(), fetch: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, canView: () => true }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language, isRtl: state.language === "ar",
  text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: state.theme, toggleTheme: state.toggleTheme }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/dashboard", state.navigate], Link: ({ children, ...props }: any) => createElement("a", props, children) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: state.prefetch }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/counter/CounterPage", () => ({ CounterPage: ({ children, className }: any) => createElement("div", { className }, children) }));
import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { LauncherHeaderThemeToggle } from "@/components/launcher/LauncherHeaderThemeToggle";

let root: Root | undefined;
let container: HTMLDivElement;
let storageWrites: ReturnType<typeof vi.spyOn>[];
let storageBefore: { local: Record<string, string>; session: Record<string, string> };
function storageSnapshot() { return { local: { ...localStorage }, session: { ...sessionStorage } }; }
async function render() {
  if (!root) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  // The theme button now belongs to AppLayout, not the page body. Mount its
  // real component in a shell-shaped fixture; the design test verifies the
  // actual AppLayout placement without introducing shell timers/private queries.
  await act(async () => root?.render(createElement(React.Fragment, null,
    createElement("header", { className: "pearl-topbar workspace-launcher-header" },
      createElement("div", { className: "workspace-launcher-header-end" }, createElement(LauncherHeaderThemeToggle))),
    createElement(StoreAppLauncher))));
}
async function unmount() { await act(async () => root?.unmount()); root = undefined; }
function expectMotion(enabled: boolean) {
  expect(container.querySelector(".launcher-container")?.getAttribute("data-launcher-motion")).toBe(enabled ? "on" : "off");
  expect(container.querySelector(".launcher-motion-toggle")).toBeNull();
  expect([...container.querySelector(".launcher-discovery")!.children].map(child => child.className)).toEqual(["launcher-search-area", "launcher-category-field"]);
}
function mediaFixture(matches = false, legacy = false) {
  const listeners = new Set<() => void>();
  const media = {
    matches, media: "(prefers-reduced-motion: reduce)",
    addEventListener: legacy ? undefined : vi.fn((type: string, listener: () => void) => { expect(type).toBe("change"); listeners.add(listener); }),
    removeEventListener: legacy ? undefined : vi.fn((type: string, listener: () => void) => { expect(type).toBe("change"); listeners.delete(listener); }),
    addListener: vi.fn((listener: () => void) => { listeners.add(listener); }),
    removeListener: vi.fn((listener: () => void) => { listeners.delete(listener); }),
  };
  const matchMedia = vi.fn((query: string) => { expect(query).toBe(media.media); return media; });
  vi.stubGlobal("matchMedia", matchMedia);
  return { media, listeners, matchMedia, change: async (next: boolean) => {
    await act(async () => { media.matches = next; listeners.forEach(listener => listener()); });
  } };
}

beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); state.language = "en"; state.theme = "light";
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("theme", "light"); localStorage.setItem("milon-workspace-locale", "en");
  sessionStorage.setItem("authDisplayName", "Synthetic User"); sessionStorage.setItem("authStoreName", "Synthetic Store");
  sessionStorage.setItem("authToken", "synthetic-not-a-real-token");
  storageBefore = storageSnapshot();
  storageWrites = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(Storage.prototype, "removeItem"), vi.spyOn(Storage.prototype, "clear")]; vi.stubGlobal("fetch", state.fetch);
});
afterEach(async () => {
  try {
    await unmount();
    expect(storageSnapshot()).toEqual(storageBefore);
    storageWrites.forEach(writer => expect(writer).not.toHaveBeenCalled());
    expect(state.fetch).not.toHaveBeenCalled(); expect(state.navigate).not.toHaveBeenCalled();
  } finally {
    container?.remove(); localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});

describe("Workspace v10 localized launcher motion", () => {
  it("automatically follows device motion only in this mounted launcher without replacing native routes, icon images, or theme behavior", async () => {
    const fixture = mediaFixture(); await render();
    const foreign = document.createElement("div"); foreign.className = "launcher-container"; foreign.dataset.launcherMotion = "on"; document.body.appendChild(foreign);
    try {
      const links = [...container.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")];
      const images = [...container.querySelectorAll<HTMLImageElement>(".launcher-3d-image")];
      const hrefs = links.map(link => link.getAttribute("href"));
      expect(links).toHaveLength(20); expect(images).toHaveLength(20);
      expect(hrefs).toEqual([
        "/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery",
        "/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal",
        "/maintenance", "/warranties", "/hr", "/loyalty", "/reports", "/settings", "/trash", "/support",
      ]);
      const groups = [...container.querySelectorAll("section[data-launcher-group]")];
      expect(groups.map(group => group.getAttribute("data-launcher-group"))).toEqual(["daily", "finance", "service", "system"]);
      expectMotion(true);
      await fixture.change(true); expectMotion(false);
      expect(foreign.dataset.launcherMotion).toBe("on");
      expect([...container.querySelectorAll("a.launcher-tile")]).toEqual(links);
      expect([...container.querySelectorAll(".launcher-3d-image")]).toEqual(images);
      expect(links.map(link => link.getAttribute("href"))).toEqual(hrefs);
      expect(state.prefetch).not.toHaveBeenCalled(); expect(state.toggleTheme).not.toHaveBeenCalled();
      const theme = container.querySelector<HTMLButtonElement>("header.workspace-launcher-header .workspace-launcher-header-end .launcher-theme-toggle")!;
      expect(theme).toBeInstanceOf(HTMLButtonElement);
      expect(theme.type).toBe("button"); expect(theme.getAttribute("aria-label")).toBe("Enable dark mode");
      expect(theme.getAttribute("aria-pressed")).toBe("false");
      await act(async () => theme.click());
      expect(state.toggleTheme).toHaveBeenCalledTimes(1); expectMotion(false);
      state.theme = "dark"; await render();
      expect(theme.getAttribute("aria-label")).toBe("Enable light mode"); expect(theme.getAttribute("aria-pressed")).toBe("true");
      expect([...container.querySelectorAll("section[data-launcher-group]")]).toEqual(groups);
      expect([...container.querySelectorAll("a.launcher-tile")]).toEqual(links);
      expect([...container.querySelectorAll(".launcher-3d-image")]).toEqual(images);
      await fixture.change(false); expectMotion(true);
      expect(fixture.listeners.size).toBe(1);
    } finally { foreign.remove(); }
  });

  it("honors an initial device reduced-motion preference without exposing a local override", async () => {
    const fixture = mediaFixture(true); await render();
    expectMotion(false);
    await fixture.change(true); expectMotion(false);
    await fixture.change(false); expectMotion(true);
  });

  it("responds to repeated device preference changes without creating a local pause", async () => {
    const fixture = mediaFixture(); await render();
    await fixture.change(true); expectMotion(false);
    await fixture.change(false); expectMotion(true);
    await fixture.change(true); expectMotion(false);
    await fixture.change(true); expectMotion(false);
    await fixture.change(false); expectMotion(true);
    await fixture.change(false); expectMotion(true);
  });

  it("cleans up the exact modern media listener on unmount and uses a single new listener on remount", async () => {
    const fixture = mediaFixture(); await render();
    expect(fixture.media.addEventListener).toHaveBeenCalledTimes(1); expect(fixture.media.addListener).not.toHaveBeenCalled();
    const listener = fixture.media.addEventListener!.mock.calls[0][1];
    await unmount();
    expect(fixture.media.removeEventListener).toHaveBeenCalledTimes(1);
    expect(fixture.media.removeEventListener).toHaveBeenCalledWith("change", listener);
    expect(fixture.listeners.size).toBe(0); expect(fixture.media.removeListener).not.toHaveBeenCalled();
    await fixture.change(true); container.remove(); await render();
    expectMotion(false);
    expect(fixture.media.addEventListener).toHaveBeenCalledTimes(2); expect(fixture.listeners.size).toBe(1);
  });

  it("supports legacy media listeners, handles preference changes, and removes the exact callback on unmount", async () => {
    const fixture = mediaFixture(false, true); await render();
    expect(fixture.media.addListener).toHaveBeenCalledTimes(1);
    const listener = fixture.media.addListener.mock.calls[0][0];
    await fixture.change(true); expectMotion(false);
    await fixture.change(false); expectMotion(true);
    await unmount(); expect(fixture.media.removeListener).toHaveBeenCalledTimes(1);
    expect(fixture.media.removeListener).toHaveBeenCalledWith(listener); expect(fixture.listeners.size).toBe(0);
    await fixture.change(true);
  });

  it("keeps device reduction through locale changes without a localized pause control", async () => {
    const fixture = mediaFixture(); await render();
    await fixture.change(true); state.language = "ar"; await render();
    expectMotion(false);
    await fixture.change(false); expectMotion(true);
    await fixture.change(true); expectMotion(false);
    expect(container.querySelector("header .launcher-theme-toggle")?.getAttribute("aria-label")).toBe("تفعيل الوضع الليلي");
    expect(container.querySelector(".launcher-container")?.getAttribute("dir")).toBe("rtl");
  });

  it("works without matchMedia and never creates JavaScript animation timers or frame loops", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const timers = vi.spyOn(window, "setInterval");
    const frames = vi.spyOn(window, "requestAnimationFrame");
    await render(); expectMotion(true);
    await render(); expectMotion(true);
    expect(timers).not.toHaveBeenCalled(); expect(frames).not.toHaveBeenCalled();
  });
});
