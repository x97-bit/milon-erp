/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  locale: "ar", mutation: { isPending: false, mutate: vi.fn() }, callbacks: {} as any,
  query: { data: { lowStockThreshold: 99, installmentOverdueDays: 7, debtOverdueDays: 8 } as any, isLoading: false, isError: false, refetch: vi.fn() },
}));
vi.mock("@/lib/trpc", () => ({ trpc: { storeNotifications: {
  getPreferences: { useQuery: () => h.query },
  updatePreferences: { useMutation: (callbacks: any) => { h.callbacks = callbacks; return h.mutation; } },
} } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: h.locale, isRtl: h.locale !== "en", text: (ar: string, en: string) => h.locale === "en" ? en : ar,
}) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const { NotificationPreferences } = await import("@/components/NotificationPreferences");
let root: Root | undefined, host: HTMLDivElement;
const dirty = vi.fn();
async function render() {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(createElement(NotificationPreferences, { onDirtyChange: dirty })));
}
async function setInput(key: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`#notification-${key}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function save() {
  const button = [...host.querySelectorAll("button")].find(button => /حفظ تفضيلات|Save notification/.test(button.textContent || ""));
  expect(button).toBeDefined(); await act(async () => button!.click());
}
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.locale = "ar"; h.query.isLoading = false; h.query.isError = false;
  h.query.data = { lowStockThreshold: 99, installmentOverdueDays: 7, debtOverdueDays: 8 };
  h.mutation.isPending = false; h.mutation.mutate.mockReset(); dirty.mockClear();
});
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); root = undefined; vi.unstubAllGlobals(); });

describe("threshold preferences interactive UI", () => {
  it("loads thresholds, preserves boolean toggles and submits numeric zero and edited thresholds", async () => {
    await render();
    expect(host.querySelector<HTMLInputElement>("#notification-lowStockThreshold")?.value).toBe("99");
    await setInput("lowStockThreshold", "0"); await setInput("installmentOverdueDays", "6");
    const stockSwitch = host.querySelector<HTMLButtonElement>('[aria-labelledby="notification-lowStock-label"]')!;
    await act(async () => stockSwitch.click()); await save();
    expect(h.mutation.mutate).toHaveBeenCalledWith(expect.objectContaining({ lowStock: false, lowStockThreshold: 0, installmentOverdueDays: 6, debtOverdueDays: 8 }));
    expect(dirty).toHaveBeenCalledWith(true); expect(host.textContent).toContain("ليست إقفالاً");
  });
  it("rejects fractional, blank and negative drafts without a mutation", async () => {
    await render();
    for (const value of ["1.5", "", "-1"]) {
      await setInput("debtOverdueDays", value); await save();
      expect(h.mutation.mutate).not.toHaveBeenCalled(); expect(host.querySelector('[role="alert"]')?.textContent).toContain("أعداداً صحيحة");
    }
  });
  it("preserves the draft on save failure and prevents a background read overwriting edits", async () => {
    await render(); await setInput("lowStockThreshold", "12"); await save();
    await act(async () => h.callbacks.onError());
    expect(host.querySelector<HTMLInputElement>("#notification-lowStockThreshold")?.value).toBe("12");
    h.query.data = { lowStockThreshold: 999, installmentOverdueDays: 1, debtOverdueDays: 1 };
    await act(async () => root!.render(createElement(NotificationPreferences, { onDirtyChange: dirty })));
    expect(host.querySelector<HTMLInputElement>("#notification-lowStockThreshold")?.value).toBe("12");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("بقيت مسودتك");
  });
  it("does not display stale/default thresholds as loaded when preference query failed", async () => {
    h.query.isError = true; await render();
    expect(host.querySelector('input[type="number"]')).toBeNull(); expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(h.mutation.mutate).not.toHaveBeenCalled();
  });
  it.each(["ar", "en", "ckb"])("keeps accessible localized threshold fields and direction in %s", async locale => {
    h.locale = locale; await render();
    expect(host.firstElementChild?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(host.querySelectorAll('input[type="number"]')).toHaveLength(3);
    expect(host.querySelector('label[for="notification-debtOverdueDays"]')?.textContent).toBe(locale === "ckb" ? "ڕۆژەکانی دواخستنی قەرز" : locale === "en" ? "Debt overdue days" : "أيام تأخير الدين");
    if (locale === "ckb") expect(host.textContent).toContain("داخستنی کۆتایی نییە");
  });
  it("locks all policy inputs while save is pending", async () => {
    h.mutation.isPending = true; await render(); expect(host.querySelector("fieldset")?.disabled).toBe(true);
    expect([...host.querySelectorAll('button[role="switch"]')].every(button => (button as HTMLButtonElement).disabled)).toBe(true);
  });
});
