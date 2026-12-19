/* @vitest-environment jsdom */
/** RC2 header lab. Real shell, header, brand, locale machinery and Wouter;
 * synthetic page content only. No application/client mocks, live services or
 * byte-approval repins. jsdom proves DOM/actions, not layout or screen-reader output.
 */
import { readFileSync, statSync } from "node:fs";
import { act, createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicHeader, PublicShell } from "@/components/public/PublicShell";
import { PublicLocaleProvider, PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";
import { loadSorani } from "@/lib/sorani";
import { publicHarness } from "./fixtures/brand/publicHarness";

type Locale = "ar" | "en" | "ckb";
type Mode = "marketing" | "auth" | "secondary";
const locales: Locale[] = ["ar", "en", "ckb"];
const modes: Mode[] = ["marketing", "auth", "secondary"];
// Independent expected copy, deliberately not generated with the implementation's
// text()/sorani() helpers: a missing/stale translation must fail this contract.
const copy = {
  ar: {
    header: "ترويسة موقع X-Milon", home: "X-Milon — العودة إلى الصفحة الرئيسية",
    main: "التنقل الرئيسي", site: "التنقل العام", menu: "القائمة الرئيسية",
    language: "لغة الموقع", login: "تسجيل الدخول", open: "فتح القائمة", close: "إغلاق القائمة",
    back: "العودة للموقع", routes: ["الرئيسية", "المدونة", "من نحن"],
    sections: ["المميزات", "لماذا Milon"], trial: "جرّب مجاناً لمدة 3 أيام (72 ساعة)",
  },
  en: {
    header: "X-Milon site header", home: "X-Milon — home",
    main: "Main navigation", site: "Site navigation", menu: "Main menu",
    language: "Site language", login: "Sign in", open: "Open menu", close: "Close menu",
    back: "Back to home", routes: ["Home", "Blog", "About"],
    sections: ["Features", "Why Milon"], trial: "Try free for 3 days (72 hours)",
  },
  ckb: {
    header: "سەرپەڕی ماڵپەڕی X-Milon", home: "X-Milon — گەڕانەوە بۆ پەڕەی سەرەکی",
    main: "گەشتکردنی سەرەکی", site: "گەشتکردنی گشتی", menu: "لیستی سەرەکی",
    language: "زمانی ماڵپەڕ", login: "چوونەژوورەوە", open: "کردنەوەی لیست", close: "داخستنی لیستە",
    back: "گەڕانەوە بۆ ماڵپەڕ", routes: ["سەرەکی", "بڵاوکراوە", "دەربارەی ئێمە"],
    sections: ["تایبەتمەندییەکان", "بۆچی Milon"], trial: "بۆ 3 ڕۆژ (72 کاتژمێر) بەخۆڕایی تاقی بکەرەوە",
  },
} as const;
const routePaths = ["/", "/blog", "/about"];
const logoPath = "/milon-brand/v3/milon-logo-light.png";
const text = (node: Element) => node.textContent?.replace(/\s+/g, " ").trim() ?? "";
const one = <T extends Element = HTMLElement>(scope: ParentNode, selector: string): T => {
  const matches = scope.querySelectorAll<T>(selector);
  expect(matches, `exactly one ${selector}`).toHaveLength(1);
  return matches[0];
};

/** Validate a real mounted tree or its detached clone. This intentionally checks
 * explicit accessible-name sources, native controls and route inventories; it is
 * not a substitute implementation of the browser's accessibility-name algorithm.
 */
function assertHeader(scope: ParentNode, locale: Locale, mode: Mode, open = false, activePath = "/blog") {
  const expected = copy[locale];
  const shell = one(scope, ".public-shell");
  expect(shell.getAttribute("lang")).toBe(locale);
  expect(shell.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
  const header = one(shell, "header.public-header");
  expect(header.getAttribute("aria-label")).toBe(expected.header);
  expect(header.hasAttribute("hidden")).toBe(false);
  const brand = one<HTMLAnchorElement>(header, "a.public-brand");
  expect(brand.getAttribute("href")).toBe("/");
  expect(brand.getAttribute("aria-label")).toBe(expected.home);
  expect(brand.hasAttribute("aria-hidden")).toBe(false);
  expect(brand.tabIndex).toBe(0);
  one(brand, '[role="img"][aria-label="X-Milon"]');
  const logo = one<HTMLImageElement>(header, "img");
  expect(logo.getAttribute("src")).toBe(logoPath);
  expect(logo.alt).toBe("X-Milon");
  expect([logo.width, logo.height]).toEqual([138, 34]);
  expect(logo.getAttribute("loading")).toBe("eager");
  expect(logo.getAttribute("decoding")).toBe("async");
  expect(logo.draggable).toBe(false);
  expect(logo.hasAttribute("srcset")).toBe(false);
  expect(header.querySelectorAll("source,iframe,script,link,audio,video,object,embed")).toHaveLength(0);
  const select = one<HTMLSelectElement>(header, "select");
  expect(select.getAttribute("aria-label")).toBe(expected.language);
  expect(select.title).toBe(expected.language);
  expect(select.lang).toBe(locale);
  expect(select.dir).toBe(locale === "en" ? "ltr" : "rtl");
  expect(select.value).toBe(locale);
  expect(select.disabled).toBe(false);
  expect(select.getAttribute("aria-invalid")).toBeNull();
  expect(select.getAttribute("aria-busy")).toBeNull();
  expect([...select.options].map(option => [option.value, option.textContent, option.lang, option.dir])).toEqual([
    ["ar", "العربية", "ar", "rtl"], ["en", "English", "en", "ltr"], ["ckb", "کوردی (سۆرانی)", "ckb", "rtl"],
  ]);
  expect(header.querySelectorAll('[data-language-choice]')).toHaveLength(1);
  const ids = [...scope.querySelectorAll("[id]")].map(node => node.id);
  expect(new Set(ids).size, "no duplicate IDs, including native select and mobile nav").toBe(ids.length);
  expect(header.querySelectorAll("[hidden],[aria-hidden='true'] a,[aria-hidden='true'] button,[aria-hidden='true'] select")).toHaveLength(0);
  expect(header.querySelectorAll("a a,button button,a button,button a")).toHaveLength(0);
  for (const button of header.querySelectorAll<HTMLButtonElement>("button")) expect(button.type).toBe("button");
  for (const anchor of header.querySelectorAll<HTMLAnchorElement>("a")) {
    expect(anchor.hasAttribute("role")).toBe(false);
    expect(anchor.hasAttribute("target")).toBe(false);
    expect(anchor.hasAttribute("download")).toBe(false);
    expect(anchor.tabIndex).toBe(0);
  }
  const primaryPaths = mode === "auth" ? ["/", "/"] : mode === "secondary"
    ? ["/", ...routePaths, "/login"] : ["/", "/login"];
  const mobilePaths = mode === "secondary" ? [...routePaths, "/login", "/register"] : ["/login", "/register"];
  expect([...header.querySelectorAll("a")].map(anchor => anchor.getAttribute("href"))).toEqual([
    ...primaryPaths, ...(open ? mobilePaths : []),
  ]);
  if (mode === "auth") {
    expect(open).toBe(false);
    expect(text(one(header, "a.public-back"))).toBe(expected.back);
    expect(header.querySelectorAll("nav,.public-menu-toggle,.public-header-login,#landing-mobile-menu")).toHaveLength(0);
    return;
  }
  expect(header.querySelectorAll(".public-back")).toHaveLength(0);
  const login = one<HTMLAnchorElement>(header, "a.public-header-login");
  expect(login.getAttribute("aria-label")).toBe(expected.login);
  expect(login.closest("[aria-hidden='true']")).toBeNull();
  expect(login.hasAttribute("hidden")).toBe(false);
  // Arabic-base marketing contains two intentionally CSS-exclusive text spans.
  // The explicit single aria-label must survive, rather than concatenated labels.
  expect(login.querySelectorAll(".public-signin-full,.public-signin-short")).toHaveLength(mode === "marketing" && locale !== "en" ? 2 : 0);
  const toggle = one<HTMLButtonElement>(header, "button.public-menu-toggle");
  expect(toggle.getAttribute("aria-label")).toBe(open ? expected.close : expected.open);
  expect(toggle.getAttribute("aria-expanded")).toBe(String(open));
  expect(toggle.getAttribute("aria-controls")).toBe("landing-mobile-menu");
  const desktop = one(header, "nav.public-desktop-nav");
  expect(desktop.getAttribute("aria-label")).toBe(mode === "marketing" ? expected.main : expected.site);
  const assertNav = (nav: Element) => {
    if (mode === "secondary") {
      const links = [...nav.querySelectorAll<HTMLAnchorElement>('a[href="/"],a[href="/blog"],a[href="/about"]')];
      expect(links.map(link => [link.getAttribute("href"), text(link), link.getAttribute("aria-current")])).toEqual(
        routePaths.map((path, index) => [path, expected.routes[index], path === activePath ? "page" : null]),
      );
      expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(routePaths.includes(activePath) ? 1 : 0);
    } else {
      expect([...nav.querySelectorAll("button")].map(text)).toEqual([...expected.sections]);
    }
  };
  assertNav(desktop);
  if (!open) expect(header.querySelectorAll("#landing-mobile-menu")).toHaveLength(0);
  else {
    const mobile = one(header, "nav#landing-mobile-menu");
    expect(mobile.getAttribute("aria-label")).toBe(expected.menu);
    assertNav(mobile);
    expect(text(one(mobile, 'a[href="/login"]'))).toBe(expected.login);
    expect(text(one(mobile, 'a[href="/register"]'))).toBe(expected.trial);
  }
}

describe("RC2 isolated header lab — actual components, synthetic content", () => {
  const ui = publicHarness();
  let forbidden: ReturnType<typeof vi.fn>[];
  beforeEach(async () => {
    // The shared harness already rejects fetch. Block the remaining browser
    // transports as well; jsdom's default resource loader makes no image request.
    const xhr = vi.fn(() => { throw new Error("RC2 header: XHR forbidden"); });
    const socket = vi.fn(() => { throw new Error("RC2 header: WebSocket forbidden"); });
    const events = vi.fn(() => { throw new Error("RC2 header: EventSource forbidden"); });
    const beacon = vi.fn(() => { throw new Error("RC2 header: beacon forbidden"); });
    vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(xhr);
    vi.stubGlobal("WebSocket", socket);
    vi.stubGlobal("EventSource", events);
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
    forbidden = [xhr, socket, events, beacon];
    // An earlier case can explicitly unmount before the shared harness teardown,
    // leaving no subscriber for its reset event. Reset the real module-level
    // preference through its supported storage listener, never a locale mock.
    await ui.render(h(PublicLocaleProvider, null));
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null })));
    await ui.unmountContents();
  });
  afterEach(() => {
    for (const transport of forbidden) expect(transport).not.toHaveBeenCalled();
    delete (navigator as unknown as { sendBeacon?: unknown }).sendBeacon;
  });
  async function mount(locale: Locale, mode: Mode, activePath = "/blog") {
    await loadSorani(); // Local dynamic JSON import, not an HTTP translation service.
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, locale);
    const page = mode === "auth" ? "login" : mode === "secondary" ? "blog" : "landing";
    await ui.render(h(PublicLocaleProvider, null,
      h(PublicShell, { page, className: `milon-${page}`, children: [
        h(PublicHeader, { key: "header", mode, activePath }),
        h("main", { key: "content", "data-synthetic-page": true },
          h("h1", null, "Synthetic header lab"),
          ...["features", "highlights"].map(id => h("section", { key: id, id },
            h("h2", { id: `${id}-title`, tabIndex: -1 }, `Synthetic ${id}`)))),
      ] })));
  }
  async function click(node: HTMLElement) { await act(async () => node.click()); await ui.flush(); }
  async function openMenu() { await click(one<HTMLButtonElement>(ui.container, ".public-menu-toggle")); }

  it("ships the exact same-origin logo referenced by the mounted header, without a remote resource fallback", () => {
    const asset = `client/public${logoPath}`;
    expect(statSync(asset).isFile()).toBe(true);
    const bytes = readFileSync(asset);
    expect(bytes.length).toBeGreaterThan(24);
    expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  for (const mode of modes) {
    it.each(locales)(`${mode}: exact localized names, routes and singular resources in %s through repeated actions`, async locale => {
      await mount(locale, mode);
      assertHeader(ui.container, locale, mode);
      const brand = one<HTMLAnchorElement>(ui.container, "a.public-brand");
      const select = one<HTMLSelectElement>(ui.container, "select");
      const logo = one<HTMLImageElement>(ui.container, "header img");
      for (const node of [brand, select]) { await act(async () => node.focus()); expect(document.activeElement).toBe(node); }
      if (mode === "auth") {
        await click(one<HTMLAnchorElement>(ui.container, "a.public-back"));
        expect(ui.route.history).toEqual(["/", "/"]);
      } else {
        for (let cycle = 0; cycle < 3; cycle++) {
          await openMenu();
          assertHeader(ui.container, locale, mode, true);
          await openMenu(); // Toggle-to-close, complementary to existing Escape coverage.
          assertHeader(ui.container, locale, mode);
        }
        const login = one<HTMLAnchorElement>(ui.container, "a.public-header-login");
        const before = ui.route.history!.length;
        await click(login);
        expect(ui.route.history).toHaveLength(before + 1);
        expect(ui.route.history!.at(-1)).toBe("/login");
      }
      expect(one(ui.container, "a.public-brand")).toBe(brand);
      expect(one(ui.container, "select")).toBe(select);
      expect(one(ui.container, "header img")).toBe(logo);
      expect(ui.container.querySelectorAll("main[data-synthetic-page]")).toHaveLength(1);
    });

    it(`${mode}: live AR → EN → CKB → EN → AR choice updates names in place without touching business/session data`, async () => {
      localStorage.setItem("milon-workspace-locale", "en");
      localStorage.setItem("milon-permission-language", "ar");
      localStorage.setItem("rc2-synthetic-business", '{"store":"fixture-only","balance":123}');
      sessionStorage.setItem("rc2-synthetic-session", "fixture-only");
      await mount("ar", mode);
      const select = one<HTMLSelectElement>(ui.container, "select");
      const logo = one(ui.container, "header img");
      if (mode !== "auth") await openMenu();
      for (const locale of ["en", "ckb", "en", "ar"] as const) {
        await act(async () => { select.value = locale; select.dispatchEvent(new Event("change", { bubbles: true })); });
        await ui.flush();
        assertHeader(ui.container, locale, mode, mode !== "auth");
        expect(document.documentElement.lang).toBe(locale);
        expect(document.documentElement.dir).toBe(locale === "en" ? "ltr" : "rtl");
        expect(one(ui.container, "select")).toBe(select);
        expect(one(ui.container, "header img")).toBe(logo);
        expect(localStorage.getItem("milon-workspace-locale")).toBe("en");
        expect(localStorage.getItem("milon-permission-language")).toBe("ar");
        expect(localStorage.getItem("rc2-synthetic-business")).toBe('{"store":"fixture-only","balance":123}');
        expect(sessionStorage.getItem("rc2-synthetic-session")).toBe("fixture-only");
        expect(localStorage.getItem(locale === "ckb" ? "milon-shared-locale" : PUBLIC_LANGUAGE_KEY)).toBe(locale);
        if (locale !== "ckb") expect(localStorage.getItem("milon-shared-locale")).toBeNull();
      }
    });
  }

  for (const mode of ["marketing", "secondary"] as const) {
    it.each(locales)(`${mode}: every mobile route reaches only its original destination and closes its one menu in %s`, async locale => {
      await mount(locale, mode);
      const destinations = mode === "secondary" ? [...routePaths, "/login", "/register"] : ["/login", "/register"];
      for (const destination of destinations) {
        await openMenu();
        assertHeader(ui.container, locale, mode, true);
        const anchor = one<HTMLAnchorElement>(ui.container, `#landing-mobile-menu a[href="${destination}"]`);
        anchor.focus();
        expect(document.activeElement).toBe(anchor);
        const before = ui.route.history!.length;
        await click(anchor);
        expect(ui.route.history).toHaveLength(before + 1);
        expect(ui.route.history!.at(-1)).toBe(destination);
        assertHeader(ui.container, locale, mode);
      }
    });
  }

  it.each(locales)("secondary: current-page semantics follow every supported top-level destination in %s", async locale => {
    for (const activePath of [...routePaths, "/terms"]) {
      await mount(locale, "secondary", activePath);
      assertHeader(ui.container, locale, "secondary", false, activePath);
      const nav = one(ui.container, "nav.public-desktop-nav");
      for (const path of routePaths) {
        const before = ui.route.history!.length;
        await click(one<HTMLAnchorElement>(nav, `a[href="${path}"]`));
        expect(ui.route.history).toHaveLength(before + 1);
        expect(ui.route.history!.at(-1)).toBe(path);
      }
      await openMenu();
      assertHeader(ui.container, locale, "secondary", true, activePath);
      await ui.unmountContents();
    }
  });

  it.each(locales)("marketing: either mobile section action closes before focusing the synthetic heading in %s", async locale => {
    await mount(locale, "marketing");
    for (const [index, id] of ["features", "highlights"].entries()) {
      await openMenu();
      const before = [...ui.route.history!];
      const button = one(ui.container, "#landing-mobile-menu").querySelectorAll<HTMLButtonElement>("button")[index];
      expect(text(button)).toBe(copy[locale].sections[index]);
      await click(button);
      assertHeader(ui.container, locale, "marketing");
      expect(document.activeElement).toBe(document.getElementById(`${id}-title`));
      expect(ui.route.history).toEqual(before); // Section navigation must not turn into route navigation.
      expect(window.scrollTo).toHaveBeenCalledTimes(index + 1);
    }
  });

  it("the mounted-tree guard rejects missing, empty, stale and doubled accessible names plus duplicated controls/resources", async () => {
    await mount("en", "marketing");
    assertHeader(ui.container, "en", "marketing");
    const corruptions: [string, (clone: HTMLElement) => void][] = [
      ["missing login name", clone => one(clone, "a.public-header-login").removeAttribute("aria-label")],
      ["empty login name", clone => one(clone, "a.public-header-login").setAttribute("aria-label", "   ")],
      ["stale language", clone => one(clone, "a.public-header-login").setAttribute("aria-label", copy.ar.login)],
      ["doubled login name", clone => one(clone, "a.public-header-login").setAttribute("aria-label", "Sign in Sign in")],
      ["unlabelled locale control", clone => one(clone, "select").removeAttribute("aria-label")],
      ["stale menu name", clone => one(clone, ".public-menu-toggle").setAttribute("aria-label", copy.en.close)],
      ["wrong login route", clone => one(clone, "a.public-header-login").setAttribute("href", "/dashboard")],
      ["duplicate sign-in", clone => { const node = one(clone, "a.public-header-login"); node.after(node.cloneNode(true)); }],
      ["duplicate logo", clone => { const node = one(clone, "img"); node.after(node.cloneNode(true)); }],
      ["duplicate locale control/ID", clone => { const node = one(clone, "select"); node.after(node.cloneNode(true)); }],
      ["remote resource", clone => one(clone, "img").setAttribute("src", "https://example.invalid/logo.png")],
    ];
    for (const [label, corrupt] of corruptions) {
      const clone = ui.container.cloneNode(true) as HTMLElement;
      corrupt(clone);
      expect(() => assertHeader(clone, "en", "marketing"), label).toThrow();
    }
    // Negative controls never alter the actual mounted component or its source.
    assertHeader(ui.container, "en", "marketing");
  });
});
