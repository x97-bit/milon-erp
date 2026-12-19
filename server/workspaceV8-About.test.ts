/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_LANGUAGE_KEY } from "@/components/public/PublicLocale";
import { BRAND_LOGO_ABSOLUTE_URL } from "@shared/brand";

// Isolate the public article from the shared CounterPage implementation.
// About, PublicHeader, PublicFooter and PublicLocale remain real components.
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: { children: React.ReactNode }) =>
    createElement("div", null, children),
}));

import About from "@/pages/About";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let previousTitle: string;
let previousLang: string | null;
let previousDir: string | null;
let metadata: HTMLMetaElement[];

async function mount() {
  await act(async () => root.render(createElement(About)));
}

async function switchLanguage(language: "ar" | "en") {
  const select = container.querySelector<HTMLSelectElement>(
    'header select[aria-label]'
  );
  expect(select).not.toBeNull();
  expect(select!.getAttribute("aria-label")).toBe(
    select!.value === "ar" ? "لغة الموقع" : "Site language"
  );
  expect(Array.from(select!.options, option => [option.value, option.textContent])).toEqual([
    ["ar", "العربية"], ["en", "English"], ["ckb", "کوردی (سۆرانی)"],
  ]);
  expect(select!.disabled).toBe(false);
  select!.focus();
  expect(document.activeElement).toBe(select);
  await act(async () => {
    select!.value = language;
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(select!.value).toBe(language);
  expect(select!.lang).toBe(language);
  expect(select!.dir).toBe(language === "ar" ? "rtl" : "ltr");
  expect(document.documentElement.lang).toBe(language);
  expect(document.documentElement.dir).toBe(language === "ar" ? "rtl" : "ltr");
  expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe(language);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.clear();
  previousTitle = document.title;
  previousLang = document.documentElement.getAttribute("lang");
  previousDir = document.documentElement.getAttribute("dir");
  metadata = ["description", "og:title", "og:description", "og:url"].map(
    name => {
      const meta = document.createElement("meta");
      meta.setAttribute(name === "description" ? "name" : "property", name);
      document.head.appendChild(meta);
      return meta;
    }
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  metadata.forEach(meta => meta.remove());
  document.title = previousTitle;
  if (previousLang === null) document.documentElement.removeAttribute("lang");
  else document.documentElement.setAttribute("lang", previousLang);
  if (previousDir === null) document.documentElement.removeAttribute("dir");
  else document.documentElement.setAttribute("dir", previousDir);
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Workspace v8 About presentation", () => {
  it("switches the existing locale through the real header and localizes the complete article without a new storage key", async () => {
    await mount();
    const main = container.querySelector("main")!;
    expect(main.dataset.milonPage).toBe("About");
    expect(main.lang).toBe("ar");
    expect(main.dir).toBe("rtl");
    expect(main.querySelectorAll("h1")).toHaveLength(1);
    expect(main.querySelector("h1")?.textContent).toContain(
      "نبني مستقبل إدارة"
    );
    const originalArabic = main.textContent;
    const arabicArrow = main.querySelector("nav svg")?.innerHTML;

    await switchLanguage("en");
    expect(main.lang).toBe("en");
    expect(main.dir).toBe("ltr");
    expect(main.querySelector("h1")?.textContent).toContain(
      "Building the future of"
    );
    expect(main.querySelector("nav")?.getAttribute("aria-label")).toBe(
      "Breadcrumb"
    );
    expect(main.querySelector("nav svg")?.innerHTML).not.toBe(arabicArrow);
    expect(main.querySelectorAll("h2")).toHaveLength(6);
    expect(main.querySelectorAll("h3")).toHaveLength(7);
    expect(main.textContent).toContain("Our vision");
    expect(main.textContent).toContain("Our mission");
    expect(main.textContent).toContain("A local team");
    expect(main.textContent).toContain("Iraq — Sulaymaniyah");
    expect(main.textContent).not.toMatch(/[\u0600-\u06ff]/u);
    expect(localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("en");
    expect(localStorage.length).toBe(1);

    await switchLanguage("ar");
    expect(main.lang).toBe("ar");
    expect(main.dir).toBe("rtl");
    expect(main.textContent).toBe(originalArabic);
  });

  it("preserves navigation and milestones, and provides a passive email link without pretending a message was saved or sent", async () => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await mount();
    const main = container.querySelector("main")!;
    expect(main.lang).toBe("en");
    expect(main.querySelector("nav a")?.getAttribute("href")).toBe("/");
    expect(main.querySelector("nav a")?.className).toContain("min-h-11");
    const email = main.querySelector<HTMLAnchorElement>(
      'a[href="mailto:support@x-milon.com"]'
    )!;
    expect(email.textContent).toBe("support@x-milon.com");
    expect(email.getAttribute("aria-label")).toBe(
      "Email us at support@x-milon.com"
    );
    expect(email.querySelector("b")?.dir).toBe("ltr");
    expect(main.querySelector('a[href="/register"]')?.textContent).toBe(
      "Start your free trial"
    );
    const items = main.querySelectorAll("ol li");
    expect(items).toHaveLength(4);
    expect(
      Array.from(items)
        .slice(0, 3)
        .map(item => item.querySelector("span")?.textContent)
    ).toEqual(["2026", "2026", "2026"]);
    expect(items[3].querySelector("span")?.textContent).toBe("Coming soon");
    expect(items[3].querySelector("span")?.className).toContain(
      "milon-v8-status--neutral"
    );
    expect(main.querySelectorAll("form, input, textarea, button")).toHaveLength(
      0
    );
    expect(
      main.querySelectorAll('[role="status"], [role="alert"]')
    ).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["ar", "تجربة مجانية لمدة 3 أيام (72 ساعة)", "جرّب مجاناً لمدة 3 أيام (72 ساعة)", "فتح القائمة"],
    ["en", "Free trial for 3 days (72 hours)", "Try free for 3 days (72 hours)", "Open menu"],
  ])("bounds the adjacent About trial and real header menu in %s", async (language, duration, menuCopy, menuLabel) => {
    localStorage.setItem(PUBLIC_LANGUAGE_KEY, language);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await mount();
    const cta = container.querySelector<HTMLAnchorElement>('main a[href="/register"]')!;
    expect(cta.parentElement?.querySelector("p")?.textContent).toBe(duration);
    expect(cta.parentElement?.textContent).not.toMatch(/7[- ]days?|seven[- ]day|free week|7 أيام|أسبوع|unlimited/i);
    const menu = container.querySelector<HTMLButtonElement>(`button[aria-label="${menuLabel}"]`)!;
    await act(async () => menu.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(container.querySelector('#landing-mobile-menu a[href="/register"]')?.textContent).toBe(menuCopy);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not rewrite the protected SEO metadata or Organization schema when language changes", async () => {
    await mount();
    const title = document.title;
    const metadataBefore = metadata.map(meta => meta.content);
    const schemaBefore = document.getElementById("about-jsonld")?.textContent;
    expect(title).toBe("من نحن - Milon | نظام إدارة شركات الموبايل");
    expect(metadata[3].content).toBe("https://x-milon.com/about");
    const schema = JSON.parse(schemaBefore!);
    expect(schema.logo).toBe(BRAND_LOGO_ABSOLUTE_URL);
    expect(schema.foundingDate).toBe("2026");
    expect(schema.url).toBe("https://x-milon.com");
    expect(schema.contactPoint.availableLanguage).toEqual([
      "Arabic",
      "English",
    ]);
    await switchLanguage("en");
    expect(document.title).toBe(title);
    expect(metadata.map(meta => meta.content)).toEqual(metadataBefore);
    expect(document.getElementById("about-jsonld")?.textContent).toBe(
      schemaBefore
    );
  });
});
