/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";

const state = vi.hoisted(() => ({
  location: "/dashboard", owner: true, loading: false,
  setLocation: vi.fn(), logout: vi.fn().mockResolvedValue(undefined),
  prefetch: vi.fn(() => () => undefined), fetch: vi.fn(() => { throw new Error("Business/network request forbidden in theme test"); }),
}));
vi.mock("wouter", () => ({
  useLocation: () => [state.location, state.setLocation],
  Link: ({ children, href, onClick, ...props }: any) => h("a", { ...props, href, onClick: (event: any) => { event.preventDefault(); onClick?.(event); state.setLocation(href); } }, children),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, isAdmin: state.owner, isLoading: state.loading }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: false }) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoutesWhenIdle: state.prefetch, prefetchRoute: vi.fn() }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => h("button", { "aria-label": "Synthetic notifications" }) }));
vi.mock("@/components/branding/BrandLogo", () => ({ BrandLogo: ({ alt, tone }: any) => h("img", { alt, "data-brand-tone": tone }) }));

import { AppLayout } from "@/components/AppLayout";
import { ThemeProvider, useTheme } from "@/contexts/ThemeContext";

let root: Root;
let container: HTMLDivElement;
let originalClasses: string;
let originalBodyClasses: string;
let originalLang: string | null;
let originalDir: string | null;
const pages = ["/sales", "/inventory", "/purchases", "/debts", "/maintenance", "/hr", "/settings", "/trash"];
const AUTH_SENTINEL = "synthetic-auth-preserved";
function ThemeProbe() {
  const { theme, toggleTheme } = useTheme();
  return h("section", { "data-test-route": state.location },
    h("output", { "data-test-theme": theme }, theme),
    h("button", { id: "test-theme-toggle", onClick: toggleTheme }, "Toggle selected workspace theme"));
}
async function renderRoute(route: string) {
  state.location = route;
  await act(async () => root.render(h(ThemeProvider, { switchable: true, defaultTheme: "light" }, h(AppLayout, null, h(ThemeProbe)))));
}
function assertTheme(theme: "light" | "dark") {
  expect(container.querySelector("[data-test-theme]")?.getAttribute("data-test-theme")).toBe(theme);
  expect(document.documentElement.classList.contains("dark")).toBe(theme === "dark");
  expect(localStorage.getItem("theme")).toBe(theme);
  expect(localStorage.getItem("authUser")).toBe(AUTH_SENTINEL);
  expect(sessionStorage.getItem("authRole")).toBe("synthetic-employee");
  expect(state.logout).not.toHaveBeenCalled();
  expect(state.fetch).not.toHaveBeenCalled();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("React", React);
  originalClasses = document.documentElement.className;
  originalBodyClasses = document.body.className;
  originalLang = document.documentElement.getAttribute("lang");
  originalDir = document.documentElement.getAttribute("dir");
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("authUser", AUTH_SENTINEL);
  sessionStorage.setItem("authRole", "synthetic-employee");
  state.location = "/dashboard"; state.owner = true; state.loading = false;
  state.logout.mockClear(); state.setLocation.mockReset(); state.prefetch.mockClear(); state.fetch.mockClear();
  vi.stubGlobal("fetch", state.fetch);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  document.documentElement.className = originalClasses;
  document.body.className = originalBodyClasses;
  if (originalLang === null) document.documentElement.removeAttribute("lang"); else document.documentElement.setAttribute("lang", originalLang);
  if (originalDir === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", originalDir);
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("V15 real workspace theme survives navigation without route authority", () => {
  it("only predicts after authorization, cancels old queues and bounds operational/launcher imports to one/two", async () => {
    let ready: (() => void) | undefined;
    vi.stubGlobal("requestIdleCallback", vi.fn((cb: () => void) => { ready = cb; return 1; }));
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    const cancelSales = vi.fn(), cancelLauncher = vi.fn(), cancelInventory = vi.fn();
    state.prefetch.mockReturnValueOnce(cancelSales).mockReturnValueOnce(cancelLauncher).mockReturnValueOnce(cancelInventory);
    await renderRoute("/sales");
    expect(state.prefetch).not.toHaveBeenCalled();
    await act(async () => { ready!(); });
    expect(state.prefetch).toHaveBeenCalledTimes(1);
    expect(state.prefetch).toHaveBeenCalledWith(["/new-sale"]);
    state.loading = true;
    await renderRoute("/dashboard");
    expect(cancelSales).toHaveBeenCalledTimes(1);
    expect(state.prefetch).toHaveBeenCalledTimes(1);
    state.loading = false;
    await renderRoute("/dashboard");
    expect(state.prefetch).toHaveBeenNthCalledWith(2, ["/new-sale", "/inventory"]);
    await renderRoute("/inventory");
    expect(cancelLauncher).toHaveBeenCalledTimes(1);
    expect(state.prefetch).toHaveBeenNthCalledWith(3, ["/new-sale"]);
    await renderRoute("/purchases");
    expect(cancelInventory).toHaveBeenCalledTimes(1);
    expect(state.prefetch).toHaveBeenNthCalledWith(4, ["/suppliers"]);
    await renderRoute("/dashboard");
    expect(state.prefetch).toHaveBeenNthCalledWith(5, ["/suppliers", "/inventory"]);
    expect(state.prefetch).toHaveBeenCalledTimes(5);
    expect(state.fetch).not.toHaveBeenCalled();
  });
  it.each(pages)("retains saved dark on a direct visit to %s", async route => {
    localStorage.setItem("theme", "dark");
    await renderRoute(route);
    assertTheme("dark");
    expect(document.body.classList.contains("milon-workspace-active")).toBe(true);
  });
  it.each(["ar", "en"])("keeps a user-selected dark across every route, back and page reopen (%s)", async language => {
    localStorage.setItem("milon-workspace-locale", language);
    localStorage.setItem("theme", "light");
    await renderRoute("/dashboard"); assertTheme("light");
    await act(async () => container.querySelector<HTMLButtonElement>("#test-theme-toggle")!.click());
    assertTheme("dark");
    for (const route of pages) {
      await renderRoute(route); assertTheme("dark");
      expect(container.querySelector("[data-milon-page=SharedSystem]")?.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    }
    await renderRoute("/dashboard"); assertTheme("dark");
    expect(document.body.classList.contains("milon-workspace-active")).toBe(false);
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderRoute("/inventory"); assertTheme("dark");
    expect(localStorage.getItem("milon-workspace-locale")).toBe(language);
  });
  it.each([true, false])("retains both dark and light for owner=%s without changing authorization state", async owner => {
    state.owner = owner;
    localStorage.setItem("theme", "dark");
    await renderRoute("/dashboard"); assertTheme("dark");
    await renderRoute("/sales"); assertTheme("dark");
    await act(async () => container.querySelector<HTMLButtonElement>("#test-theme-toggle")!.click());
    assertTheme("light");
    await renderRoute("/inventory"); assertTheme("light");
    await renderRoute("/dashboard"); assertTheme("light");
    expect(state.owner).toBe(owner);
  });
  it("keeps the selected dark while permissions load and after they resolve", async () => {
    localStorage.setItem("theme", "dark"); state.loading = true;
    await renderRoute("/sales"); assertTheme("dark");
    state.loading = false; await renderRoute("/sales"); assertTheme("dark");
  });
  it("does not change the saved theme when the workspace unmounts", async () => {
    localStorage.setItem("theme", "dark");
    await renderRoute("/dashboard"); assertTheme("dark");
    await act(async () => root.render(h(ThemeProvider, { switchable: true }, h("div", { id: "other-route" }))));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(localStorage.getItem("authUser")).toBe(AUTH_SENTINEL);
    expect(state.fetch).not.toHaveBeenCalled();
  });
  it("lets the explicit shell control update the shared saved theme without navigation or authorization changes", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    localStorage.setItem("theme", "dark");
    await renderRoute("/sales");
    assertTheme("dark");
    const control = container.querySelector<HTMLButtonElement>('button[aria-label="Enable light mode"]')!;
    expect(control).toBeInstanceOf(HTMLButtonElement);
    expect(control.getAttribute("aria-pressed")).toBe("true");
    const authBefore = { ...sessionStorage };
    await act(async () => control.click());
    assertTheme("light");
    expect(container.querySelector('button[aria-label="Enable dark mode"]')).toBe(control);
    expect(control.getAttribute("aria-pressed")).toBe("false");
    await renderRoute("/inventory");
    assertTheme("light");
    await act(async () => control.click());
    assertTheme("dark");
    await renderRoute("/dashboard");
    assertTheme("dark");
    expect({ ...sessionStorage }).toEqual(authBefore);
    expect(state.owner).toBe(true);
    expect(state.setLocation).not.toHaveBeenCalled();
  });
  it("uses the existing global dark palette for operational surfaces, controls and portals, without a new palette or print changes", () => {
    const css = postcss.parse(readFileSync(resolve(process.cwd(), "client/src/styles/milon-unified-screen.css"), "utf8"));
    const dark = css.nodes.flatMap(node => node.type === "atrule" ? node.nodes || [] : [])
      .find(node => node.type === "rule" && node.selector === "html.dark body.milon-unified-screen.milon-counter-active");
    expect(dark?.type).toBe("rule");
    if (dark?.type !== "rule") throw new Error("Existing global dark rule missing");
    const declarations: Record<string, string> = {};
    dark.walkDecls(decl => { declarations[decl.prop] = decl.value; });
    expect(declarations).toMatchObject({ "--milon-ground": "#1D222A", "--milon-surface": "#272D37", "--milon-header": "#232933", "--milon-ink": "#EEF1F6", "color-scheme": "dark" });
    const text = css.toString();
    [".pearl-inventory", ".pearl-maintenance", ".pearl-hr", ".pearl-branch-admin", ".milon-admin-drawer", '[data-slot="dialog-content"]', '[data-slot="select-content"]'].forEach(selector => expect(text).toContain(selector));
    expect(text).not.toContain("@media print");
    const layout = readFileSync(resolve(process.cwd(), "client/src/components/AppLayout.tsx"), "utf8");
    expect(layout).not.toContain("setTemporaryTheme");
    expect(layout).not.toContain("restoreTheme");
    // The new explicit header toggle must use the existing provider, not a
    // route-mount override or a second theme store/palette.
    expect(layout).toContain('import { useTheme } from "@/contexts/ThemeContext"');
    expect(layout).toContain('const { theme, setTheme } = useTheme()');
    expect(layout).toContain('onClick={() => setTheme(theme === "dark" ? "light" : "dark")}');
    expect(layout).not.toMatch(/localStorage\.(?:setItem|removeItem)\(["']theme/);
  });
});
