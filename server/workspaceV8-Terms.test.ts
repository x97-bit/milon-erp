// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared shell is independently owned; isolate only the route's contract.
vi.mock("@/components/public/PublicShell", async () => {
  const { usePublicLocale } = await import("@/components/public/PublicLocale");
  return {
    PublicShell: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", null, children),
    PublicHeader: () => {
      const { language, setLanguage } = usePublicLocale();
      return React.createElement("button", {
        type: "button",
        onClick: () => setLanguage(language === "ar" ? "en" : "ar"),
      }, "switch language");
    },
    PublicFooter: () => null,
  };
});

import { PUBLIC_LANGUAGE_KEY } from "../client/src/components/public/PublicLocale";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React ??= React;
// The route defines JSX content at module scope; initialize the test runtime first.
const { default: Terms } = await import("../client/src/pages/Terms");

const sectionIds = [
  "introduction", "service", "account", "subscription", "usage",
  "data", "liability", "changes", "contact",
];

describe("workspace v8 Terms: legal route presentation contracts", () => {
  let container: HTMLDivElement;
  let root: Root;
  let scroll: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/terms");
    scroll = vi.fn();
    vi.stubGlobal("scrollTo", scroll);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  const renderPage = () => act(() => root.render(React.createElement(Terms)));

  it("does not override the browser's legal-section anchor with a top reset", () => {
    window.history.replaceState(null, "", "/terms#subscription");
    renderPage();
    expect(scroll).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#subscription");
    expect(container.querySelector("#subscription")).not.toBeNull();
  });

  it("retains the initial top reset for the plain terms route", () => {
    renderPage();
    expect(scroll).toHaveBeenCalledOnce();
    expect(scroll).toHaveBeenCalledWith(0, 0);
    expect(document.title).toBe("شروط الخدمة - Milon");
  });

  it("uses the existing locale for only the trial clause and keeps the rest of the legal document Arabic", () => {
    window.localStorage.setItem(PUBLIC_LANGUAGE_KEY, "en");
    renderPage();
    const note = container.querySelector('[role="note"]');
    expect(note?.textContent).toBe("The trial clause is available in English. The rest of this document is available in Arabic only.");
    expect(note?.parentElement?.getAttribute("lang")).toBe("en");
    expect(note?.parentElement?.getAttribute("dir")).toBe("ltr");
    const main = container.querySelector("main");
    expect(main?.getAttribute("lang")).toBe("ar");
    expect(main?.getAttribute("dir")).toBe("rtl");
    const trial = container.querySelector("#subscription li");
    expect(trial?.textContent).toBe("The service starts with a free trial lasting 3 days (72 hours).");
    expect(trial?.getAttribute("lang")).toBe("en");
    expect(trial?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector("#subscription li + li")?.textContent)
      .toBe("الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع.");
    act(() => container.querySelector("button")!.click());
    expect(container.querySelector('[role="note"]')).toBeNull();
    expect(window.localStorage.getItem(PUBLIC_LANGUAGE_KEY)).toBe("ar");
    expect(main?.getAttribute("lang")).toBe("ar");
    expect(trial?.textContent).toBe("تبدأ الخدمة بفترة تجريبية مجانية مدتها 3 أيام (72 ساعة).");
    expect(trial?.getAttribute("lang")).toBe("ar");
    expect(trial?.getAttribute("dir")).toBe("rtl");
  });

  it("preserves the nine sections, anchors, non-pricing subscription policy and Arabic legal contact sentence", () => {
    renderPage();
    expect(container.querySelector('[data-milon-page="Terms"]')).not.toBeNull();
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(Array.from(container.querySelectorAll(".legal-section"), section => section.id))
      .toEqual(sectionIds);
    expect(Array.from(container.querySelectorAll(".legal-nav a"), link => link.getAttribute("href")))
      .toEqual(sectionIds.map(id => `#${id}`));
    const subscription = container.querySelector("#subscription")?.textContent?.replace(/\s+/g, " ");
    expect(subscription).toContain("فترة تجريبية مجانية مدتها 3 أيام (72 ساعة).");
    expect(subscription).toContain("الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع.");
    expect(subscription).not.toContain("300,000 دينار عراقي");
    expect(subscription).not.toContain("يحق لنا تعديل أسعار الاشتراك");
    const contact = container.querySelector("#contact .legal-copy");
    expect(contact?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      'للاستفسارات حول شروط الخدمة، يمكنك التواصل معنا عبر صفحة "من نحن" أو من خلال قنوات الدعم المتاحة في النظام.'
    );
    const link = contact?.querySelector("a");
    expect(link?.textContent).toBe("من نحن");
    expect(link?.getAttribute("href")).toBe("/about");
    expect(link?.className).toContain("focus-visible:outline");
  });
});
