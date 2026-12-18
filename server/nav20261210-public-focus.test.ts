/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router, Route, Switch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import Landing from "@/pages/Landing";
import About from "@/pages/About";
import Terms from "@/pages/Terms";
import Register from "@/pages/Register";
import Login from "@/pages/Login";
import { PublicShell } from "@/components/public/PublicShell";
import { PublicLocaleProvider } from "@/components/public/PublicLocale";
const theme = vi.hoisted(() => ({ setTemporaryTheme() {}, restoreTheme() {}, theme: "light", setTheme() {} }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => theme }));
vi.mock("@/components/branding/loginSatinFold", () => ({ startLoginSatinFold: () => () => {} }));
let root: Root, host: HTMLDivElement, client: QueryClient;
let scroll: ReturnType<typeof vi.fn>, transport: ReturnType<typeof vi.fn>;
async function flush() { await act(async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); }); }
async function mount(extra?: React.ReactNode) {
  const rpc = trpc.createClient({ links: [() => ({ op }) => observable(() => { throw new Error(`Forbidden transport: ${op.type} ${op.path}`); })] });
  const routes = h(Switch, null,
    h(Route, { path: "/about" }, h(About)), h(Route, { path: "/terms" }, h(Terms)),
    h(Route, { path: "/register" }, h(Register)), h(Route, { path: "/login" }, h(Login)),
    h(Route, { path: "/landing" }, h(Landing)), h(Route, { path: "/" }, h(Landing)), extra,
    h(Route, null, h("h1", { id: "outside-public" }, "Outside public shell")));
  await act(async () => root.render(h(trpc.Provider, { client: rpc, queryClient: client },
    h(QueryClientProvider, { client }, h(Router, null, routes)))));
  await flush();
}
async function click(selector: string) { const e = document.querySelector<HTMLElement>(selector)!; expect(e).not.toBeNull(); e.focus(); await act(async () => e.click()); await flush(); }
async function change(to: string, replace = false) { await act(async () => navigate(to, { replace })); await flush(); }
async function back() { await act(async () => history.back()); await flush(); }
async function forward() { await act(async () => history.forward()); await flush(); }
async function enter(selector: string, value: string) {
  const e = document.querySelector<HTMLInputElement>(selector)!; expect(e).not.toBeNull();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(e, value); e.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function nextStep() { await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await flush(); }
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  scroll = vi.fn(); vi.stubGlobal("scrollTo", scroll);
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  transport = vi.fn(() => { throw new Error("No network allowed"); }); vi.stubGlobal("fetch", transport);
  localStorage.clear(); sessionStorage.clear(); history.replaceState(null, "", "/");
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); client.clear();
  expect(transport).not.toHaveBeenCalled(); expect(sessionStorage.length).toBe(0); expect(localStorage.length).toBe(0);
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
describe("H04 narrow public pathname destination focus", () => {
  it.each(["/", "/landing", "/about"])("does not focus or scroll on initial %s load", async path => {
    history.replaceState(null, "", path); await mount(); expect(document.activeElement).toBe(document.body);
    expect(document.querySelector("h1")?.hasAttribute("tabindex")).toBe(false); expect(scroll).not.toHaveBeenCalled();
  });
  it("focuses the real About/Landing headings after footer link, native Back and Forward without scrolling", async () => {
    await mount(); await click('.public-footer a[href="/about"]');
    expect(location.pathname).toBe("/about"); expect(document.activeElement).toBe(document.querySelector("main h1"));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    await back(); expect(location.pathname).toBe("/"); expect(document.activeElement?.id).toBe("public-hero-title");
    await forward(); expect(location.pathname).toBe("/about"); expect(document.activeElement).toBe(document.querySelector("main h1"));
    await click(".public-brand"); expect(document.activeElement?.id).toBe("public-hero-title"); expect(scroll).not.toHaveBeenCalled();
    expect(history.state).toBeNull();
  });
  it("covers the existing /landing alias on explicit public navigation", async () => {
    history.replaceState(null, "", "/about"); await mount(); await change("/landing");
    expect(document.activeElement?.id).toBe("public-hero-title"); expect(scroll).not.toHaveBeenCalled();
  });
  it("does not turn replaceState into an unsolicited public destination focus", async () => {
    await mount(); await change("/about", true); expect(document.activeElement).toBe(document.body); expect(scroll).not.toHaveBeenCalled();
  });
  it("preserves exact fragments, even unknown ones, rather than focusing a destination H1", async () => {
    await mount(); await change("/about#unkn%6fwn"); expect(location.hash).toBe("#unkn%6fwn");
    expect(document.activeElement).toBe(document.body); expect(scroll).not.toHaveBeenCalled();
    await change("/terms#subscr%69ption"); expect(location.hash).toBe("#subscr%69ption");
    expect(document.activeElement?.id).toBe("terms-subscription-title"); expect(scroll).not.toHaveBeenCalled();
  });
  it("leaves real same-page legal anchor focus, encoded hash and Back/Forward to the document", async () => {
    history.replaceState(null, "", "/terms"); await mount();
    expect(scroll).toHaveBeenCalledOnce(); expect(scroll).toHaveBeenCalledWith(0, 0); scroll.mockClear();
    const anchor = document.querySelector<HTMLAnchorElement>('.legal-nav a[href="#subscription"]')!;
    anchor.setAttribute("href", "#subscr%69ption"); await click('.legal-nav a[href="#subscr%69ption"]');
    expect(location.hash).toBe("#subscr%69ption"); expect(document.activeElement?.id).toBe("terms-subscription-title");
    await back(); expect(location.pathname).toBe("/terms"); await forward();
    expect(location.hash).toBe("#subscr%69ption"); expect(document.activeElement?.id).toBe("terms-subscription-title"); expect(scroll).not.toHaveBeenCalled();
  });
  it("does not disturb same-path marketing query or section-owned focus and its one scroll", async () => {
    await mount(); await click(".public-hero-actions button"); expect(document.activeElement?.id).toBe("features-title"); expect(scroll).toHaveBeenCalledOnce();
    await change("/?ref=qa#features"); expect(document.activeElement?.id).toBe("features-title");
    await back(); expect(document.activeElement?.id).toBe("features-title"); expect(scroll).toHaveBeenCalledOnce();
  });
  it("never focuses excluded login/register destinations or their same-path query changes", async () => {
    await mount(); await click('.public-header a[href="/login"]'); expect(document.activeElement).toBe(document.body);
    await enter("#username", "synthetic identity"); const username = document.getElementById("username")!; username.focus();
    await change("/login?ref=qa"); expect(document.activeElement).toBe(username); expect((username as HTMLInputElement).value).toBe("synthetic identity");
    await click('main a[href="/register"]'); expect(document.activeElement?.id).toBe("registration-fullName");
    await enter("#registration-fullName", "Synthetic Owner"); const name = document.getElementById("registration-fullName")!; name.focus();
    await change("/register?ref=qa"); expect(document.activeElement).toBe(name); expect((name as HTMLInputElement).value).toBe("Synthetic Owner"); expect(scroll).not.toHaveBeenCalled();
  });
  it("preserves real registration legal query, exact fragment, all drafts and exact opener on Back/Forward", async () => {
    history.replaceState(null, "", "/register?ref=qa"); await mount();
    await enter("#registration-fullName", "Synthetic Owner"); await enter("#registration-phone", "07701234567"); await nextStep();
    await enter("#registration-storeName", "Synthetic Store"); await enter("#registration-city", "Baghdad"); await nextStep();
    await enter("#registration-email", "qa@example.invalid"); await enter("#registration-password", "Synthetic123"); await enter("#registration-confirmPassword", "Synthetic123");
    const password = document.getElementById("registration-password") as HTMLInputElement; const opener = document.getElementById("registration-terms-link")!;
    await click("#registration-terms-link"); expect(location.pathname).toBe("/register"); expect(location.search).toBe("?ref=qa&legal=terms");
    await click('[role="dialog"] .legal-nav a[href="#subscription"]');
    expect(location.hash).toBe("#subscription"); expect(document.activeElement?.id).toBe("terms-subscription-title");
    await back(); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.activeElement).toBe(opener);
    expect(document.getElementById("registration-password")).toBe(password); expect(password.value).toBe("Synthetic123"); expect(location.search).toBe("?ref=qa");
    await forward(); expect(document.querySelector('[role="dialog"]')).not.toBeNull(); await back(); expect(document.activeElement).toBe(opener);
    await click("form .counter-action-secondary"); expect((document.getElementById("registration-storeName") as HTMLInputElement).value).toBe("Synthetic Store");
    await click("form .counter-action-secondary"); expect((document.getElementById("registration-fullName") as HTMLInputElement).value).toBe("Synthetic Owner");
    expect(JSON.stringify(history.state)).not.toMatch(/Synthetic|qa@example/); expect(scroll).not.toHaveBeenCalled();
  });
  it("keeps the explicit navigation intent across a delayed real About lazy mount", async () => {
    let resolve!: (value: { default: typeof About }) => void;
    const DelayedAbout = React.lazy(() => new Promise<{ default: typeof About }>(done => { resolve = done; }));
    await act(async () => root.render(h(Router, null, h(Switch, null,
      h(Route, { path: "/" }, h(Landing)), h(Route, { path: "/about" }, h(React.Suspense, { fallback: h("div", { role: "status" }, "Loading") }, h(DelayedAbout)))))));
    await flush(); await click('.public-footer a[href="/about"]'); expect(location.pathname).toBe("/about"); expect(document.querySelector("main h1")).toBeNull();
    await act(async () => resolve({ default: About })); await flush();
    expect(document.activeElement).toBe(document.querySelector("main h1")); expect(scroll).not.toHaveBeenCalled();
  });
  it("does not consume navigation while the outgoing shell is still connected before the destination commit", async () => {
    await act(async () => root.render(h(Router, null, h(Landing)))); await flush();
    const outgoing = document.querySelector<HTMLElement>('.public-footer a[href="/about"]')!;
    outgoing.focus(); await change("/about");
    expect(outgoing.isConnected).toBe(true); expect(document.activeElement).toBe(outgoing);
    expect(document.querySelector("main h1")?.hasAttribute("tabindex")).toBe(false);
    await act(async () => root.render(h(Router, null, h(About)))); await flush();
    const aboutHeading = document.querySelector("main h1")!;
    expect(aboutHeading.isConnected).toBe(true); expect(document.activeElement).toBe(aboutHeading);
    await back(); expect(location.pathname).toBe("/");
    expect(aboutHeading.isConnected).toBe(true); expect(document.activeElement).toBe(aboutHeading);
    await act(async () => root.render(h(Router, null, h(Landing)))); await flush();
    expect(document.activeElement?.id).toBe("public-hero-title");
    await forward(); expect(location.pathname).toBe("/about");
    await act(async () => root.render(h(Router, null, h(About)))); await flush();
    expect(document.activeElement).toBe(document.querySelector("main h1")); expect(scroll).not.toHaveBeenCalled();
  });
  it("does not focus on StrictMode initial mount but still handles explicit navigation", async () => {
    await act(async () => root.render(h(React.StrictMode, null, h(Router, null, h(Switch, null,
      h(Route, { path: "/" }, h(Landing)), h(Route, { path: "/about" }, h(About)))))));
    await flush(); expect(document.activeElement).toBe(document.body); await click('.public-footer a[href="/about"]');
    expect(document.activeElement).toBe(document.querySelector("main h1")); expect(scroll).not.toHaveBeenCalled();
  });
  it("respects destination-owned input focus rather than stealing it in the deferred frame", async () => {
    function FocusOwner() { const ref = React.useRef<HTMLInputElement>(null); React.useEffect(() => { ref.current?.focus(); }, []); return h(PublicLocaleProvider, null, h(PublicShell, { page: "about" }, h("main", null, h("h1", null, "Owned heading"), h("input", { ref, id: "owned-focus" })))); }
    await act(async () => root.render(h(Router, null, h(Switch, null, h(Route, { path: "/" }, h(Landing)), h(Route, { path: "/about" }, h(FocusOwner)))))); await flush();
    await click('.public-footer a[href="/about"]'); expect(document.activeElement?.id).toBe("owned-focus"); expect(scroll).not.toHaveBeenCalled();
  });
  it("cancels obsolete route frames and does not focus a later private or excluded route", async () => {
    await mount(); await act(async () => { navigate("/about"); navigate("/login"); }); await flush();
    expect(location.pathname).toBe("/login"); expect(document.activeElement).toBe(document.body); expect(scroll).not.toHaveBeenCalled();
    await change("/outside"); expect(document.activeElement).toBe(document.body); expect(document.getElementById("outside-public")).not.toBeNull();
  });
});
