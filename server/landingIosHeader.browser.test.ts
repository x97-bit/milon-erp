/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "@/pages/Landing";

vi.mock("@/components/branding/BrandLogo", () => ({
  BrandLogo: () => createElement("img", { alt: "", "data-brand-test": true }),
}));

let root: Root;
let container: HTMLDivElement;
const scroll = vi.fn();
async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
}

beforeEach(async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("scrollTo", scroll);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal("matchMedia", vi.fn((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  scroll.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(Landing)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("public iPhone header", () => {
  it("uses the shared public header, real brand, and a named 44px-class menu control", () => {
    expect(container.querySelector(".milon-landing .public-header .milon-brand")).not.toBeNull();
    const button = container.querySelector('button[aria-controls="landing-mobile-menu"]');
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(button?.className).toContain("public-menu-toggle");
    expect(container.querySelector(".public-header")?.getAttribute("aria-label")).toBe("ترويسة موقع X-Milon");
  });

  it("opens the same mobile navigation and preserves login and registration destinations", async () => {
    await click(container.querySelector('button[aria-controls="landing-mobile-menu"]'));
    const menu = container.querySelector("#landing-mobile-menu");
    expect(menu?.tagName).toBe("NAV");
    expect(menu?.getAttribute("aria-label")).toBe("القائمة الرئيسية");
    expect(menu?.querySelector('a[href="/login"]')).not.toBeNull();
    expect(menu?.querySelector('a[href="/register"]')).not.toBeNull();
    expect(container.querySelector('button[aria-controls="landing-mobile-menu"]')?.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes on Escape and restores keyboard focus to the menu button", async () => {
    const button = container.querySelector<HTMLButtonElement>('button[aria-controls="landing-mobile-menu"]')!;
    await click(button);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(container.querySelector("#landing-mobile-menu")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it.each([false, true])("uses measured header height and focuses the feature heading after mobile close, reduced motion %s", async reduced => {
    vi.mocked(window.matchMedia).mockImplementation((media: string) => ({ matches: media === "(prefers-reduced-motion: reduce)" && reduced, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    const header = container.querySelector("header")!;
    const target = container.querySelector("#features")!;
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue({ height: 132 } as DOMRect);
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 700 } as DOMRect);
    vi.spyOn(window, "scrollY", "get").mockReturnValue(250);
    await click(container.querySelector('button[aria-controls="landing-mobile-menu"]'));
    const menu = container.querySelector("#landing-mobile-menu")!;
    await click(menu.querySelector("button"));
    expect(container.querySelector("#landing-mobile-menu")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector("#features-title"));
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledWith({
      top: 250 + 700 - 132 - 8,
      behavior: reduced ? "auto" : "smooth",
    });
  });

  it("falls back to smooth measured navigation when matchMedia is unavailable", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const target = container.querySelector("#features")!;
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue({ top: 320 } as DOMRect);
    const featuresButton = container.querySelector(".public-desktop-nav button");
    await click(featuresButton ?? null);

    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth" }));
    expect(document.activeElement).toBe(container.querySelector("#features-title"));
  });
});
