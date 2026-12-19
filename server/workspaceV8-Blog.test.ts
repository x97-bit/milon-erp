import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { createElement, Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { blogArticles } from "./blogSeoData";

const state = vi.hoisted(() => ({
  slug: undefined as string | undefined,
  language: "ar" as "ar" | "en",
  navigate: vi.fn(),
}));

vi.mock("wouter", () => ({
  useParams: () => ({ slug: state.slug }),
  useLocation: () => ["/blog", state.navigate],
  Link: ({ children, ...props }: { children: ReactNode; href: string }) =>
    createElement("a", props, children),
}));

vi.mock("@/components/public/PublicLocale", () => ({
  PublicLocaleProvider: ({ children }: { children: ReactNode }) =>
    createElement(Fragment, null, children),
  usePublicLocale: () => ({
    language: state.language,
    locale: state.language,
    isRtl: state.language !== "en",
    text: (arabic: string, english: string) =>
      state.language === "ar" ? arabic : english,
  }),
}));

vi.mock("@/components/public/PublicShell", () => ({
  PublicShell: ({ children }: { children: ReactNode }) =>
    createElement(Fragment, null, children),
  PublicHeader: () => null,
  PublicFooter: () => null,
}));

import Blog from "../client/src/pages/Blog";

function renderPage() {
  return new JSDOM(renderToStaticMarkup(createElement(Blog))).window.document;
}

describe("Workspace v8 Blog — isolated presentation contracts", () => {
  beforeEach(() => {
    // The existing Vitest configuration uses classic JSX without Vite's React plugin.
    vi.stubGlobal("React", React);
    state.slug = undefined;
    state.language = "ar";
    state.navigate.mockClear();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("rejects an unknown article slug with an explicit state instead of showing the index", () => {
    state.slug = "unknown-guide";
    const document = renderPage();
    expect(document.querySelector("h1")?.textContent).toBe("المقال غير موجود");
    expect(document.querySelector(".blog-grid")).toBeNull();
    expect(document.querySelector('a[href="/blog"]')?.textContent).toBe(
      "العودة للمدونة"
    );
    expect(
      document.querySelector("main")?.getAttribute("data-milon-page")
    ).toBe("Blog");
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it.each(["ar", "en"] as const)("shows the same unambiguous publication day on every card and article in %s", language => {
    state.language = language;
    const index = renderPage();
    const months = language === "ar" ? { "06": "حزيران", "07": "تموز" } : { "06": "June", "07": "July" };
    expect(blogArticles).toHaveLength(10);
    for (const { slug, date } of blogArticles) {
      const [year, month, day] = date.split("-");
      const label = `${Number(day)} ${months[month as keyof typeof months]} ${year}`;
      const card = index.querySelector(`.blog-card a[href="/blog/${slug}"] time`);
      state.slug = slug;
      const article = renderPage().querySelector(".blog-article-meta time");
      for (const time of [card, article]) {
        expect(time?.textContent).toBe(label);
        expect(time?.getAttribute("datetime")).toBe(date);
        expect(time?.getAttribute("lang")).toBe(language === "ar" ? "ar-IQ" : "en-GB");
        expect(time?.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
      }
    }
  });

  it("preserves editorial index order and article destinations while declaring Arabic content", () => {
    state.language = "en";
    const document = renderPage();
    const main = document.querySelector("main");
    expect(main?.getAttribute("lang")).toBe("en");
    expect(main?.getAttribute("dir")).toBe("ltr");
    expect(document.querySelector("h1")?.textContent).toBe("Milon blog");
    expect(document.querySelectorAll(".blog-card")).toHaveLength(10);
    expect(document.querySelector(".blog-card a")?.getAttribute("href")).toBe(
      "/blog/best-mobile-shop-management-software-iraq"
    );
    expect(document.querySelector(".blog-card h2")?.getAttribute("lang")).toBe(
      "ar"
    );
    expect(document.querySelector(".blog-card h2")?.getAttribute("dir")).toBe(
      "rtl"
    );
    expect(main?.textContent).toContain(
      "Articles are in editorial order, not newest first."
    );
    expect(main?.textContent).toContain("Content is available in Arabic.");
  });

  it("retains article paragraphs, Arabic direction and h2/h3 hierarchy under the English interface", () => {
    state.slug = "best-mobile-shop-management-software-iraq";
    state.language = "en";
    const document = renderPage();
    expect(document.querySelector(".blog-copy")?.getAttribute("lang")).toBe(
      "ar"
    );
    expect(document.querySelector(".blog-copy")?.getAttribute("dir")).toBe(
      "rtl"
    );
    expect(document.querySelector(".blog-copy")?.textContent).toContain(
      "أولاً: تتبع IMEI - كل جهاز موبايل له رقم IMEI فريد."
    );
    expect(document.querySelector(".blog-copy h2")?.textContent).toBe(
      "أولاً: تتبع IMEI"
    );
    expect(document.querySelector("#related-articles-title")?.tagName).toBe(
      "H2"
    );
    expect(document.querySelector(".blog-related-card h3")).not.toBeNull();
    expect(document.querySelector(".blog-article-meta")?.textContent).toContain(
      "5 min read"
    );
    expect(document.querySelector(".blog-back")?.textContent).toBe(
      "Back to blog"
    );
  });

  it("keeps sharing payloads and homepage CTA destination with accessible 44px targets", () => {
    state.slug = "best-mobile-shop-management-software-iraq";
    const document = renderPage();
    const title = "أفضل برنامج إدارة محل موبايلات في العراق 2026";
    const url =
      "https://x-milon.com/blog/best-mobile-shop-management-software-iraq";
    const links = Array.from(document.querySelectorAll(".blog-share a"));
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      `https://wa.me/?text=${encodeURIComponent(title + "\n" + url)}`,
      `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`,
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
    ]);
    for (const link of links) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.getAttribute("aria-label")).toBeTruthy();
      expect((link as HTMLAnchorElement).style.minWidth).toBe("44px");
      expect((link as HTMLAnchorElement).style.minHeight).toBe("44px");
    }
    expect(document.querySelector(".blog-cta a")?.getAttribute("href")).toBe(
      "/"
    );
    expect(document.querySelector(".blog-cta a")?.textContent).toBe(
      "تعرّف على تجربة Milon"
    );
  });

  it.each([
    ["ar", "هل البرنامج مجاني؟", "يمكنك تجربة Milon مجاناً لمدة 3 أيام (72 ساعة). سجّل الآن وابدأ بإدارة متجرك باحترافية بدون بطاقة ائتمان.", "جرّب Milon مجاناً لمدة 3 أيام (72 ساعة)", "ابدأ بإدارة متجرك باحترافية - بدون بطاقة ائتمان"],
    ["en", "Is the software free?", "You can try Milon free for 3 days (72 hours). Register now and start managing your store professionally, with no credit card required.", "Try Milon free for 3 days (72 hours)", "Start managing your store professionally — no credit card required"],
  ] as const)("bounds the trial FAQ and shared article CTA in %s without translating the article", (language, question, answer, heading, ctaCopy) => {
    state.language = language;
    const index = renderPage();
    const questions = Array.from(index.querySelectorAll(".blog-faq details"));
    expect(questions).toHaveLength(5);
    const trial = questions.find(faq => faq.querySelector("summary")?.textContent === question)!;
    expect(trial).toBeDefined();
    expect(trial.getAttribute("lang")).toBe(language);
    expect(trial.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    expect(trial.querySelector("p")?.textContent).toBe(answer);

    state.slug = "best-mobile-shop-management-software-iraq";
    const article = renderPage();
    expect(article.querySelector(".blog-copy")?.getAttribute("lang")).toBe("ar");
    expect(article.querySelector(".blog-copy")?.textContent).toContain("جرّب المنصة مجاناً لمدة 3 أيام (72 ساعة) واكتشف الفرق.");
    expect(article.querySelector(".blog-cta h3")?.textContent).toBe(heading);
    expect(article.querySelector(".blog-cta p")?.textContent).toBe(ctaCopy);
    expect(article.querySelector(".blog-cta div")?.getAttribute("lang")).toBe(language);
    expect(article.querySelector(".blog-cta a")?.getAttribute("href")).toBe("/");
    for (const copy of [trial.textContent, article.querySelector(".blog-cta")?.textContent]) {
      expect(copy).not.toMatch(/7[- ]days?|seven[- ]day|free week|7 أيام|أسبوع|unlimited|بلا حدود/i);
    }
  });
});
