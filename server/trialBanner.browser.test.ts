/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  query: { data: null as unknown },
  lastInput: undefined as unknown,
  lastOptions: null as null | { enabled?: boolean; staleTime?: number; refetchInterval?: number; retry?: boolean },
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    users: {
      trialStatus: {
        useQuery: (input: unknown, options: { enabled?: boolean; staleTime?: number; refetchInterval?: number; retry?: boolean }) => {
          mockState.lastInput = input;
          mockState.lastOptions = options;
          return mockState.query;
        },
      },
    },
  },
}));

import { TrialBanner, TRIAL_SUBSCRIBE_URL } from "@/components/TrialBanner";
import { getOfficialMilonContact, OFFICIAL_MILON_WHATSAPP_NUMBER } from "@/lib/officialMilonContact";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(enabled = true, locale: "ar" | "en" = "ar") {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(TrialBanner, { enabled, locale })));
}

const status = (overrides: Record<string, unknown> = {}) => ({
  startDate: new Date("2026-10-01T09:00:00.000Z"),
  endDate: new Date("2026-10-08T12:00:00.000Z"),
  totalDays: 7,
  daysRemaining: 5,
  hoursRemaining: 117,
  dayNumber: 3,
  urgency: "calm",
  ...overrides,
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockState.query = { data: null };
  mockState.lastInput = undefined;
  mockState.lastOptions = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
  delete (navigator as { clipboard?: Clipboard }).clipboard;
});

describe("dashboard trial banner", () => {
  it("shows the remaining days, end date, progress and a subscribe link", async () => {
    mockState.query = { data: status() };
    await render();

    const banner = container?.querySelector("section.launcher-trial");
    expect(banner?.getAttribute("role")).toBe("status");
    expect(banner?.getAttribute("data-urgency")).toBe("calm");
    expect(banner?.textContent).toContain("أنت في الفترة التجريبية المجانية");
    expect(banner?.textContent).toContain("متبقٍ 5 أيام");
    expect(banner?.querySelector("bdi")?.textContent).toBe("08/10/2026");
    expect(banner?.querySelector(".launcher-trial-count span")?.textContent).toBe("أيام");
    expect(banner?.querySelector(".launcher-trial-count strong")?.textContent).toBe("5");

    const progress = banner?.querySelector('[role="progressbar"]');
    expect(progress?.getAttribute("aria-valuenow")).toBe("3");
    expect(progress?.getAttribute("aria-valuemax")).toBe("7");
    expect(banner?.textContent).toContain("اليوم 3 من 7");
    expect((banner?.querySelector(".launcher-trial-fill") as HTMLElement | null)?.style.width).toBe("43%");

    const cta = banner?.querySelector("a.launcher-trial-cta") as HTMLAnchorElement | null;
    expect(cta?.textContent).toContain("اشترك الآن");
    expect(cta?.href).toBe(TRIAL_SUBSCRIBE_URL);
    expect(cta?.rel).toContain("noopener");
  });

  it("escalates near the end and counts hours on the final day", async () => {
    mockState.query = { data: status({ daysRemaining: 1, hoursRemaining: 9, dayNumber: 7, urgency: "final" }) };
    await render();

    const banner = container?.querySelector("section.launcher-trial");
    expect(banner?.getAttribute("data-urgency")).toBe("final");
    expect(banner?.textContent).toContain("اليوم الأخير من الفترة التجريبية");
    expect(banner?.textContent).toContain("متبقٍ 9 ساعات");
    expect(banner?.querySelector(".launcher-trial-count strong")?.textContent).toBe("9");
  });

  it("uses the 'ending soon' wording with two days left", async () => {
    mockState.query = { data: status({ daysRemaining: 2, hoursRemaining: 40, dayNumber: 6, urgency: "soon" }) };
    await render();
    expect(container?.textContent).toContain("الفترة التجريبية تقترب من نهايتها");
    expect(container?.textContent).toContain("متبقٍ يومان");
    expect(container?.querySelector(".launcher-trial-count span")?.textContent).toBe("يوم");
  });

  it("supports explicit English copy and contact message without changing server duration or destination number", async () => {
    mockState.query = { data: status() };
    await render(true, "en");
    const banner = container?.querySelector("section.launcher-trial");
    expect(banner?.getAttribute("lang")).toBe("en");
    expect(banner?.getAttribute("dir")).toBe("ltr");
    expect(banner?.textContent).toContain("You are on your free trial");
    expect(banner?.textContent).toContain("Remaining 5 days");
    expect(banner?.textContent).toContain("Day 3 of 7");
    expect(banner?.querySelector("bdi")?.textContent).toBe("08/10/2026");
    expect((banner?.querySelector(".launcher-trial-fill") as HTMLElement)?.style.width).toBe("43%");
    expect(banner?.querySelector("a")?.getAttribute("href")).toBe(getOfficialMilonContact("trial-active", "en").href);
    expect(new URL(banner?.querySelector("a")?.href ?? "").pathname).toBe(`/${OFFICIAL_MILON_WHATSAPP_NUMBER}`);
    expect(mockState.lastInput).toBeUndefined();
    expect(mockState.lastOptions?.enabled).toBe(true);
    expect(mockState.lastOptions?.staleTime).toBe(5 * 60 * 1000);
    expect(mockState.lastOptions?.refetchInterval).toBe(30 * 60 * 1000);
    expect(mockState.lastOptions?.retry).toBe(false);
    expect(banner?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuemax")).toBe("7");
  });

  for (const locale of ["ar", "en"] as const) for (const urgency of ["calm", "soon", "final"] as const) {
    it(`${locale}/${urgency}: offers selectable official-contact fallback and dedupes clipboard failure/retry`, async () => {
      mockState.query = { data: status({ urgency, dayNumber: urgency === "final" ? 7 : 3 }) };
      let reject!: (error: Error) => void;
      const writeText = vi.fn().mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; })).mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      await render(true, locale);
      const toggle = container!.querySelector<HTMLButtonElement>(".milon-contact-toggle")!;
      await act(async () => toggle.click());
      const copy = container!.querySelector<HTMLButtonElement>(".milon-contact-fallback button[aria-busy]")!;
      await act(async () => { copy.click(); copy.click(); });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toBe(`+${OFFICIAL_MILON_WHATSAPP_NUMBER}\n${getOfficialMilonContact("trial-active", locale).message}`);
      await act(async () => reject(new Error("Synthetic clipboard denied")));
      expect(container!.textContent).toContain(locale === "ar" ? "تعذر النسخ" : "Couldn't copy");
      const message = container!.querySelector("textarea")!;
      expect(message.value).toBe(getOfficialMilonContact("trial-active", locale).message);
      expect(message.readOnly).toBe(true);
      expect(message.className).toContain("select-text");
      expect(container!.querySelector('.milon-contact-fallback bdi[dir="ltr"]')?.textContent).toBe(`+${OFFICIAL_MILON_WHATSAPP_NUMBER}`);
      await act(async () => copy.click());
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(container!.textContent).toContain(locale === "ar" ? "تم نسخ النص فقط" : "Text copied only");
      expect(mockState.lastInput).toBeUndefined();
    });
  }

  it("renders nothing for paid stores, while loading, or for employees", async () => {
    mockState.query = { data: null };
    await render();
    expect(container?.innerHTML).toBe("");
    await act(async () => root?.unmount());
    container?.remove();

    mockState.query = { data: undefined };
    await render();
    expect(container?.innerHTML).toBe("");
    await act(async () => root?.unmount());
    container?.remove();

    mockState.query = { data: status() };
    await render(false);
    expect(mockState.lastOptions?.enabled).toBe(false);
    expect(container?.innerHTML).toBe("");
  });
});
