/* @vitest-environment jsdom */
// Offline, real Wouter/React integration. WAAPI calls are recorded, not painted;
// these checks make no screenshot, compositing or browser-layout claim.
import React, { act, createElement as h, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Link, useLocation } from "wouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageTransition } from "@/components/PageTransition";

type Fade = {
  target: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
};
let root: Root;
let container: HTMLDivElement;
let fades: Fade[];
let listeners: Set<() => void>;
let media: MediaQueryList;
let mounts: number;
let unmounts: number;
let password: boolean;
let pending: "verification" | "chunk" | "data" | null;
const animateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

function Content() {
  const [path] = useLocation();
  const [draft, setDraft] = useState("untouched");
  useEffect(() => { mounts++; return () => { unmounts++; }; }, []);
  if (pending === "verification") return h("div", { "aria-busy": "true" }, "Verifying");
  return h("div", { className: "xm-admin-content" },
    h("header", { className: "xm-admin-mast" }, "Stable chrome"),
    pending === "chunk" ? h("div", { "data-launcher-route-pending": "", "aria-busy": "true" }, "Opening page") :
    h("section", { "data-path": path, "data-counter-page": path.startsWith("/agent/") ? "agent-dashboard" : "super-admin-test" },
    h("header", null, "Page heading"),
    h("main", { "data-path": path, "data-launcher-page-pending": pending === "data" ? "" : undefined },
    h("input", { "aria-label": "Draft", type: password ? "password" : "text", value: draft, onChange: event => setDraft(event.currentTarget.value) }),
    h("button", { onClick: () => setDraft("edited") }, "Work"),
    h(Link, { href: "/super-admin/management" }, "Management"),
    h(Link, { href: "/agent/dashboard" }, "Agent"))));
}
function render(disabled = false, strict = false) {
  const page = h(PageTransition, { disabled }, h(Content));
  act(() => root.render(strict ? h(StrictMode, null, page) : page));
}
function navigate(path: string) { act(() => history.pushState(null, "", path)); }
function setReduced(matches: boolean) {
  Object.defineProperty(media, "matches", { configurable: true, value: matches });
  act(() => { for (const listener of [...listeners]) listener(); });
}
function expectStatic() {
  const wrapper = container.firstElementChild as HTMLElement;
  expect(wrapper.style.opacity).toBe("");
  expect(wrapper.style.transform).toBe("");
  expect(wrapper.style.transition).toBe("");
  expect(wrapper.style.willChange).toBe("");
  expect(wrapper.hasAttribute("aria-hidden")).toBe(false);
  expect(wrapper.hasAttribute("inert")).toBe(false);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden"); }));
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  fades = []; listeners = new Set(); mounts = unmounts = 0; password = false; pending = null;
  media = {
    matches: false, media: "(prefers-reduced-motion: reduce)",
    addEventListener: vi.fn((_: string, listener: () => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_: string, listener: () => void) => listeners.delete(listener)),
  } as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", vi.fn((query: string) => {
    expect(query).toBe("(prefers-reduced-motion: reduce)");
    return media;
  }));
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: vi.fn(function (this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    // Content has been committed before animation; the old route is not held.
    expect(this.getAttribute("data-path")).toBe(location.pathname);
    expect(this.querySelector('.xm-admin-mast, [data-launcher-route-pending], [data-launcher-page-pending]')).toBeNull();
    const fade: Fade = { target: this, frames, options, cancel: vi.fn(), onfinish: null, oncancel: null };
    fades.push(fade);
    return fade as unknown as Animation;
  }) });
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("unrelated-preference", "preserved");
  sessionStorage.setItem("unrelated-draft", "preserved");
  history.replaceState(null, "", "/super-admin");
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount()); container.remove();
  expect(listeners.size).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  expect(cancelAnimationFrame).not.toHaveBeenCalled();
  expect({ ...localStorage }).toEqual({ "unrelated-preference": "preserved" });
  expect({ ...sessionStorage }).toEqual({ "unrelated-draft": "preserved" });
  if (animateDescriptor) Object.defineProperty(Element.prototype, "animate", animateDescriptor);
  else delete (Element.prototype as unknown as { animate?: unknown }).animate;
  localStorage.clear(); sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Torino secondary route micro-fade", () => {
  it.each([false, true])("does not animate an initial mount (StrictMode: %s)", strict => {
    render(false, strict);
    expect(fades).toHaveLength(0); expect(listeners.size).toBe(0); expectStatic();
  });

  it.each(["/super-admin/management", "/agent/dashboard"])("commits %s immediately with only a short opacity fade and preserves draft/focus/nodes", path => {
    render();
    const wrapper = container.firstElementChild;
    const section = container.querySelector("section");
    const input = container.querySelector("input")!;
    act(() => container.querySelector("button")!.click());
    input.focus();
    const now = performance.now();
    act(() => {
      container.querySelector<HTMLAnchorElement>(`a[href="${path}"]`)!.click();
      expect(location.pathname).toBe(path);
      expect(performance.now() - now).toBeLessThan(80);
    });
    expect(container.querySelector("section")?.getAttribute("data-path")).toBe(path);
    expect(container.firstElementChild).toBe(wrapper);
    expect(container.querySelector("section")).toBe(section);
    expect(container.querySelector("input")).toBe(input);
    expect(input.value).toBe("edited"); expect(document.activeElement).toBe(input);
    expect(mounts).toBe(1); expect(unmounts).toBe(0);
    expect(fades).toHaveLength(1);
    expect(fades[0].target).toBe(path.startsWith("/agent/") ? container.querySelector("main") : section);
    expect(fades[0].target).not.toBe(wrapper);
    expect(fades[0].frames).toEqual([{ opacity: 0.96 }, { opacity: 1 }]);
    expect(fades[0].options).toEqual({ duration: 80, easing: "ease-out", fill: "none" });
    expectStatic();
  });

  it("does not replay on same-route renders or disabled changes", () => {
    render(); render(); render(true); render(false);
    expect(fades).toHaveLength(0);
    navigate("/super-admin/usage"); expect(fades).toHaveLength(1);
    render(); expect(fades).toHaveLength(1);
  });

  it("never competes with disabled store routes, and cancels when entering the store", () => {
    render(); navigate("/super-admin/usage");
    act(() => { history.pushState(null, "", "/sales"); root.render(h(PageTransition, { disabled: true }, h(Content))); });
    expect(fades[0].cancel).toHaveBeenCalledTimes(1);
    navigate("/inventory"); navigate("/dashboard"); render(true);
    expect(fades).toHaveLength(1); expectStatic();
  });

  it.each(["/", "/landing", "/about", "/blog", "/terms", "/privacy", "/login", "/register", "/platform-access", "/agent/login", "/ref/example", "/attendance/enroll/example", "/super-admin/login", "/super-admin/auth", "/super-administrator", "/agent/dashboarding"])("keeps public/auth or unrelated route %s static", path => {
    render(); navigate(path);
    expect(fades).toHaveLength(0); expectStatic();
  });

  it("does not fade a login form rendered under a secondary route", () => {
    render(); password = true;
    act(() => { history.pushState(null, "", "/super-admin/usage"); root.render(h(PageTransition, null, h(Content))); });
    expect(fades).toHaveLength(0); expectStatic();
  });

  it("a real cold Suspense commit fades only the resolved destination, never its fallback or chrome", async () => {
    let resolve!: () => void;
    let ready = false;
    const cold = new Promise<void>(done => { resolve = () => { ready = true; done(); }; });
    function Cold() {
      const [path] = useLocation();
      if (path === "/super-admin/usage" && !ready) throw cold;
      return h(Content);
    }
    act(() => root.render(h(PageTransition, null,
      h(Suspense, { fallback: h("div", { "data-launcher-route-pending": "", "aria-busy": "true" }, "Cold fallback") }, h(Cold)))));
    navigate("/super-admin/usage");
    expect(location.pathname).toBe("/super-admin/usage");
    expect(container.querySelector("[data-launcher-route-pending]")).not.toBeNull();
    expect(fades).toHaveLength(0);
    await act(async () => { resolve(); await cold; });
    expect(container.querySelector("[data-launcher-route-pending]")).toBeNull();
    expect(fades).toHaveLength(1);
    expect(fades[0].target).toBe(container.querySelector("[data-counter-page]"));
    expectStatic();
  });

  it.each(["verification", "chunk", "data"] as const)("does not spend the fade on %s; resolved content animates once", async stage => {
    render(); pending = stage;
    act(() => { history.pushState(null, "", "/super-admin/usage"); root.render(h(PageTransition, null, h(Content))); });
    expect(fades).toHaveLength(0);
    expect(container.textContent).not.toContain("Stable chrome" + "untouched");
    pending = null;
    await act(async () => { root.render(h(PageTransition, null, h(Content))); await Promise.resolve(); });
    expect(fades).toHaveLength(1);
    expect(fades[0].target).toBe(container.querySelector("[data-counter-page]"));
    render(); await act(async () => { await Promise.resolve(); });
    expect(fades).toHaveLength(1); expectStatic();
  });

  it.each(["click", "keydown", "reduced", "timeout"])("%s revokes a pending fade without delaying or hiding the route", async reason => {
    vi.useFakeTimers(); render(); pending = "chunk";
    act(() => { history.pushState(null, "", "/super-admin/usage"); root.render(h(PageTransition, null, h(Content))); });
    expect(location.pathname).toBe("/super-admin/usage"); expect(fades).toHaveLength(0);
    if (reason === "reduced") setReduced(true);
    else if (reason === "timeout") act(() => vi.advanceTimersByTime(1_000));
    else act(() => document.dispatchEvent(new Event(reason, { bubbles: true })));
    pending = null;
    await act(async () => { root.render(h(PageTransition, null, h(Content))); await Promise.resolve(); });
    expect(container.querySelector("[data-path]")?.getAttribute("data-path")).toBe("/super-admin/usage");
    expect(fades).toHaveLength(0); expect(listeners.size).toBe(0); expectStatic();
  });

  it("a superseded cold route cannot animate on a later unrelated commit", async () => {
    render(); pending = "chunk";
    act(() => { history.pushState(null, "", "/super-admin/usage"); root.render(h(PageTransition, null, h(Content))); });
    navigate("/about"); pending = null;
    await act(async () => { root.render(h(PageTransition, null, h(Content))); await Promise.resolve(); });
    expect(fades).toHaveLength(0); expect(listeners.size).toBe(0); expectStatic();
  });

  it("honors the initial OS preference and rechecks it on every navigation", () => {
    setReduced(true); render(); navigate("/super-admin/usage");
    expect(fades).toHaveLength(0);
    setReduced(false); navigate("/super-admin/monitoring"); expect(fades).toHaveLength(1);
    // Recheck even when a browser has not delivered its change event yet.
    Object.defineProperty(media, "matches", { configurable: true, value: true });
    navigate("/super-admin/agents"); expect(fades).toHaveLength(1);
    expect(fades[0].cancel).toHaveBeenCalledTimes(1); expectStatic();
  });

  it("cancels an active fade when reduced motion changes, without hiding content", () => {
    render(); navigate("/super-admin/usage");
    expect(listeners.size).toBe(1); setReduced(true);
    expect(fades[0].cancel).toHaveBeenCalledTimes(1);
    expect(fades[0].onfinish).toBeNull(); expect(fades[0].oncancel).toBeNull();
    expect(listeners.size).toBe(0); expectStatic();
    setReduced(false); render(); expect(fades).toHaveLength(1);
  });

  it("cancels rapid route changes and detaches exact media callbacks on unmount", () => {
    render(); navigate("/super-admin/usage");
    const firstListener = (media.addEventListener as ReturnType<typeof vi.fn>).mock.calls[0][1];
    navigate("/super-admin/agents");
    expect(fades[0].cancel).toHaveBeenCalledTimes(1);
    expect(media.removeEventListener).toHaveBeenCalledWith("change", firstListener);
    expect(listeners.size).toBe(1);
    act(() => root.unmount());
    expect(fades[1].cancel).toHaveBeenCalledTimes(1); expect(listeners.size).toBe(0);
  });

  it.each(["onfinish", "oncancel"] as const)("releases animation and listener after %s without retaining styles", event => {
    render(); navigate("/super-admin/usage");
    const callback = fades[0][event]!;
    act(() => callback());
    expect(listeners.size).toBe(0); expect(fades[0].cancel).toHaveBeenCalledTimes(1);
    act(() => callback()); expect(fades[0].cancel).toHaveBeenCalledTimes(1);
    expectStatic();
  });

  it("supports and cleans up legacy reduced-motion listeners", () => {
    Object.assign(media, {
      addEventListener: undefined, removeEventListener: undefined,
      addListener: vi.fn((listener: () => void) => listeners.add(listener)),
      removeListener: vi.fn((listener: () => void) => listeners.delete(listener)),
    });
    render(); navigate("/super-admin/usage");
    const listener = (media.addListener as ReturnType<typeof vi.fn>).mock.calls[0][0];
    setReduced(true);
    expect(media.removeListener).toHaveBeenCalledWith(listener);
    expect(fades[0].cancel).toHaveBeenCalledTimes(1); expectStatic();
  });

  it.each(["missing WAAPI", "throwing WAAPI", "missing matchMedia"])("keeps navigation/content immediate with %s", condition => {
    if (condition === "missing matchMedia") vi.stubGlobal("matchMedia", undefined);
    else Object.defineProperty(Element.prototype, "animate", { configurable: true, value: condition === "missing WAAPI" ? undefined : vi.fn(() => { throw new Error("Unsupported"); }) });
    render(); navigate("/super-admin/usage");
    expect(container.querySelector("section")?.getAttribute("data-path")).toBe("/super-admin/usage");
    expect(fades).toHaveLength(0); expectStatic();
  });
});
