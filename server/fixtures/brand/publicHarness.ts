import * as React from "react";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, expect, vi } from "vitest";

/** Real React and public components; no transport, backend, database or browser. */
export function publicHarness(path = "/") {
  let root: Root;
  let container: HTMLDivElement;
  let route: ReturnType<typeof memoryLocation>;
  let fetchGuard: ReturnType<typeof vi.fn>;
  let previousLang: string | null;
  let previousDir: string | null;

  beforeEach(() => {
    previousLang = document.documentElement.getAttribute("lang");
    previousDir = document.documentElement.getAttribute("dir");
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal("React", React);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    fetchGuard = vi.fn(() => { throw new Error("HTTP forbidden in brand contracts"); });
    vi.stubGlobal("fetch", fetchGuard);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    route = memoryLocation({ path, record: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    try {
      await act(async () => {
        localStorage.clear();
        window.dispatchEvent(new CustomEvent("milon:shared-locale", { detail: null }));
      });
      await act(async () => root.unmount());
      expect(fetchGuard).not.toHaveBeenCalled();
    } finally {
      container.remove();
      localStorage.clear();
      sessionStorage.clear();
      for (const [key, value] of [["lang", previousLang], ["dir", previousDir]] as const) {
        if (value === null) document.documentElement.removeAttribute(key);
        else document.documentElement.setAttribute(key, value);
      }
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  return {
    get container() { return container; },
    get route() { return route; },
    async render(node: ReactNode) {
      await act(async () => root.render(React.createElement(Router, { hook: route.hook, children: node })));
    },
    async unmountContents() { await act(async () => root.render(null)); },
    async flush() { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); },
  };
}
