/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import ts from "typescript";
import { DirectionProvider, useDirection } from "@radix-ui/react-direction";
import { ThemeProvider, useTheme } from "@/contexts/ThemeContext";
import { PublicLocaleProvider, PUBLIC_LANGUAGE_KEY, usePublicLocale } from "@/components/public/PublicLocale";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, readWorkspaceLocale, readPresentationLocale } from "@/contexts/WorkspaceLocale";
import { Spinner } from "@/components/ui/spinner";
import { AppLayout } from "@/components/AppLayout";
import { clearWorkspaceLeaveGuards, registerWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { Dialog, DialogContent, DialogTitle, DialogDescription, useDialogComposition } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { Table } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Toaster } from "@/components/ui/sonner";
import { SuperAdminLayout, adminNavItems } from "@/components/SuperAdminLayout";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, useLocation } from "wouter";
import { memoryLocation } from "wouter/memory-location";

const adminSession = vi.hoisted(() => ({
  query: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
}));
const adminClient = { users: { me: { query: adminSession.query } } };
const shellPermissions = vi.hoisted(() => ({ canView: () => true, isAdmin: true, isLoading: false, isError: false }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => shellPermissions }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: vi.fn(), prefetchRoutesWhenIdle: vi.fn(() => () => undefined) }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("sonner", () => ({ Toaster: ({ theme, position }: { theme: string; position?: string }) => h("output", { "data-toaster-theme": theme, "data-position": position }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: adminSession.logout, isPending: false }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: adminClient }),
  support: { adminUnreadCount: { useQuery: () => ({ data: { count: 2 } }) } },
} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient;
let originalLang: string | null;
let originalDir: string | null;
const source = (name: string) => readFileSync(path.resolve(import.meta.dirname, "../client/src", name), "utf8");
const click = async (element: Element | null) => { expect(element).not.toBeNull(); await act(async () => element!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); };

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request in shared-system tests"); }));
  adminSession.query.mockReset(); adminSession.logout.mockClear();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clearWorkspaceLeaveGuards();
  sessionStorage.clear();
  localStorage.clear();
  originalLang = document.documentElement.getAttribute("lang");
  originalDir = document.documentElement.getAttribute("dir");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  queryClient.clear(); sessionStorage.clear();
  clearWorkspaceLeaveGuards();
  document.documentElement.classList.remove("dark", "theme-transition", "milon-workspace-scale");
  if (originalLang === null) document.documentElement.removeAttribute("lang"); else document.documentElement.setAttribute("lang", originalLang);
  if (originalDir === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", originalDir);
  localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

function ThemeControls() {
  const { setTemporaryTheme, restoreTheme } = useTheme();
  return h(React.Fragment, null, h("button", { id: "temporary", onClick: () => setTemporaryTheme("light") }, "temporary"), h("button", { id: "restore", onClick: restoreTheme }, "restore"), h(Toaster, { position: "top-center" }));
}
function LocaleDraft() {
  const { language, setLanguage } = usePublicLocale();
  const [draft, setDraft] = useState("مسودة / draft 123");
  const [open, setOpen] = useState(true);
  return h(React.Fragment, null,
    h("button", { id: "locale", onClick: () => setLanguage(language === "ar" ? "en" : "ar") }, "locale"),
    h(Dialog, { open, onOpenChange: setOpen }, h(DialogContent, null,
      h(DialogTitle, null, "Draft"), h(DialogDescription, null, "Keep draft"),
      h(Input, { "aria-label": "Draft value", value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.target.value) }),
      h(CompositionControls), h(Table, { "aria-label": "Records" }), h(DirectionProbe))));
}
function CompositionControls() {
  const composition = useDialogComposition();
  return h("button", { id: "compose", onClick: () => composition.setComposing(true) }, "compose");
}
function DirectionProbe() { return h("output", { "data-radix-direction": useDirection() }); }
function AdminBoundaryFixture() {
  const [location] = useLocation();
  // Like App, leaving the admin branch unmounts the guard; it must not reverify a login/store page.
  return location.startsWith("/super-admin")
    ? h(SuperAdminRoute, null, h("p", { "data-protected-admin": true }, "protected"))
    : h("output", { "data-destination": location }, location);
}

describe("SharedSystem v8 focused presentation contracts", () => {
  it("uses the actual temporary theme for Toaster and restores the existing preference without persisting the temporary override", async () => {
    localStorage.setItem("theme", "dark");
    await act(async () => root.render(h(ThemeProvider, { switchable: true }, h(ThemeControls))));
    expect(container.querySelector("output")?.getAttribute("data-toaster-theme")).toBe("dark");
    await click(container.querySelector("#temporary"));
    expect(container.querySelector("output")?.getAttribute("data-toaster-theme")).toBe("light");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    await click(container.querySelector("#restore"));
    expect(container.querySelector("output")?.getAttribute("data-toaster-theme")).toBe("dark");
    expect(container.querySelector("output")?.getAttribute("data-position")).toBe("top-center");
    expect(localStorage.length).toBe(1);
  });

  it("aligns public DOM and portalled Radix direction without remounting or clearing the draft, and rejects Escape during composition", async () => {
    document.documentElement.lang = "ar"; document.documentElement.dir = "rtl";
    await act(async () => root.render(h(PublicLocaleProvider, null, h(LocaleDraft))));
    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Draft value"]')!;
    expect(document.body.querySelector('[data-slot="dialog-content"]')?.getAttribute("dir")).toBe("rtl");
    expect(document.body.querySelector('[data-slot="dialog-close"]')?.textContent).toBe("إغلاق");
    await click(container.querySelector("#locale"));
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
    expect(document.body.querySelector('[data-radix-direction]')?.getAttribute("data-radix-direction")).toBe("ltr");
    expect(document.body.querySelector('[data-slot="dialog-close"]')?.textContent).toBe("Close");
    expect(document.body.querySelector('[data-slot="table-container"]')?.getAttribute("aria-label")).toBe("Scrollable table: Records");
    expect(document.body.querySelector('input[aria-label="Draft value"]')).toBe(input);
    expect(input.value).toBe("مسودة / draft 123");
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en"); expect(localStorage.length).toBe(1);
    await click(document.body.querySelector("#compose"));
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => document.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(document.body.querySelector('[data-slot="dialog-content"]')).not.toBeNull();
    expect(input.value).toBe("مسودة / draft 123");
  });

  it("keeps a pending/rejected confirmation under its caller's control with exactly the original payload", async () => {
    let reject!: (reason: Error) => void;
    const request = vi.fn((_payload: { reference: number; draft: string }) => new Promise<void>((_resolve, rejectRequest) => { reject = rejectRequest; }));
    const payload = { reference: 7, draft: "unchanged" };
    function Confirmation() {
      const [open, setOpen] = useState(true); const [pending, setPending] = useState(false); const [error, setError] = useState("");
      return h(DirectionProvider, { dir: "rtl" }, h(AlertDialog, { open, onOpenChange: setOpen }, h(AlertDialogContent, null,
        h(AlertDialogTitle, null, "Confirm"), h(AlertDialogDescription, null, "Preserve caller semantics"),
        h(AlertDialogCancel, { disabled: pending }, "Cancel"),
        h(AlertDialogAction, { disabled: pending, onClick: async (event: React.MouseEvent) => { event.preventDefault(); setPending(true); try { await request(payload); setOpen(false); } catch { setError("Rejected"); } finally { setPending(false); } } }, pending ? "Waiting" : "Save"),
        error ? h("p", { role: "alert" }, error) : null)));
    }
    await act(async () => root.render(h(Confirmation)));
    const buttons = document.body.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] [data-slot="button"]');
    expect(buttons).toHaveLength(2); expect(buttons[1].dataset.size).toBe("default");
    await click(buttons[1]);
    expect(request).toHaveBeenCalledTimes(1); expect(request).toHaveBeenCalledWith(payload);
    expect(document.body.querySelector('[role="alertdialog"]')).not.toBeNull(); expect(buttons[0].disabled).toBe(true);
    await act(async () => reject(new Error("rejected")));
    expect(document.body.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe("Rejected");
    expect(payload).toEqual({ reference: 7, draft: "unchanged" }); expect(request).toHaveBeenCalledTimes(1);
  });

  it("localizes admin shell and body Portal using the existing workspace preference and unchanged navigation", async () => {
    // On phones these controls live in the same language-aware portal, rather than the desktop masthead.
    vi.stubGlobal("matchMedia", (query: string) => ({ media: query, matches: query === "(max-width: 900px)", addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
    await act(async () => root.render(h(ThemeProvider, { switchable: true }, h(SuperAdminLayout, null, h("p", null, "page")))));
    expect(container.querySelector('[data-milon-page="SharedSystem"]')?.getAttribute("dir")).toBe("ltr");
    const primary = container.querySelector('header nav[aria-label="Main administration navigation"]');
    expect(Array.from(primary!.querySelectorAll("a"), a => a.getAttribute("href"))).toEqual(["/super-admin", "/super-admin#admin-apps", "/super-admin#admin-metrics"]);
    expect(container.querySelector("aside")).toBeNull();
    const opener = container.querySelector('button[aria-label="Open utilities and access"]');
    await click(opener);
    const menu = document.body.querySelector('[role="dialog"].xm-admin-utilities')!;
    expect(menu.getAttribute("dir")).toBe("ltr");
    expect(menu.getAttribute("lang")).toBe("en");
    expect(menu.querySelector('nav[aria-label="Administration sections"] a')?.getAttribute("href")).toBe("/super-admin");
    expect(Array.from(menu.querySelectorAll("a"), a => a.getAttribute("href")).sort()).toEqual(adminNavItems.map(item => item.path).sort());
    const language = menu.querySelector<HTMLSelectElement>('select[aria-label="Workspace language"]')!;
    expect(language).toBeInstanceOf(HTMLSelectElement);
    expect(container.querySelector('header [data-language-choice]')).toBeNull();
    expect([...language.options].map(option => [option.value, option.textContent])).toEqual([["ar", "العربية"], ["en", "English"], ["ckb", "کوردی (سۆرانی)"]]);
    const hrefs = Array.from(menu.querySelectorAll("a"), a => a.getAttribute("href"));
    const sessionBefore = { ...sessionStorage };
    await act(async () => {
      language.value = "ar";
      language.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"].xm-admin-utilities')).toBe(menu);
    expect(menu.querySelector('select[aria-label="لغة مساحة العمل"]')).toBe(language);
    expect(language.value).toBe("ar");
    expect(language.disabled).toBe(false);
    expect(menu.getAttribute("dir")).toBe("rtl");
    expect(menu.getAttribute("lang")).toBe("ar");
    expect(container.querySelector('[data-milon-page="SharedSystem"]')?.getAttribute("dir")).toBe("rtl");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(Array.from(menu.querySelectorAll("a"), a => a.getAttribute("href"))).toEqual(hrefs);
    expect(container.querySelector("main")?.textContent).toContain("page");
    expect({ ...sessionStorage }).toEqual(sessionBefore);
    expect(adminSession.logout).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("ar");
    expect(Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).sort()).toEqual(["milon-permission-language", WORKSPACE_LOCALE_KEY, "theme"].sort());
  });

  it.each(["store_admin", "user"])("keeps a verified %s outside the admin shell until an explicit safe dashboard action", async role => {
    let resolve!: (account: { openId: string; role: string; storeId: string }) => void;
    adminSession.query.mockReturnValueOnce(new Promise(yes => { resolve = yes; }));
    const location = memoryLocation({ path: "/super-admin/monitoring", record: true });
    sessionStorage.setItem("isAuthenticated", "true");
    sessionStorage.setItem("authRole", "admin"); // A stale hint must never mount the protected child.
    sessionStorage.setItem("authOpenId", "old-admin");
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
      h(Router, { hook: location.hook }, h(AdminBoundaryFixture)))));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector("[data-protected-admin]")).toBeNull();
    expect(location.history).toEqual(["/super-admin/monitoring"]);
    expect(adminSession.query).toHaveBeenCalledWith(undefined, { signal: expect.any(AbortSignal) });
    await act(async () => resolve({ openId: "verified-store-user", role, storeId: "fixture-store" }));
    expect(container.querySelector("[data-protected-admin]")).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("غير مصرح بالوصول");
    expect(sessionStorage.getItem("authRole")).toBe(role);
    expect(sessionStorage.getItem("authOpenId")).toBe("verified-store-user");
    expect(location.history).toEqual(["/super-admin/monitoring"]);
    const dashboard = container.querySelector('a[href="/dashboard"]');
    expect(dashboard?.textContent).toBe("العودة للرئيسية");
    await click(dashboard);
    expect(location.history.at(-1)).toBe("/dashboard");
    expect(adminSession.logout).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["restricted", { openId: "fixture-owner", role: "store_admin", storeId: "fixture-store" }, null],
    ["unauthenticated", null, { data: { code: "UNAUTHORIZED" } }],
    ["unavailable", null, new Error("synthetic verification outage")],
  ] as const)("offers explicit non-destructive account switching from %s without an automatic redirect", async (state, account, error) => {
    if (error) adminSession.query.mockRejectedValue(error); else adminSession.query.mockResolvedValue(account);
    const location = memoryLocation({ path: "/super-admin", record: true });
    localStorage.setItem("rememberMe", "true");
    localStorage.setItem("authOpenId", "other-tab-remembered-account");
    sessionStorage.setItem("unrelated-draft", "keep");
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
      h(Router, { hook: location.hook }, h(AdminBoundaryFixture)))));
    expect(container.querySelector("[data-protected-admin]")).toBeNull();
    expect(location.history).toEqual(["/super-admin"]);
    expect(container.querySelector('a[href="/dashboard"]') !== null).toBe(state === "restricted");
    expect(container.querySelector("#admin-session-title")?.textContent).toBe(state === "restricted"
      ? "غير مصرح بالوصول" : state === "unauthenticated" ? "يرجى تسجيل الدخول مجدداً" : "تعذر التحقق من الجلسة");
    queryClient.setQueryData(["old-private-admin-data"], { secret: "synthetic" });
    const remembered = { ...localStorage };
    const cookie = document.cookie;
    const switchAccount = container.querySelector('a[href="/login?switchAccount=1"]');
    expect(switchAccount?.textContent).toBe(state === "unauthenticated" ? "تسجيل الدخول" : "تسجيل الدخول بحساب آخر");
    await click(switchAccount);
    expect(location.history.at(-1)).toBe("/login?switchAccount=1");
    expect(container.querySelector("[data-protected-admin]")).toBeNull();
    expect(sessionStorage.getItem("authOpenId")).toBeNull();
    expect(sessionStorage.getItem("authRole")).toBeNull();
    expect(sessionStorage.getItem("unrelated-draft")).toBe("keep");
    expect(queryClient.getQueryData(["old-private-admin-data"])).toBeUndefined();
    expect({ ...localStorage }).toEqual(remembered);
    expect(document.cookie).toBe(cookie);
    expect(adminSession.logout).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders the actual PageLoader immediately in the route's locale without changing public/workspace preferences", async () => {
    // Execute the exported source function without importing App's entire page
    // graph. Route lists and function body are taken verbatim from its AST.
    const file = ts.createSourceFile("App.tsx", source("App.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const loader = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "PageLoader");
    expect(loader).toBeDefined();
    const routeList = (name: string) => {
      let initializer: ts.Expression | undefined;
      file.statements.forEach(node => {
        if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(declaration => {
          if (declaration.name.getText(file) === name) initializer = declaration.initializer;
        });
      });
      expect(initializer).toBeDefined();
      return new Function(`return (${initializer!.getText(file)});`)();
    };
    const compiled = ts.transpileModule(loader!.getText(file).replace(/^export\s+/, "") + "\nreturn PageLoader;", { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText;
    const Loader = new Function("React", "Spinner", "useLocation", "readWorkspaceLocale", "readPresentationLocale", "PUBLIC_LANGUAGE_KEY", "STORE_ROUTES", "PUBLIC_UNDER_STORE_PREFIX", compiled)(React, Spinner, useLocation, readWorkspaceLocale, readPresentationLocale, PUBLIC_LANGUAGE_KEY, routeList("STORE_ROUTES"), routeList("PUBLIC_UNDER_STORE_PREFIX"));
    for (const [route, internal] of [["/sales", true], ["/super-admin/monitoring", true], ["/agent/dashboard", true], ["/landing", false], ["/attendance/enroll/synthetic", false]] as const) {
      for (const locale of ["ar", "en", "ckb"] as const) {
        localStorage.clear();
        localStorage.setItem(internal ? WORKSPACE_LOCALE_KEY : PUBLIC_LANGUAGE_KEY, locale === "ckb" ? "ar" : locale);
        if (locale === "ckb") localStorage.setItem("milon-shared-locale", "ckb");
        const preferences = { ...localStorage };
        const location = memoryLocation({ path: route });
        const timeouts = vi.spyOn(window, "setTimeout");
        await act(async () => root.render(h(Router, { hook: location.hook, key: `${route}-${locale}` }, h(Loader))));
        const status = container.querySelector('[role="status"]')!;
        expect(status).not.toBeNull();
        expect(status.getAttribute("aria-busy")).toBe("true");
        expect(status.getAttribute("aria-live")).toBe("polite");
        expect(status.getAttribute("aria-label")).toBe(locale === "ckb" ? "Milon بار دەکرێت" : locale === "en" ? "Loading Milon" : "جاري تحميل Milon");
        expect(status.getAttribute("lang")).toBe(locale);
        expect(status.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
        expect(status.querySelector('.xm-transit-spinner')?.getAttribute("aria-hidden")).toBe("true");
        expect(timeouts).not.toHaveBeenCalled();
        timeouts.mockRestore();
        expect({ ...localStorage }).toEqual(preferences);
      }
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(adminSession.logout).not.toHaveBeenCalled();
  });

  it("uses only a witnessed native predecessor for Back, protects drafts, and replaces a direct visit with dashboard", async () => {
    const originalURL = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const originalState = window.history.state;
    vi.stubGlobal("matchMedia", (query: string) => ({ media: query, matches: query === "(prefers-reduced-motion: reduce)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const back = vi.spyOn(window.history, "back");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const renderShell = async () => { await act(async () => root.render(h(ThemeProvider, { switchable: true }, h(AppLayout, null, h("input", { "aria-label": "Retained business draft", defaultValue: "00123.45" }))))); };
    try {
      localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
      // Old session strings and a prior browser entry are not route authority.
      sessionStorage.setItem("milon-store-history", JSON.stringify(["/migrate", "/super-admin"]));
      window.history.replaceState({ unrelated: "keep" }, "", "/sales?search=synthetic#invoice");
      await renderShell();
      const draft = container.querySelector<HTMLInputElement>('input[aria-label="Retained business draft"]')!;
      expect(window.history.state.unrelated).toBe("keep");
      const removeGuard = registerWorkspaceLeaveGuard("Keep synthetic draft?");
      await click(container.querySelector('button[aria-label="Back to previous page"]'));
      expect(confirm).toHaveBeenCalledWith("Keep synthetic draft?");
      expect(window.location.pathname).toBe("/sales");
      expect(window.location.search).toBe("?search=synthetic");
      expect(back).not.toHaveBeenCalled();
      expect(container.querySelector('input[aria-label="Retained business draft"]')).toBe(draft);
      expect(draft.value).toBe("00123.45");
      removeGuard();
      // Remount resets the motion controller's repeat-click debounce.
      await act(async () => root.render(null));
      await renderShell();
      const length = window.history.length;
      await click(container.querySelector('button[aria-label="Back to previous page"]'));
      expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/dashboard");
      expect(window.history.length).toBe(length);
      expect(back).not.toHaveBeenCalled();
      expect(window.history.state.xmWorkspaceHistory).toMatchObject({ scope: expect.any(String), index: 0 });
      expect(container.querySelector(".xm-page-return")).toBeNull();

      // Track an actual accepted push, preserving its full query/hash URL.
      await act(async () => window.history.pushState({ unrelated: "inventory" }, "", "/inventory?search=phone#item"));
      await act(async () => window.history.pushState({ unrelated: "sales" }, "", "/sales?search=invoice#review"));
      const nativeBack = container.querySelector('button[aria-label="Back to previous page"]');
      expect(nativeBack).not.toBeNull();
      await act(async () => {
        const popped = new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error("Native Back did not reach witnessed predecessor")), 1000);
          window.addEventListener("popstate", () => { window.clearTimeout(timer); resolve(); }, { once: true });
        });
        nativeBack!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        // Two immediate activations, not a second action after an arbitrarily
        // expensive React commit (which may exceed the real 250ms debounce).
        nativeBack!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        expect(back).toHaveBeenCalledTimes(1);
        await popped;
      });
      expect(back).toHaveBeenCalledTimes(1);
      expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/inventory?search=phone#item");
      expect(window.history.state.unrelated).toBe("inventory");
      await act(async () => window.history.pushState({}, "", "/new-sale"));
      expect(container.querySelector(".xm-page-return")).toBeNull();
      expect(container.querySelector('header')?.hasAttribute("inert")).toBe(true);
      expect(adminSession.logout).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.render(null));
      window.history.replaceState(originalState, "", originalURL);
    }
  });

  it("defines every CSS API/token only for screen and preserves protected App routing, loader and Back contracts", () => {
    const css = postcss.parse(source("styles/milon-unified-screen.css"));
    expect(css.nodes.filter(node => node.type !== "comment").every(node => node.type === "atrule" && node.name === "media" && node.params === "screen")).toBe(true);
    const api = ["page", "title", "panel", "toolbar", "section-title", "muted", "number", "scroll", "state", "dialog-body", "dialog-footer", "status--success", "status--danger", "status--warning", "status--neutral"];
    const all = css.toString(); api.forEach(name => expect(all).toContain(`.milon-v8-${name}`));
    const tokens = ["ground", "surface", "header", "ink", "muted", "line", "action", "action-ink", "focus", "hover", "selected", "success", "danger", "warning"];
    tokens.forEach(name => expect(all).toContain(`--milon-${name}:`));
    ["counter", "pearl", "public", "branch", "p05", "p08", "p09", "maintenance", "v7"].forEach(prefix => expect(all).toContain(`--${prefix}-`));
    expect(all).toContain('[aria-invalid="true"]'); expect(all).toContain('[data-metric-tone="alert"]');
    expect(all).not.toMatch(/--color-(?:red|green|blue)-/); expect(all).not.toContain("@media print");
    const app = source("App.tsx");
    expect(app.match(/import "@\/styles\/milon-unified-screen.css"/g)).toHaveLength(1);
    expect(app).toContain('export function PageLoader()');
    expect(app).toContain('role="status" aria-live="polite" aria-busy="true"');
    expect(app).toMatch(/<SuperAdminRoute>\s*<Suspense fallback={<PageLoader \/>}>\s*<SuperAdminLayout>\s*<SuperAdminRoutes\s*\/>\s*<\/SuperAdminLayout>\s*<\/Suspense>\s*<\/SuperAdminRoute>/);
    expect(app).toMatch(/<Route path="\/dashboard">\s*<ProtectedRoute>/);
    expect(app).toMatch(/<ProtectedRoute requiredPermission="sales">\s*<Suspense fallback={<RouteLoader \/>}><Sales \/>/);
    expect(app).toMatch(/<ProtectedRoute storeAdminOnly>\s*<Suspense fallback={<RouteLoader \/>}><MigrateData \/>/);
    const layout = source("components/AppLayout.tsx");
    expect(layout).not.toContain('setTemporaryTheme');
    expect(layout).not.toContain('restoreTheme');
    expect(layout).toContain('const showPageReturn = !isLauncher && location !== "/new-sale"');
    expect(layout).toContain('if (!showPageReturn) return;');
    expect(layout).toContain('const previous = historyRef.current?.previousHref() ?? null');
    expect(layout).toContain('const destination = previous ?? "/dashboard"');
    expect(layout).toMatch(/backMotion\.leave\(\(\) => \{\s*if \(!confirmWorkspaceLeave\(workspaceHref\(\), destination\)\) return;\s*if \(previous\) \{ approveNextWorkspacePop\(workspaceHref\(\), destination\); window\.history\.back\(\); \}\s*else setLocation\(destination, \{ replace: true \}\);\s*\}, destination\)/);
    expect(layout).toContain('return () => { tracker.dispose(); historyRef.current = null; }');
    expect(layout).toContain('{showPageReturn && <PageReturnContext.Provider value={handleBack}><PageReturnButton /></PageReturnContext.Provider>}');
    expect(layout).not.toContain('history.lastIndexOf');
    expect(source("components/ui/sonner.tsx")).not.toContain("next-themes");
    expect(all).not.toMatch(/DEMO|overflow:\s*hidden/);
  });
});
