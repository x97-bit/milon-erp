/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SubscriptionBlocked, { type SubscriptionBlockedProps } from "@/pages/SubscriptionBlocked";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { getOfficialMilonContact, OFFICIAL_MILON_WHATSAPP_NUMBER } from "@/lib/officialMilonContact";

const fake = vi.hoisted(() => ({
  request: null as null | { resolve: () => void; reject: (error: Error) => void },
  cancellation: null as null | { resolve: () => void },
  mutateAsync: vi.fn(), cancelQueries: vi.fn(), clear: vi.fn(), navigate: vi.fn(), error: vi.fn(),
}));
// Keep real logout and identity/cache cancellation; mock only the transport boundaries.
vi.mock("@/lib/trpc", () => ({ trpc: { users: { logout: { useMutation: () => ({ mutateAsync: fake.mutateAsync, isPending: false }) } } } }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ cancelQueries: fake.cancelQueries, clear: fake.clear }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/dashboard", fake.navigate] }));
vi.mock("sonner", () => ({ toast: { error: fake.error } }));
let container: HTMLDivElement;
let root: Root;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  fake.request = null;
  fake.cancellation = null;
  fake.mutateAsync.mockImplementation(() => new Promise<void>((resolve, reject) => { fake.request = { resolve, reject }; }));
  fake.cancelQueries.mockImplementation(() => new Promise<void>(resolve => { fake.cancellation = { resolve }; }));
  sessionStorage.clear(); localStorage.clear();
  sessionStorage.setItem("authRole", "user");
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authToken", "synthetic-token");
  localStorage.setItem("rememberMe", "true");
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  sessionStorage.clear(); localStorage.clear(); vi.unstubAllGlobals();
  delete (navigator as { clipboard?: Clipboard }).clipboard;
});
async function mount(props: Partial<SubscriptionBlockedProps> = {}) {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(SubscriptionBlocked, {
    status: "suspended", audience: "employee", expiryOrigin: "unknown", onVerify: async () => "inactive", ...props,
  }))));
}
function button(action = "logout") { return container.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`)!; }
function click(action = "logout") { button(action).click(); }
function clipboard(writeText: ReturnType<typeof vi.fn>) { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } }); }

const cases = [
  { status: "expired", origin: "trial", ar: "انتهت تجربتك المجانية. فعّل اشتراك متجرك حتى ترجع للشغل بنفس الحساب.", en: "Your free trial has ended. Activate your store subscription to get back to work with the same account.", ctaAr: "اطلب التفعيل عبر واتساب", ctaEn: "Request activation via WhatsApp", contact: "trial-expired" },
  { status: "expired", origin: "paid", ar: "انتهى اشتراك متجرك بتاريخ", en: "Your store subscription expired on", ctaAr: "اطلب التجديد عبر واتساب", ctaEn: "Request renewal via WhatsApp", contact: "paid-expired" },
  { status: "expired", origin: "unknown", ar: "انتهت مدة الوصول إلى متجرك. تواصل مع ميلون لمعرفة خيارات التفعيل", en: "Access to your store has expired. Contact Milon to discuss activation options.", ctaAr: "تواصل مع ميلون", ctaEn: "Contact Milon", contact: "expired-unknown" },
  { status: "suspended", origin: "paid", ar: "تم تجميد اشتراك متجرك.", en: "Your store subscription is suspended.", ctaAr: "تواصل مع إدارة ميلون", ctaEn: "Contact Milon administration", contact: "suspended" },
  { status: "cancelled", origin: "trial", ar: "تم إلغاء اشتراك متجرك.", en: "Your store subscription is cancelled.", ctaAr: "تواصل مع إدارة ميلون", ctaEn: "Contact Milon administration", contact: "cancelled" },
] as const;

describe("Batch1 explicit blocked subscription view", () => {
  for (const locale of ["ar", "en"] as const) for (const state of cases) {
    it(`${locale}: owner ${state.status}/${state.origin} uses exact state copy and generic official contact`, async () => {
      localStorage.setItem("milon-workspace-locale", locale);
      localStorage.setItem("theme", "dark");
      const secretName = "Synthetic customer store SECRET";
      const safeReason = "Permitted reason only / سبب مسموح";
      await mount({ status: state.status, audience: "owner", expiryOrigin: state.origin, storeName: secretName, reason: safeReason, endDate: "2026-12-14T22:00:00Z" });
      const page = container.querySelector('[data-milon-page="SubscriptionBlocked"]')!;
      expect(page.getAttribute("lang")).toBe(locale);
      expect(page.getAttribute("dir")).toBe(locale === "ar" ? "rtl" : "ltr");
      expect(container.querySelector("#subscription-blocked-description")?.textContent).toContain(locale === "ar" ? state.ar : state.en);
      const link = container.querySelector("a")!;
      expect(link.textContent).toBe(locale === "ar" ? state.ctaAr : state.ctaEn);
      expect(link.getAttribute("href")).toBe(getOfficialMilonContact(state.contact, locale).href);
      expect(link.target).toBe("_blank"); expect(link.rel).toContain("noopener");
      const url = new URL(link.href);
      expect(url.pathname).toBe(`/${OFFICIAL_MILON_WHATSAPP_NUMBER}`);
      expect(url.searchParams.get("text")).not.toMatch(/SECRET|synthetic-token|Permitted reason/);
      expect(container.querySelector('bdi[dir="auto"]')?.textContent).toBe(secretName);
      if (locale === "en") expect(container.textContent).toContain("15 December 2026");
      if (state.status !== "expired") expect(link.textContent).not.toMatch(/activation|renewal|التفعيل|التجديد/);
      if (state.origin === "unknown") expect(container.querySelector("#subscription-blocked-description")?.textContent).not.toMatch(/free trial|subscription|تجربتك|اشتراك/);
      expect(fake.mutateAsync).not.toHaveBeenCalled();
      expect(localStorage.getItem("theme")).toBe("dark");
    });
  }
  for (const locale of ["ar", "en"] as const) for (const status of ["expired", "suspended", "cancelled"] as const) {
    it(`${locale}: employee ${status} has only manager copy, never phone or purchase link`, async () => {
      localStorage.setItem("milon-workspace-locale", locale);
      sessionStorage.setItem("authRole", "store_admin");
      await mount({ status, audience: "employee", expiryOrigin: "paid" });
      expect(container.querySelector("a")).toBeNull();
      expect(container.textContent).not.toContain(OFFICIAL_MILON_WHATSAPP_NUMBER);
      expect(container.querySelector("textarea")?.value).toContain(locale === "ar" ? "المتجر" : "store");
      expect(container.querySelector(".milon-contact-fallback button")?.textContent).toBe(locale === "ar" ? "انسخ رسالة لمدير المتجر" : "Copy a message for the store manager");
      if (status === "expired") expect(container.querySelector("#subscription-blocked-description")?.textContent).toBe(locale === "ar" ? "اشتراك المتجر منتهي. التجديد من مسؤولية صاحب المتجر." : "The store subscription has expired. Renewal is the store owner's responsibility.");
    });
  }
  it("labels embedded region, focuses only on mount and isolates long store data with no motion", async () => {
    const storeName = "Synthetic store / متجر " + "A".repeat(180);
    const reason = "Synthetic safe reason / سبب " + "B".repeat(180);
    await mount({ storeName, reason, endDate: "2026-12-15T00:00:00Z" });
    const title = container.querySelector("h1")!;
    expect(container.querySelector("section")?.getAttribute("aria-labelledby")).toBe(title.id);
    expect(container.querySelector("section")?.getAttribute("aria-describedby")).toBe("subscription-blocked-description");
    expect(document.activeElement).toBe(title);
    expect(container.querySelector("main, header, footer")).toBeNull();
    expect(Array.from(container.querySelectorAll('bdi[dir="auto"]')).map(node => node.textContent)).toEqual([storeName, reason]);
    expect(Array.from(container.querySelectorAll('bdi[dir="auto"]')).every(node => node.parentElement?.className.includes("[overflow-wrap:anywhere]"))).toBe(true);
    expect(container.querySelectorAll("dl > div")[1].className).toContain("flex-wrap");
    button("verify").focus();
    await mount({ status: "expired", storeName, reason });
    expect(document.activeElement).toBe(button("verify"));
    expect(button().className).toContain("min-h-12");
  });
  it("omits invalid dates instead of displaying Invalid Date or guessing origin from reason", async () => {
    await mount({ status: "expired", audience: "owner", expiryOrigin: "unknown", reason: "Trial expired", endDate: "invalid" });
    expect(container.textContent).not.toContain("Invalid Date");
    expect(container.querySelectorAll("dl > div")).toHaveLength(2);
    expect(container.querySelector("h1")?.textContent).toBe("انتهت مدة الوصول");
  });
  for (const locale of ["ar", "en"] as const) {
    it(`${locale}: copy failure stays selectable; captured double click is deduped and copy retry works`, async () => {
      localStorage.setItem("milon-workspace-locale", locale);
      let reject!: (error: Error) => void;
      const writeText = vi.fn().mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; })).mockResolvedValue(undefined);
      clipboard(writeText);
      await mount({ status: "expired", audience: "owner", expiryOrigin: "trial" });
      const toggle = container.querySelector<HTMLButtonElement>(".milon-contact-toggle")!;
      await act(async () => toggle.click());
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const copy = container.querySelector<HTMLButtonElement>(".milon-contact-fallback button[aria-busy]")!;
      await act(async () => { copy.click(); copy.click(); });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toBe(`+${OFFICIAL_MILON_WHATSAPP_NUMBER}\n${getOfficialMilonContact("trial-expired", locale).message}`);
      expect(copy.getAttribute("aria-busy")).toBe("true");
      copy.focus();
      await act(async () => reject(new Error("Synthetic clipboard failure")));
      expect(container.querySelector("textarea")?.readOnly).toBe(true);
      expect(container.querySelector("textarea")?.className).toContain("select-text");
      expect(container.textContent).toContain(locale === "ar" ? "تعذر النسخ. حدد النص" : "Couldn't copy. Select");
      expect(document.activeElement).toBe(copy);
      await act(async () => copy.click());
      expect(writeText).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain(locale === "ar" ? "تم نسخ النص فقط." : "Text copied only.");
      expect(fake.mutateAsync).not.toHaveBeenCalled();
    });
    it(`${locale}: verify announces checking/inactive/error/success, dedupes captured clicks and retries`, async () => {
      localStorage.setItem("milon-workspace-locale", locale);
      let resolve!: (result: "inactive" | "active" | "error") => void;
      const onVerify = vi.fn().mockImplementationOnce(() => new Promise(done => { resolve = done; }))
        .mockResolvedValueOnce("error").mockRejectedValueOnce(new Error("Synthetic network failure")).mockResolvedValueOnce("active");
      await mount({ status: "expired", audience: "owner", expiryOrigin: "unknown", onVerify });
      const verify = button("verify"); verify.focus();
      await act(async () => { click("verify"); click("verify"); });
      expect(onVerify).toHaveBeenCalledTimes(1);
      expect(verify.getAttribute("aria-busy")).toBe("true");
      expect(container.textContent).toContain(locale === "ar" ? "جارٍ التحقق من التفعيل" : "Checking activation");
      await act(async () => resolve("inactive"));
      expect(container.textContent).toContain(locale === "ar" ? "لم يتم التفعيل بعد" : "Not activated yet");
      await act(async () => click("verify"));
      expect(container.textContent).toContain(locale === "ar" ? "تعذر التحقق" : "Couldn't verify");
      expect(verify.textContent).toContain(locale === "ar" ? "إعادة التحقق" : "Retry activation check");
      await act(async () => click("verify"));
      expect(container.textContent).not.toContain(locale === "ar" ? "تم التفعيل." : "Activated.");
      expect(fake.navigate).not.toHaveBeenCalled();
      expect(sessionStorage.getItem("authToken")).toBe("synthetic-token");
      await act(async () => click("verify"));
      expect(container.textContent).toContain(locale === "ar" ? "تم التفعيل." : "Activated.");
      expect(container.querySelectorAll('[role="status"][aria-live="polite"]').length).toBeGreaterThanOrEqual(2);
      expect(document.activeElement).toBe(verify);
      await act(async () => click("verify"));
      expect(onVerify).toHaveBeenCalledTimes(4);
      expect(fake.mutateAsync).not.toHaveBeenCalled();
      // Cache and route handoff belong to onVerify, never to the presentation view.
      expect(fake.clear).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
    });
  }
  it("clipboard absence leaves employee message selectable without official phone", async () => {
    await mount({ status: "cancelled" });
    await act(async () => container.querySelector<HTMLButtonElement>(".milon-contact-fallback button")!.click());
    expect(container.textContent).toContain("تعذر النسخ");
    expect(container.querySelector("textarea")?.value).toContain("ملغي");
    expect(container.textContent).not.toContain(OFFICIAL_MILON_WHATSAPP_NUMBER);
  });
  it("blocks duplicate logout clicks until rejected, preserves session and permits retry", async () => {
    await mount();
    await act(async () => { click(); click(); });
    expect(fake.mutateAsync.mock.calls).toEqual([[]]);
    expect(button().disabled).toBe(true); expect(button().getAttribute("aria-busy")).toBe("true");
    expect(button().textContent).toContain("جارٍ تسجيل الخروج");
    expect(fake.clear).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
    await act(async () => fake.request!.reject(new Error("Synthetic rejected request")));
    expect(fake.error).toHaveBeenCalledWith("تعذر تسجيل الخروج بأمان. تحقق من الاتصال وحاول مرة أخرى.");
    expect(fake.cancelQueries).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("isAuthenticated")).toBe("true"); expect(localStorage.getItem("rememberMe")).toBe("true");
    expect(button().disabled).toBe(false);
    await act(async () => click()); expect(fake.mutateAsync.mock.calls).toEqual([[], []]);
    await act(async () => fake.request!.reject(new Error("Synthetic retry rejection")));
  });
  it("clears and navigates only after server logout and awaited cache cancellation with no payload", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    await mount(); expect(button().textContent).toBe("Sign out");
    await act(async () => click()); expect(button().textContent).toBe("Signing out…");
    expect(fake.mutateAsync.mock.calls).toEqual([[]]); expect(fake.cancelQueries).not.toHaveBeenCalled();
    await act(async () => fake.request!.resolve());
    expect(fake.cancelQueries).toHaveBeenCalledTimes(1); expect(fake.clear).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("authToken")).toBe("synthetic-token"); expect(button().disabled).toBe(true);
    await act(async () => fake.cancellation!.resolve());
    expect(fake.clear).toHaveBeenCalledTimes(1); expect(fake.navigate).toHaveBeenCalledWith("/login");
    expect(sessionStorage.getItem("authToken")).toBeNull(); expect(localStorage.getItem("rememberMe")).toBeNull();
  });
  it("logout stays available during verification and suppresses late verification completion", async () => {
    let resolve!: (result: "active") => void;
    const onVerify = vi.fn(() => new Promise<"active">(done => { resolve = done; }));
    await mount({ onVerify });
    await act(async () => click("verify"));
    await act(async () => click()); expect(fake.mutateAsync).toHaveBeenCalledTimes(1);
    await act(async () => resolve("active")); expect(container.textContent).not.toContain("تم التفعيل.");
    await act(async () => fake.request!.reject(new Error("Synthetic logout rejection")));
    expect(button().disabled).toBe(false); expect(button("verify").getAttribute("aria-busy")).toBe("false");
  });
});
