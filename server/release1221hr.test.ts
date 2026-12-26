/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  attendance: vi.fn(),
  payroll: vi.fn(),
  overview: vi.fn(),
  corrected: vi.fn(),
  close: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: mocks.success, warning: mocks.warning, error: mocks.error } }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      hr: { attendance: { invalidate: mocks.attendance }, payroll: { invalidate: mocks.payroll } },
      attendance: { admin: { overview: { invalidate: mocks.overview } } },
    }),
    attendance: { admin: { correctMissingCheckout: {
      useMutation: (options: { onError: (error: Error) => void }) => ({
        isPending: false,
        mutateAsync: async (input: unknown) => {
          try { return await mocks.mutate(input); }
          catch (error) { options.onError(error as Error); throw error; }
        },
      }),
    } } },
  },
}));

import { MissingCheckoutCorrectionDialog, type MissingCheckoutCorrectionTarget } from "@/components/hr/MissingCheckoutCorrectionDialog";
import { DisplayLocaleContext } from "@/lib/displayCopy";

type Locale = "ar" | "en" | "ckb";
const target: MissingCheckoutCorrectionTarget = {
  employeeId: "hr-release-lab", employeeName: "موظف مختبر", date: "2026-12-19", checkInTime: "09:00",
};
let root: Root;
let host: HTMLDivElement;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  mocks.mutate.mockResolvedValue({ id: "saved-correction", syncPending: false });
  for (const refresh of [mocks.attendance, mocks.payroll, mocks.overview, mocks.corrected]) refresh.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(currentTarget = target, locale: Locale = "ar") {
  await act(async () => root.render(createElement(DisplayLocaleContext.Provider, { value: locale },
    createElement(MissingCheckoutCorrectionDialog, { target: currentTarget, onClose: mocks.close, onCorrected: mocks.corrected }),
  )));
}

async function fill(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  expect(input).not.toBeNull();
  await act(async () => {
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function ready(locale: Locale = "ar") {
  await render(target, locale);
  await fill("#missing-checkout-time", "17:00");
  await fill("#missing-checkout-reason", "  عطل موثق في الجهاز  ");
}

function submitButton() {
  return document.querySelector<HTMLButtonElement>("[data-missing-checkout-submit]")!;
}
const submit = () => act(async () => submitButton().click());

describe("release 1221 — saved checkout correction versus secondary refresh", () => {
  it("announces confirmed save before refresh and submits the trimmed immutable overlay once", async () => {
    const refresh = deferred<void>();
    mocks.attendance.mockReturnValue(refresh.promise);
    await ready();
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({ employeeId: target.employeeId, date: target.date, checkoutDate: target.date, checkOutTime: "17:00", reason: "عطل موثق في الجهاز" });
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledWith("تم اعتماد تصحيح الانصراف كسجل إداري منفصل");
    expect(mocks.close).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(true);
    expect(document.querySelector<HTMLInputElement>("#missing-checkout-time")!.disabled).toBe(true);
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    await act(async () => refresh.resolve());
    expect(mocks.corrected).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it.each([
    ["ar", "قيد المزامنة", "لا تعِد اعتماد التصحيح"],
    ["en", "still syncing", "do not submit the correction again"],
    ["ckb", "هاوکاتکردندایە", "دووبارە مەکەرەوە"],
  ] as const)("honors server syncPending in %s without claiming fully synchronized success", async (locale, pendingText, noRetryText) => {
    mocks.mutate.mockResolvedValue({ id: "saved-correction", syncPending: true });
    await ready(locale);
    await submit();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.warning).toHaveBeenCalledTimes(1);
    expect(mocks.warning.mock.calls[0][0]).toContain(pendingText);
    expect(mocks.warning.mock.calls[0][0]).toContain(noRetryText);
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.corrected).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("keeps save successful when a cache refresh rejects and still attempts every other refresh", async () => {
    mocks.attendance.mockRejectedValue(new Error("synthetic read failure"));
    await ready();
    await submit();
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.payroll).toHaveBeenCalledTimes(1);
    expect(mocks.overview).toHaveBeenCalledTimes(1);
    expect(mocks.corrected).toHaveBeenCalledTimes(1);
    for (const invalidate of [mocks.attendance, mocks.payroll, mocks.overview]) {
      expect(invalidate).toHaveBeenCalledWith(undefined, undefined, { throwOnError: true });
    }
    expect(mocks.warning).toHaveBeenCalledTimes(1);
    expect(mocks.warning).toHaveBeenCalledWith("تصحيح الانصراف محفوظ، لكن تعذر تحديث العرض. حدّث النتائج لاحقاً؛ لا تعِد اعتماد التصحيح.");
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(submitButton().disabled).toBe(true);
  });

  it("separates a synchronous invalidation error from saving and still refreshes the parent", async () => {
    mocks.overview.mockImplementation(() => { throw new Error("synthetic synchronous refresh failure"); });
    await ready();
    await submit();
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.corrected).toHaveBeenCalledTimes(1);
    expect(mocks.warning).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("does not unlock a saved correction when the parent replaces the same target object", async () => {
    await ready();
    await submit();
    await render({ ...target, employeeName: "اسم محدّث" });
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().textContent).toContain("التصحيح محفوظ");
    expect(document.querySelector<HTMLTextAreaElement>("#missing-checkout-reason")!.value).toContain("عطل موثق");
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("keeps required reason validation and permits only the next-day night-shift date", async () => {
    await render();
    await fill("#missing-checkout-time", "01:00");
    await submit();
    expect(mocks.error).toHaveBeenCalledWith("اكتب سبب اعتماد الانصراف");
    expect(mocks.mutate).not.toHaveBeenCalled();
    await fill("#missing-checkout-reason", "وردية ليلية موثقة");
    await fill("#missing-checkout-date", "2026-12-21");
    await submit();
    expect(mocks.error).toHaveBeenCalledWith("تاريخ الانصراف يجب أن يكون نفس يوم العمل أو اليوم التالي فقط");
    expect(mocks.mutate).not.toHaveBeenCalled();
    await fill("#missing-checkout-date", "2026-12-20");
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).toHaveBeenCalledWith({ employeeId: target.employeeId, date: target.date, checkoutDate: "2026-12-20", checkOutTime: "01:00", reason: "وردية ليلية موثقة" });
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });

  it.each(["ar", "en", "ckb"] as const)("reports saved plus parent-refresh failure in %s, not a failed correction", async (locale) => {
    mocks.corrected.mockRejectedValue(new Error("synthetic list refresh failure"));
    await ready(locale);
    await submit();
    const expected = { ar: "تصحيح الانصراف محفوظ، لكن تعذر تحديث العرض", en: "Checkout correction saved, but the view could not refresh", ckb: "ڕاستکردنەوەی دەرچوون پاشەکەوت کرا، بەڵام پیشاندانەکە نوێ نەکرایەوە" };
    expect(mocks.success).toHaveBeenCalledTimes(1);
    expect(mocks.warning.mock.calls[0][0]).toContain(expected[locale]);
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledTimes(1);
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("reports both pending server sync and failed display refresh as saved without retrying the write", async () => {
    mocks.mutate.mockResolvedValue({ id: "saved-correction", syncPending: true });
    mocks.corrected.mockRejectedValue(new Error("synthetic offline refresh"));
    await ready();
    await submit();
    expect(mocks.warning).toHaveBeenCalledTimes(2);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledTimes(1);
    await submit();
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("does not announce success before the server confirms and blocks rapid duplicate clicks", async () => {
    const write = deferred<{ syncPending: boolean }>();
    mocks.mutate.mockReturnValue(write.promise);
    await ready();
    await act(async () => { submitButton().click(); submitButton().click(); });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.attendance).not.toHaveBeenCalled();
    await act(async () => write.resolve({ syncPending: false }));
    expect(mocks.success).toHaveBeenCalledTimes(1);
  });

  it("retains an unsaved form after mutation rejection without issuing read refreshes or success", async () => {
    mocks.mutate.mockRejectedValueOnce(new Error("synthetic permission refusal"));
    await ready();
    await submit();
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(mocks.error).toHaveBeenCalledWith("synthetic permission refusal");
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.attendance).not.toHaveBeenCalled();
    expect(mocks.corrected).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(false);
    expect(document.querySelector<HTMLTextAreaElement>("#missing-checkout-reason")!.value).toContain("عطل موثق");
  });

  it("does not announce or close a new correction target when an older write resolves", async () => {
    const write = deferred<{ syncPending: boolean }>();
    mocks.mutate.mockReturnValueOnce(write.promise);
    await ready();
    await submit();
    await render({ ...target, date: "2026-12-18" });
    await act(async () => write.resolve({ syncPending: true }));
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.corrected).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLInputElement>("#missing-checkout-date")!.value).toBe("2026-12-18");
    expect(submitButton().disabled).toBe(false);
  });

  it("does not close a newer target or publish an old refresh warning after target replacement", async () => {
    const refresh = deferred<void>();
    mocks.corrected.mockReturnValueOnce(refresh.promise);
    await ready();
    await submit();
    expect(mocks.success).toHaveBeenCalledTimes(1);
    await render({ ...target, date: "2026-12-18" });
    await act(async () => refresh.reject(new Error("old target read failure")));
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(submitButton().disabled).toBe(false);
  });
});
