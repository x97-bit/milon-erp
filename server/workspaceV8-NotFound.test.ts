// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, WORKSPACE_LOCALE_EVENT } from "../client/src/contexts/WorkspaceLocale";
import { PUBLIC_LANGUAGE_KEY } from "../client/src/components/public/PublicLocale";

const navigation = vi.hoisted(() => ({ setLocation: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => ["/404", navigation.setLocation],
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => React.createElement("a", { href, ...props, onClick: (event: React.MouseEvent<HTMLAnchorElement>) => { event.preventDefault(); navigation.setLocation(href); } }, children),
}));
import NotFound from "../client/src/pages/NotFound";

let container: HTMLDivElement;
let root: Root;
function render(embedded = false, workspace = false) {
  const page = React.createElement(NotFound);
  const content = workspace ? React.createElement(WorkspaceLocaleProvider, null, page) : page;
  act(() => root.render(embedded ? React.createElement("main", { "data-host-main": true }, content) : content));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  navigation.setLocation.mockClear();
  document.documentElement.lang = "ar";
  document.documentElement.dir = "rtl";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("NotFound v8 presentation and contextual recovery contracts", () => {
  it("renders one main and the official standalone frame", () => {
    render();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll("header")).toHaveLength(1);
    expect(container.querySelectorAll("footer")).toHaveLength(1);
    expect(container.querySelector(".milon-brand")).not.toBeNull();
    expect(container.querySelector("[data-milon-page='NotFound']")).not.toBeNull();
    expect(container.querySelector("h1")?.textContent).toBe("الصفحة غير موجودة");
    expect(container.querySelector("main")?.getAttribute("aria-labelledby")).toBe("not-found-title");
  });

  it("does not duplicate main, branding, header or footer inside an existing shell", () => {
    render(true, true);
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelector("main main")).toBeNull();
    expect(container.querySelector("header, footer, .milon-brand")).toBeNull();
    expect(container.querySelector("section[aria-labelledby='not-found-title']")).not.toBeNull();
    expect(container.querySelector(".counter-page")).toBeNull();
  });

  it("uses the saved public language independently from workspace language", () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
    sessionStorage.setItem("authRole", "synthetic-role");
    render();
    expect(container.querySelector("h1")?.textContent).toBe("Page not found");
    expect(container.querySelector("[lang='en'][dir='ltr']")).not.toBeNull();
    expect(container.querySelector(".lucide-arrow-left")).not.toBeNull();
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("ar");
    expect(sessionStorage.getItem("authRole")).toBe("synthetic-role");
  });

  it("follows the live workspace locale without mounting a public provider", () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "ar");
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
    render(true, true);
    expect(container.querySelector("h1")?.textContent).toBe("Page not found");
    expect(container.querySelector("section[lang='en'][dir='ltr']")).not.toBeNull();
    act(() => window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "ar" })));
    expect(container.querySelector("h1")?.textContent).toBe("الصفحة غير موجودة");
    expect(container.querySelector(".lucide-arrow-right")).not.toBeNull();
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("ar");
  });

  it("provides native standalone home navigation and secondary browser back with an accessible explanation", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    vi.spyOn(window.history, "length", "get").mockReturnValue(2);
    render();
    const home = container.querySelector<HTMLAnchorElement>('.counter-action-primary[href="/"]')!;
    const previous = container.querySelector<HTMLButtonElement>('button[aria-describedby="not-found-back-description"]')!;
    expect(home.textContent).toContain("الصفحة الرئيسية");
    expect(container.querySelector('header a[href="/"]')).not.toBeNull();
    expect(container.querySelector('a[href="/dashboard"]')).toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    act(() => home.click());
    expect(navigation.setLocation).toHaveBeenCalledOnce();
    expect(navigation.setLocation).toHaveBeenCalledWith("/");
    expect(back).not.toHaveBeenCalled();
    act(() => previous.click());
    expect(back).toHaveBeenCalledOnce();
    expect(navigation.setLocation).toHaveBeenCalledOnce();
    expect(previous.getAttribute("aria-describedby")).toBe("not-found-back-description");
    expect(container.querySelector("#not-found-back-description")?.textContent).toContain("سجل المتصفح");
  });

  it("keeps the dashboard native exit for recovery embedded in the workspace", () => {
    render(true, true);
    const apps = container.querySelector<HTMLAnchorElement>('.counter-action-primary[href="/dashboard"]')!;
    expect(apps).not.toBeNull(); expect(apps.textContent).toContain("شاشة التطبيقات");
    act(() => apps.click()); expect(navigation.setLocation).toHaveBeenCalledOnce();
    expect(navigation.setLocation).toHaveBeenCalledWith("/dashboard");
  });

  it("falls back to Arabic when the existing public preference cannot be read", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage denied"); });
    render();
    expect(container.querySelector("h1")?.textContent).toBe("الصفحة غير موجودة");
    expect(container.querySelector("[lang='ar'][dir='rtl']")).not.toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector('.counter-action-primary[href="/"]')).not.toBeNull();
  });
});
