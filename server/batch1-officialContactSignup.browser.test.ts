/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Register from "@/pages/Register";
import { usePublicLocale } from "@/components/public/PublicLocale";
import { getOfficialMilonContact, OFFICIAL_MILON_WHATSAPP_NUMBER } from "@/lib/officialMilonContact";
const fake = vi.hoisted(() => ({ mutate: vi.fn(), navigate: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { trial: { register: { useMutation: () => ({ isPending: false, mutate: fake.mutate }) } } } }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("wouter", () => ({ useSearch: () => window.location.search.slice(1), useLocation: () => ["/register", fake.navigate], Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => createElement("a", { href, ...props }, children) }));
vi.mock("@/components/public/PublicShell", () => ({
  PublicShell: ({ children }: { children: React.ReactNode }) => children,
  PublicFooter: () => null,
  PublicHeader: () => {
    const { language, setLanguage } = usePublicLocale();
    return createElement("button", { "data-test": "locale", onClick: () => setLanguage(language === "ar" ? "en" : "ar") }, "Language");
  },
}));
let root: Root;
let container: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
beforeEach(() => {
  vi.stubGlobal("React", React); vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals();
  delete (navigator as { clipboard?: Clipboard }).clipboard;
});
async function mount(locale: "ar" | "en") {
  localStorage.setItem("milon-public-language", locale);
  await act(async () => root.render(createElement(Register)));
}
describe("Batch1 signup official contact only — no account submission", () => {
  for (const locale of ["ar", "en"] as const) {
    it(`${locale}: uses encoded generic signup message and no form/customer data`, async () => {
      await mount(locale);
      const link = container.querySelector<HTMLAnchorElement>("aside a.register-help")!;
      expect(link.getAttribute("href")).toBe(getOfficialMilonContact("signup", locale).href);
      expect(link.target).toBe("_blank"); expect(link.rel).toBe("noopener noreferrer");
      expect(link.getAttribute("aria-label")).toContain(locale === "ar" ? "نافذة جديدة" : "new window");
      await act(async () => {
        const input = container.querySelector<HTMLInputElement>("#registration-fullName")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "PRIVATE synthetic customer name");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(link.getAttribute("href")).toBe(getOfficialMilonContact("signup", locale).href);
      expect(new URL(link.href).searchParams.get("text")).not.toContain("PRIVATE");
      expect(fake.mutate).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
      expect(container.querySelector(".register-form-top p")?.textContent).toContain(locale === "ar" ? "72 ساعة" : "72 hours");
    });
    it(`${locale}: clipboard failure is selectable, captured clicks dedupe and retry copies contact only`, async () => {
      let reject!: (error: Error) => void;
      const writeText = vi.fn().mockImplementationOnce(() => new Promise<void>((_, no) => { reject = no; })).mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
      await mount(locale);
      const toggle = container.querySelector<HTMLButtonElement>("aside .milon-contact-toggle")!;
      await act(async () => toggle.click());
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const copy = container.querySelector<HTMLButtonElement>("aside .milon-contact-fallback button[aria-busy]")!;
      copy.focus();
      await act(async () => { copy.click(); copy.click(); });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(copy.getAttribute("aria-busy")).toBe("true");
      await act(async () => reject(new Error("Synthetic clipboard denied")));
      expect(container.textContent).toContain(locale === "ar" ? "تعذر النسخ" : "Couldn't copy");
      expect(container.querySelector<HTMLTextAreaElement>("aside textarea")?.value).toBe(getOfficialMilonContact("signup", locale).message);
      expect(container.querySelector<HTMLTextAreaElement>("aside textarea")?.readOnly).toBe(true);
      expect(container.querySelector("aside textarea")?.className).toContain("select-text");
      expect(container.querySelector('aside bdi[dir="ltr"]')?.textContent).toBe(`+${OFFICIAL_MILON_WHATSAPP_NUMBER}`);
      expect(document.activeElement).toBe(copy);
      await act(async () => copy.click());
      expect(writeText.mock.calls[1][0]).toBe(`+${OFFICIAL_MILON_WHATSAPP_NUMBER}\n${getOfficialMilonContact("signup", locale).message}`);
      expect(container.textContent).toContain(locale === "ar" ? "تم نسخ النص فقط." : "Text copied only.");
      expect(fake.mutate).not.toHaveBeenCalled(); expect(fake.navigate).not.toHaveBeenCalled();
    });
  }
  it("switches locale on the existing signup page without changing the official destination or creating an account", async () => {
    await mount("ar");
    const before = container.querySelector<HTMLAnchorElement>("aside .register-help")!.href;
    await act(async () => container.querySelector<HTMLButtonElement>('[data-test="locale"]')!.click());
    const after = container.querySelector<HTMLAnchorElement>("aside .register-help")!.href;
    expect(new URL(before).pathname).toBe(new URL(after).pathname);
    expect(after).toBe(getOfficialMilonContact("signup", "en").href);
    expect(before).not.toBe(after);
    expect(container.querySelector("main")?.getAttribute("dir")).toBe("ltr");
    expect(fake.mutate).not.toHaveBeenCalled();
  });
});
