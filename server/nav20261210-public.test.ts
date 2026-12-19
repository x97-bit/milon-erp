/* @vitest-environment jsdom */
/** Mounted public UI with real Wouter history, React Query and tRPC. Terminal
 * reads are synthetic; every mutation and unexpected HTTP request fails. */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { Router, Route, Switch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import Register from "@/pages/Register";
import Blog from "@/pages/Blog";
import Login from "@/pages/Login";
import About from "@/pages/About";
import Landing from "@/pages/Landing";
import NotFound from "@/pages/NotFound";
import PlatformAccess from "@/pages/PlatformAccess";
import WarrantyVerify from "@/pages/WarrantyVerify";
import Privacy from "@/pages/Privacy";
import Terms from "@/pages/Terms";
import RepairTracking from "@/pages/RepairTracking";
import Play from "@/pages/Play";
import { PublicHeader, scrollToPublicSection } from "@/components/public/PublicShell";
import { PublicLocaleProvider, PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";
import { publishSessionChange } from "@/lib/sessionEvents";
import { confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
const theme = vi.hoisted(() => ({ setTemporaryTheme: () => {}, restoreTheme: () => {}, theme: "light", setTheme: () => {} }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => theme }));
vi.mock("@/components/branding/loginSatinFold", () => ({ startLoginSatinFold: () => () => {} }));
let root: Root, container: HTMLDivElement, queryClient: QueryClient;
let calls: { path: string; input: any; type: string }[];
type Access = { enabled: boolean; owner: boolean; actorId: string; grants: any[] };
let pending: { ok: (data: Access) => void; fail: () => void }[];
let fixtures: Record<string, unknown>;
let http: ReturnType<typeof vi.fn>;
let scroll: ReturnType<typeof vi.fn>;
const owner: Access = { enabled: true, owner: true, actorId: "synthetic-owner", grants: [] };
const supportGrant = { id: "qa-support", storeId: "qa-store", ticketId: "qa-ticket", template: "platform_support", expiresAt: "2026-12-20T00:00:00Z" };
const subscriptionGrant = { ...supportGrant, id: "qa-subscription", ticketId: null, template: "subscriptions_officer" };
async function flush() { await act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); }); }
async function mount(node: React.ReactNode) {
  const client = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
    calls.push({ path: op.path, input: op.input, type: op.type });
    if (op.type !== "query") throw new Error(`Forbidden mutation ${op.path}`);
    if (op.path === "platformDelegation.access") {
      pending.push({ ok(data) { observer.next({ result: { data } }); observer.complete(); }, fail() { observer.error(TRPCClientError.from({ error: { code: -32001, message: "Synthetic access refused", data: { code: "UNAUTHORIZED", httpStatus: 401 } } })); } });
    } else {
      if (!(op.path in fixtures)) throw new Error(`Unexpected synthetic query ${op.path}`);
      observer.next({ result: { data: fixtures[op.path] } }); observer.complete();
    }
    return () => {};
  })] });
  await act(async () => root.render(createElement(trpc.Provider, { client, queryClient }, createElement(QueryClientProvider, { client: queryClient }, createElement(Router, null, node)))));
  await flush();
}
function routes() { return createElement(Switch, null,
  createElement(Route, { path: "/register" }, createElement(Register)),
  createElement(Route, { path: "/terms" }, createElement(Terms)),
  createElement(Route, { path: "/privacy" }, createElement(Privacy)),
  createElement(Route, { path: "/blog/:slug" }, createElement(Blog)),
  createElement(Route, { path: "/blog" }, createElement(Blog)),
  createElement(Route, null, createElement("h1", { id: "prior-route" }, "Prior public destination")));
}
async function click(selector: string, scope: ParentNode = document) { const button = scope.querySelector<HTMLElement>(selector); expect(button, selector).not.toBeNull(); await act(async () => button!.click()); await flush(); }
async function enter(selector: string, value: string) { const input = document.querySelector<HTMLInputElement>(selector)!; expect(input).not.toBeNull(); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function submit() { await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await flush(); }
async function goBack() { await act(async () => window.history.back()); await flush(); }
async function confirm(data: Access = owner) { expect(pending.length).toBeGreaterThan(0); await act(async () => pending.shift()!.ok(data)); await flush(); }
async function recheck() { await act(async () => window.dispatchEvent(new Event("focus"))); await flush(); expect(document.querySelector("[data-platform-workspace]")).toBeNull(); }
async function fillRegister() { await enter("#registration-fullName", "Synthetic Owner"); await enter("#registration-phone", "07701234567"); await submit(); await enter("#registration-storeName", "Synthetic Store"); await enter("#registration-city", "Baghdad"); await submit(); await enter("#registration-email", "fixture@example.invalid"); await enter("#registration-password", "Synthetic123"); await enter("#registration-confirmPassword", "Synthetic123"); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("CSS", { escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`) }); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  scroll = vi.fn(); vi.stubGlobal("scrollTo", scroll);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  http = vi.fn(() => { throw new Error("Unexpected HTTP; no live services allowed"); }); vi.stubGlobal("fetch", http);
  localStorage.clear(); sessionStorage.clear(); history.replaceState(null, "", "/");
  calls = []; pending = []; fixtures = { "platformDelegation.previewGrant": { person: "Synthetic person", storeName: "Synthetic store" }, "platformDelegation.whoHasAccess": [], "platformDelegation.ticket": { ticket: { subject: "Synthetic subject" }, replies: [] }, "platformDelegation.subscription": { subscriptions: [], requests: [] }, "game.checkStatus": { valid: true, tokenType: "game", enabled: true } };
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); queryClient.clear(); expect(calls.every(c => c.type === "query")).toBe(true); localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("public navigation fixes, mounted and hermetic", () => {
  it.each(["ar", "en"])("P01 %s legal reader portals a separate scrolling stage and non-scrolling return control", async lang => {
    history.replaceState(null, "", "/register?ref=fixture-ref");
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, lang);
    await mount(routes()); await fillRegister();
    const password = document.querySelector<HTMLInputElement>("#registration-password")!;
    for (const legal of ["terms", "privacy"]) {
      await click(`#registration-${legal}-link`);
      const dialog = document.getElementById("registration-legal-dialog")!;
      expect(dialog.getAttribute("role")).toBe("dialog");
      expect(dialog.getAttribute("lang")).toBe(lang);
      expect(dialog.getAttribute("dir")).toBe(lang === "ar" ? "rtl" : "ltr");
      expect(dialog.parentElement).toBe(document.body);
      expect(dialog.classList.contains("secondary-site")).toBe(false);
      expect(dialog.classList.contains("milon-v8-page")).toBe(false);
      const stage = dialog.querySelector<HTMLElement>(".registration-legal-scroll")!;
      const back = dialog.querySelector<HTMLButtonElement>(".registration-legal-back")!;
      expect(stage.tabIndex).toBe(0);
      expect(stage.getAttribute("role")).toBe("region");
      expect(stage.querySelectorAll(".legal-section")).toHaveLength(9);
      expect(stage.querySelector("main")?.getAttribute("dir")).toBe("rtl");
      expect(stage.contains(back)).toBe(false);
      expect(back.parentElement).toBe(dialog.querySelector(".registration-legal-footer"));
      expect(back.textContent).toBe(lang === "ar" ? "العودة للتسجيل" : "Back to registration");
      expect(dialog.querySelector('[data-slot="dialog-close"]')).toBeNull();
      await click(".registration-legal-back", dialog);
      expect(document.getElementById("registration-legal-dialog")).toBeNull();
      expect(location.pathname + location.search).toBe("/register?ref=fixture-ref");
      expect(document.activeElement?.id).toBe(`registration-${legal}-link`);
      expect(document.querySelector("#registration-password")).toBe(password);
      expect(password.value).toBe("Synthetic123");
    }
    expect(sessionStorage.length).toBe(0); expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled();
    expect([...Array(localStorage.length)].map((_, i) => localStorage.key(i))).toEqual([PUBLIC_LANGUAGE_KEY]);
  });
  it.each(["terms", "privacy"])("P01 retains all three registration steps and referral while reading %s with same-tab Back", async legal => {
    history.replaceState(null, "", "/register?ref=synthetic-ref"); await mount(routes()); await fillRegister();
    const password = document.querySelector<HTMLInputElement>("#registration-password")!;
    const opener = document.getElementById(`registration-${legal}-link`)!; opener.focus();
    await click(`#registration-${legal}-link`);
    expect(location.pathname).toBe("/register"); expect(new URLSearchParams(location.search).get("ref")).toBe("synthetic-ref");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull(); expect(document.querySelectorAll('[role="dialog"] .legal-section')).toHaveLength(9);
    await click('[role="dialog"] .legal-nav a');
    await goBack();
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.querySelector('[aria-current="step"]')?.textContent).toContain("الحساب");
    expect(document.querySelector("#registration-password")).toBe(password); expect(password.value).toBe("Synthetic123"); expect(document.activeElement).toBe(opener);
    expect(document.querySelector<HTMLInputElement>("#registration-email")?.value).toBe("fixture@example.invalid");
    await click("form .counter-action-secondary"); expect(document.querySelector<HTMLInputElement>("#registration-storeName")?.value).toBe("Synthetic Store");
    await click("form .counter-action-secondary"); expect(document.querySelector<HTMLInputElement>("#registration-fullName")?.value).toBe("Synthetic Owner");
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0); expect(history.state ?? {}).not.toHaveProperty("password"); expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled();
  });
  it("P01 a legal-reader Forward reentry closes with Back and restores privacy focus without adding a duplicate registration", async () => {
    history.replaceState(null, "", "/before-register"); history.pushState(null, "", "/register?ref=fixture-ref"); await mount(routes()); await fillRegister();
    await click("#registration-privacy-link"); await goBack();
    await act(async () => history.forward()); await flush(); expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await click('[role="dialog"] .public-button'); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement?.id).toBe("registration-privacy-link");
    await goBack(); expect(location.pathname).toBe("/before-register");
  });
  it("P01 explicit close removes the legal history entry and restores the opener without a Back loop", async () => {
    history.replaceState(null, "", "/before-register"); history.pushState(null, "", "/register"); await mount(routes()); await fillRegister();
    await click("#registration-terms-link"); await click('[role="dialog"] .public-button');
    expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement?.id).toBe("registration-terms-link");
    await goBack(); expect(location.pathname).toBe("/before-register");
  });
  it("P02 owner draft and preview survive same-identity revalidation while private content is absent pending", async () => {
    await mount(createElement(PlatformAccess)); await confirm();
    const fields = document.querySelectorAll<HTMLInputElement>("[data-platform-workspace] form input");
    await enter(`#${CSS.escape(fields[0].id)}`, "fixture-person");
    fields[0].focus(); await recheck(); expect(document.body.textContent).not.toContain("fixture-person"); await confirm();
    expect(document.querySelector<HTMLInputElement>(`#${CSS.escape(fields[0].id)}`)?.value).toBe("fixture-person"); expect(document.activeElement?.id).toBe(fields[0].id);
    const prompt = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmWorkspaceLeave(location.href, "/blog")).toBe(false); expect(prompt).toHaveBeenCalledOnce();
  });
  it("P02 a reviewed grant dialog survives same-scope revalidation without executing a grant", async () => {
    await mount(createElement(PlatformAccess)); await confirm();
    const fields = [...document.querySelectorAll<HTMLInputElement>("[data-platform-workspace] form input")];
    for (const [index, value] of ["fixture-person", "fixture-store", "2026-12-15T10:00", "fixture-ticket", "Synthetic reason"].entries()) await enter(`#${CSS.escape(fields[index].id)}`, value);
    await submit(); expect(document.querySelector('[role="dialog"]')).not.toBeNull(); expect(document.body.textContent).toContain("Synthetic person");
    await recheck(); expect(document.querySelector('[role="dialog"]')).toBeNull(); await confirm();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull(); expect(document.body.textContent).toContain("Synthetic reason"); expect(calls.filter(c => c.path === "platformDelegation.previewGrant")).toHaveLength(1);
  });
  it.each(["actor", "scope", "refusal", "session"])("P02 discards sensitive owner drafts after %s changes and stays fail-closed", async change => {
    await mount(createElement(PlatformAccess)); await confirm(); const field = document.querySelector<HTMLInputElement>("form input")!;
    await enter(`#${CSS.escape(field.id)}`, "sensitive-synthetic-draft");
    if (change === "session") { await act(async () => publishSessionChange()); await flush(); } else await recheck();
    expect(document.querySelector("form")).toBeNull(); expect(document.body.textContent).not.toContain("sensitive-synthetic-draft");
    if (change === "refusal") { await act(async () => pending.shift()!.fail()); await flush(); expect(document.querySelector("form")).toBeNull(); await click('[role="alert"] button'); await confirm(); }
    else await confirm(change === "actor" ? { ...owner, actorId: "different-actor" } : change === "scope" ? { ...owner, grants: [supportGrant] } : owner);
    expect(document.querySelector<HTMLInputElement>("form input")?.value).toBe(""); expect(document.body.textContent).not.toContain("sensitive-synthetic-draft"); expect(sessionStorage.length).toBe(0); expect([...Array(localStorage.length)].map((_, i) => localStorage.key(i))).toEqual(change === "session" ? ["milon:session-change"] : []);
  });
  it("P02 ignores obsolete verification replies and never displays a disabled workspace", async () => {
    await mount(createElement(PlatformAccess)); const obsolete = pending.shift()!;
    await recheck(); const current = pending.shift()!;
    await act(async () => obsolete.ok(owner)); await flush(); expect(document.querySelector("[data-platform-workspace]")).toBeNull();
    await act(async () => current.ok({ ...owner, enabled: false })); await flush(); expect(document.querySelector("[data-platform-workspace]")).toBeNull(); expect(document.body.textContent).toContain("ميزة التفويض متوقفة");
  });
  it("P02 an unidentifiable actor cannot retain a sensitive draft across revalidation", async () => {
    const missingActor = { ...owner, actorId: undefined } as unknown as Access;
    await mount(createElement(PlatformAccess)); await confirm(missingActor);
    const field = document.querySelector<HTMLInputElement>("form input")!; await enter(`#${CSS.escape(field.id)}`, "synthetic-secret");
    await recheck(); await confirm(missingActor); expect(document.querySelector<HTMLInputElement>("form input")?.value).toBe("");
  });
  it.each(["support", "subscription"])("P02 preserves the same delegate %s draft, then drops it when grant scope changes", async kind => {
    const grant = kind === "support" ? supportGrant : subscriptionGrant; const access = { ...owner, owner: false, actorId: "qa-delegate", grants: [grant] };
    await mount(createElement(PlatformAccess)); await confirm(access); const field = document.querySelector<HTMLInputElement>("[data-platform-workspace] input")!;
    await enter(`#${field.id}`, "synthetic-unsent"); field.focus(); await recheck(); await confirm(access);
    expect(document.querySelector<HTMLInputElement>(`#${field.id}`)?.value).toBe("synthetic-unsent"); expect(document.activeElement?.id).toBe(field.id);
    await recheck(); await confirm({ ...access, grants: [{ ...grant, storeId: "different-store" }] }); expect(document.querySelector<HTMLInputElement>(`#${field.id}`)?.value).toBe("");
  });
  it.each([false, true])("P03 focuses the section heading with one offset scroll, reduced motion %s", async reduced => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: reduced, addEventListener() {}, removeEventListener() {} })));
    container.innerHTML = '<header class="public-header"></header><section id="features"><h2 id="features-title" tabindex="-1">Features</h2></section>';
    const target = document.getElementById("features")!; vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 400 } as DOMRect);
    scrollToPublicSection("features"); expect(document.activeElement?.id).toBe("features-title"); expect(scroll).toHaveBeenCalledOnce(); expect(scroll).toHaveBeenCalledWith({ top: 392, behavior: reduced ? "auto" : "smooth" });
  });
  it("P03 mobile section choice focuses after closing; Escape restores the menu opener", async () => {
    await mount(createElement(PublicLocaleProvider, null, createElement(PublicHeader, { mode: "marketing" }), createElement("section", { id: "features" }, createElement("h2", { id: "features-title", tabIndex: -1 }, "Features"))));
    await click(".public-menu-toggle"); await click("#landing-mobile-menu button"); expect(document.getElementById("landing-mobile-menu")).toBeNull(); expect(document.activeElement?.id).toBe("features-title");
    await click(".public-menu-toggle"); await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))); expect(document.activeElement).toBe(document.querySelector(".public-menu-toggle"));
  });
  it("H05 expanding an open mobile menu closes it and keeps focus on the visible brand link", async () => {
    let desktop = false; let onChange: (() => void) | undefined;
    vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ get matches() { return query === "(min-width: 768px)" && desktop; }, addEventListener(_event: string, listener: () => void) { onChange = listener; }, removeEventListener() {} })));
    await mount(createElement(PublicLocaleProvider, null, createElement(PublicHeader, { mode: "marketing" })));
    await click(".public-menu-toggle"); document.querySelector<HTMLElement>("#landing-mobile-menu button")!.focus();
    desktop = true; await act(async () => onChange!()); expect(document.getElementById("landing-mobile-menu")).toBeNull(); expect(document.activeElement).toBe(document.querySelector(".public-brand"));
  });
  it("P04 QR key survives explicit retry and Enter only for its original number, and transport failure remains unconfirmed", async () => {
    history.replaceState(null, "", "/warranty/verify?wn=FIXTURE-WR-001&k=fixture-key");
    http.mockImplementation(async () => ({ ok: true, json: async () => ({ success: true, verified: false }) })); await mount(createElement(WarrantyVerify));
    await click('button[aria-label="تحقق من الضمان"]');
    await act(async () => document.getElementById("warranty-verify-number")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))); await flush();
    expect(http.mock.calls.map(c => c[0])).toEqual(Array(3).fill("/api/public/warranty/verify/FIXTURE-WR-001?k=fixture-key"));
    await enter("#warranty-verify-number", "OTHER-WR"); await click('button[aria-label="تحقق من الضمان"]'); expect(http.mock.calls.at(-1)?.[0]).toBe("/api/public/warranty/verify/OTHER-WR");
    http.mockRejectedValueOnce(new Error("Synthetic transport failure")); await click('button[aria-label="تحقق من الضمان"]'); expect(document.body.textContent).toContain("تعذر التحقق الآن"); expect(document.body.textContent).not.toContain("الضمان منتهٍ");
  });
  it.each(["/404", "/unknown-public"])("P05 %s has native public home and brand exits, plus empty-history fallback", async path => {
    history.replaceState(null, "", path); vi.spyOn(history, "length", "get").mockReturnValue(1); await mount(createElement(NotFound));
    expect(document.querySelector('.counter-action-primary[href="/"]')).not.toBeNull(); expect(document.querySelector('header a[href="/"]')).not.toBeNull(); expect(document.querySelector('a[href="/dashboard"]')).toBeNull();
    await click('button[aria-describedby="not-found-back-description"]'); expect(location.pathname).toBe("/");
  });
  it("P06 index/article/back restores the source card and position without recursive history; related article keeps the original index", async () => {
    history.replaceState(null, "", "/before-blog"); history.pushState(null, "", "/blog"); await mount(routes());
    vi.stubGlobal("scrollY", 640); const card = document.querySelector<HTMLAnchorElement>(".blog-card a")!; const id = card.id; await click(`#${id}`);
    expect(document.activeElement).toBe(document.querySelector(".blog-article-title"));
    await click(".blog-related-card"); await click(".blog-back"); expect(location.pathname).toBe("/blog"); expect(document.activeElement?.id).toBe(id); expect(scroll).toHaveBeenLastCalledWith({ top: 640, behavior: "auto" });
    await goBack(); expect(location.pathname).toBe("/before-blog");
  });
  it("P06 direct article Back replaces with index rather than navigating to an external predecessor", async () => {
    history.replaceState(null, "", "/direct-predecessor"); history.pushState(null, "", "/blog/best-mobile-shop-management-software-iraq"); await mount(routes()); await click(".blog-back"); expect(location.pathname).toBe("/blog"); await goBack(); expect(location.pathname).toBe("/direct-predecessor");
  });
  it.each(["ar", "en"])("P07 login exposes a focusable native signup link in %s without submitting", async lang => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, lang); await mount(createElement(Login)); const link = document.querySelector<HTMLAnchorElement>('main a[href="/register"]')!; expect(link.textContent).toBe(lang === "ar" ? "إنشاء حساب" : "Create an account"); expect(link.closest("form")).toBeNull(); link.focus(); expect(document.activeElement).toBe(link); expect(calls).toEqual([]);
  });
  it.each(["ar", "en"])("registration announces and validates all three guided steps in %s without submitting credentials", async lang => {
    history.replaceState(null, "", "/register?ref=synthetic-guided-ref");
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, lang); await mount(routes());
    const assertStep = (step: number) => {
      const titles = lang === "ar" ? ["معلوماتك", "معلومات المتجر", "بيانات الدخول"] : ["Your details", "Store details", "Sign-in details"];
      const shorts = lang === "ar" ? ["المالك", "المتجر", "الحساب"] : ["Owner", "Store", "Account"];
      const status = document.querySelector<HTMLElement>('.register-form-top [role="status"]')!;
      expect(status).not.toBeNull(); expect(status.getAttribute("aria-live")).toBe("polite"); expect(status.getAttribute("aria-atomic")).toBe("true");
      expect(status.textContent).toBe(`${lang === "ar" ? `الخطوة ${step} من 3` : `Step ${step} of 3`} — ${titles[step - 1]}`);
      const steps = [...document.querySelectorAll(".register-stepper li")]; expect(steps).toHaveLength(3);
      expect(steps.filter(item => item.getAttribute("aria-current") === "step")).toEqual([steps[step - 1]]);
      expect(steps[step - 1].textContent).toBe(`${step}${shorts[step - 1]}`);
      for (const completed of steps.slice(0, step - 1)) expect(completed.getAttribute("aria-label")).toContain(lang === "ar" ? "مكتملة" : "completed");
    };
    assertStep(1); await submit(); assertStep(1);
    expect(document.querySelector('#registration-fullName[aria-invalid="true"]')).not.toBeNull();
    await enter("#registration-fullName", "Synthetic Owner"); await enter("#registration-phone", "07701234567"); await submit(); assertStep(2);
    await submit(); assertStep(2); expect(document.querySelector('#registration-storeName[aria-invalid="true"]')).not.toBeNull();
    await enter("#registration-storeName", "Synthetic Store"); await enter("#registration-city", "Baghdad"); await submit(); assertStep(3);
    await enter("#registration-email", "fixture@example.invalid"); await enter("#registration-password", "Synthetic123"); await enter("#registration-confirmPassword", "different123");
    await submit(); assertStep(3); expect(document.querySelector('#registration-confirmPassword[aria-invalid="true"]')).not.toBeNull();
    await click("form .counter-action-secondary"); assertStep(2); expect(document.querySelector<HTMLInputElement>("#registration-storeName")?.value).toBe("Synthetic Store");
    await click("form .counter-action-secondary"); assertStep(1); expect(document.querySelector<HTMLInputElement>("#registration-fullName")?.value).toBe("Synthetic Owner");
    expect(location.search).toBe("?ref=synthetic-guided-ref"); expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled(); expect(sessionStorage.length).toBe(0);
    expect([...Array(localStorage.length)].map((_, index) => localStorage.key(index))).toEqual([PUBLIC_LANGUAGE_KEY]);
    expect(JSON.stringify(history.state)).not.toMatch(/Synthetic123|different123|fixture@example/);
  });
  it.each(["ar", "en"])("ADM07 %s exposes only public secondary login destinations and follows the native agent entry without submitting credentials", async lang => {
    history.replaceState(null, "", "/login"); localStorage.setItem(PUBLIC_LANGUAGE_KEY, lang);
    await mount(createElement(Switch, null,
      createElement(Route, { path: "/login" }, createElement(Login)),
      createElement(Route, { path: "/agent/login" }, createElement("h1", { id: "agent-entry" }, "Synthetic public agent login"))));
    await enter("#username", "synthetic-private-identity"); await enter("#password", "synthetic-private-password");
    const username = document.querySelector<HTMLInputElement>("#username")!;
    const password = document.querySelector<HTMLInputElement>("#password")!;
    const links = [...document.querySelectorAll<HTMLAnchorElement>("main a[href]")];
    expect(links.map(link => link.getAttribute("href"))).toEqual(["/register", "/agent/login"]);
    const agent = links[1]; expect(agent.textContent?.trim()).toBe(lang === "ar" ? "تسجيل دخول الوكيل" : "Agent sign in");
    expect(agent.closest("nav")).toBe(links[0].closest("nav"));
    expect(agent.closest("nav")?.getAttribute("aria-label")).toBe(lang === "ar" ? "خيارات تسجيل الدخول" : "Sign-in options");
    for (const link of links) { expect(link.closest("form")).toBeNull(); expect(link.tabIndex).toBe(0); expect(link.className).toContain("min-h-11"); link.focus(); expect(document.activeElement).toBe(link); }
    const language = document.querySelector<HTMLSelectElement>('header .public-language select')!;
    expect(language).not.toBeNull(); expect(language.getAttribute("aria-label")).toBe(lang === "ar" ? "لغة الموقع" : "Site language");
    expect([...language.options].map(option => option.value)).toEqual(["ar", "en", "ckb"]);
    expect(language.value).toBe(lang); expect(language.disabled).toBe(false); language.focus(); expect(document.activeElement).toBe(language);
    const nextLanguage = lang === "ar" ? "en" : "ar";
    await act(async () => { language.value = nextLanguage; language.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
    expect(language.value).toBe(nextLanguage); expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe(nextLanguage);
    expect(document.documentElement.lang).toBe(nextLanguage); expect(document.documentElement.dir).toBe(nextLanguage === "ar" ? "rtl" : "ltr");
    expect(document.querySelector("#username")).toBe(username); expect(username.value).toBe("synthetic-private-identity");
    expect(document.querySelector("#password")).toBe(password); expect(password.value).toBe("synthetic-private-password");
    expect(agent.textContent?.trim()).toBe(lang === "ar" ? "Agent sign in" : "تسجيل دخول الوكيل");
    expect(links[0].textContent).toBe(lang === "ar" ? "Create an account" : "إنشاء حساب");
    expect(agent.closest("nav")?.getAttribute("aria-label")).toBe(lang === "ar" ? "Sign-in options" : "خيارات تسجيل الدخول");
    expect(document.querySelector('a[href^="/super-admin"], a[href="/agent/dashboard"], a[href="/platform-access"]')).toBeNull();
    expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled(); expect(sessionStorage.length).toBe(0);
    expect([...Array(localStorage.length)].map((_, index) => localStorage.key(index))).toEqual([PUBLIC_LANGUAGE_KEY]);
    await click('main a[href="/agent/login"]'); expect(location.pathname).toBe("/agent/login"); expect(document.getElementById("agent-entry")).not.toBeNull();
    expect(location.search).toBe(""); expect(JSON.stringify(history.state)).not.toMatch(/synthetic-private/); expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled();
  });
  it.each(["privacy#rights", "terms#subscription"])("H01 legal deep link %s does not reset scroll and focuses its heading", async path => {
    history.replaceState(null, "", `/${path}`); await mount(routes()); expect(scroll).not.toHaveBeenCalled(); expect(document.activeElement?.tagName).toBe("H2");
  });
  it("H02 a same-path query token/capability change reads the new token and discards the previous phone", async () => {
    history.replaceState(null, "", "/play?token=fixture-first&cap=cap-first"); await mount(createElement(Route, { path: "/play/:token?" }, createElement(Play)));
    const phone = document.querySelector<HTMLInputElement>('input[type="tel"]'); expect(phone).not.toBeNull(); await enter('input[type="tel"]', "07701234567");
    await act(async () => navigate("/play?t=fixture-second&cap=cap-second")); await flush(); expect(document.querySelector<HTMLInputElement>('input[type="tel"]')?.value).toBe(""); expect(calls.filter(c => c.path === "game.checkStatus").map(c => c.input.token)).toEqual(["fixture-first", "fixture-second"]); expect(calls).toHaveLength(2);
  });
  it("H03 tracking another request focuses the empty request field without verifying or deciding", async () => {
    sessionStorage.setItem("milon-maintenance-tracking-token", "synthetic-token-at-least-thirty-two-characters"); fixtures["maintenancePortal.view"] = { deviceModel: "Synthetic device", repairReference: "fixture-request", statusLabel: "قيد الفحص", estimate: null, timeline: [] }; await mount(createElement(RepairTracking));
    const button = [...document.querySelectorAll("button")].find(b => b.textContent?.includes("متابعة طلب آخر"))!; expect(button).toBeTruthy(); await act(async () => button.click()); await flush(); expect(document.activeElement?.id).toBe("repair-tracking-id"); expect(document.querySelector<HTMLInputElement>("#repair-tracking-id")?.value).toBe(""); expect(sessionStorage.getItem("milon-maintenance-tracking-token")).toBeNull(); expect(calls.map(c => c.path)).toEqual(["maintenancePortal.view"]);
  });
  it("H04 diagnostic measures marketing route/history focus without asserting that the observed focus is the desired contract", async () => {
    history.replaceState(null, "", "/");
    await mount(createElement(Switch, null,
      createElement(Route, { path: "/about" }, createElement(About)),
      createElement(Route, { path: "/" }, createElement(Landing))));
    const snapshot = () => ({ path: location.pathname, activeTag: document.activeElement?.tagName, activeId: document.activeElement?.id, headingFocused: document.activeElement === document.querySelector("h1") });
    const observations = [];
    const about = document.querySelector<HTMLAnchorElement>('.public-footer a[href="/about"]')!; expect(about).not.toBeNull(); about.focus();
    await click('.public-footer a[href="/about"]'); expect(location.pathname).toBe("/about"); expect(document.querySelector("h1")).not.toBeNull(); observations.push(snapshot());
    await goBack(); expect(location.pathname).toBe("/"); expect(document.querySelector("#public-hero-title")).not.toBeNull(); observations.push(snapshot());
    await act(async () => history.forward()); await flush(); expect(location.pathname).toBe("/about"); observations.push(snapshot());
    console.info("H04 marketing-focus diagnostic (jsdom, not Chromium acceptance):", JSON.stringify(observations));
    expect(calls).toEqual([]); expect(http).not.toHaveBeenCalled(); expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  });
});
