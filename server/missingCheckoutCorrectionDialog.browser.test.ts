/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  invalidates: { attendance: vi.fn(async () => undefined), payroll: vi.fn(async () => undefined), overview: vi.fn(async () => undefined) },
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({
    hr: { attendance: { invalidate: mocks.invalidates.attendance }, payroll: { invalidate: mocks.invalidates.payroll } },
    attendance: { admin: { overview: { invalidate: mocks.invalidates.overview } } },
  }),
  attendance: { admin: { correctMissingCheckout: { useMutation: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }) } } },
} }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { MissingCheckoutCorrectionDialog, type MissingCheckoutCorrectionTarget } from "@/components/hr/MissingCheckoutCorrectionDialog";

let root: Root;
let host: HTMLDivElement;
const target: MissingCheckoutCorrectionTarget = { employeeId: "employee-a", employeeName: "موظف اختبار", date: "2026-10-20", checkInTime: "09:00" };

function setInput(selector: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  expect(input).toBeTruthy();
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(input, value);
  input?.dispatchEvent(new Event("input", { bubbles: true }));
  input?.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mocks.mutateAsync.mockReset();
  mocks.toast.success.mockClear(); mocks.toast.error.mockClear();
  Object.values(mocks.invalidates).forEach((fn) => fn.mockClear());
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("حوار اعتماد الانصراف المفقود", () => {
  it("does not submit an incomplete correction and keeps the raw-punch warning explicit", async () => {
    await act(async () => root.render(createElement(MissingCheckoutCorrectionDialog, { target, onClose: vi.fn(), onCorrected: vi.fn() })));
    expect(document.body.textContent).toContain("ليس بصمة خروج متحققة");

    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("اعتماد التصحيح"))?.click(); });
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith("أدخل وقت الانصراف بصيغة 24 ساعة HH:MM");
  });

  it("submits only the approved overlay data and invalidates attendance, payroll, and overview after success", async () => {
    mocks.mutateAsync.mockResolvedValueOnce({ id: "correction-a" });
    const close = vi.fn();
    const corrected = vi.fn(async () => undefined);
    await act(async () => root.render(createElement(MissingCheckoutCorrectionDialog, { target, onClose: close, onCorrected: corrected })));
    await act(async () => { setInput("#missing-checkout-time", "17:15"); setInput("#missing-checkout-reason", "عطل موثق في جهاز البصمة"); });

    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("اعتماد التصحيح"))?.click(); await Promise.resolve(); });
    expect(mocks.mutateAsync).toHaveBeenCalledWith({ employeeId: "employee-a", date: "2026-10-20", checkoutDate: "2026-10-20", checkOutTime: "17:15", reason: "عطل موثق في جهاز البصمة" });
    expect(mocks.invalidates.attendance).toHaveBeenCalledTimes(1);
    expect(mocks.invalidates.payroll).toHaveBeenCalledTimes(1);
    expect(mocks.invalidates.overview).toHaveBeenCalledTimes(1);
    expect(corrected).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not close a newer target from an older successful response", async () => {
    let resolveRequest: (() => void) | undefined;
    mocks.mutateAsync.mockImplementationOnce(() => new Promise((resolve) => { resolveRequest = () => resolve({ id: "correction-a" }); }));
    const close = vi.fn();
    const corrected = vi.fn(async () => undefined);
    await act(async () => root.render(createElement(MissingCheckoutCorrectionDialog, { target, onClose: close, onCorrected: corrected })));
    await act(async () => { setInput("#missing-checkout-time", "17:15"); setInput("#missing-checkout-reason", "عطل موثق"); });
    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("اعتماد التصحيح"))?.click(); });

    const newer = { ...target, date: "2026-10-19" };
    await act(async () => root.render(createElement(MissingCheckoutCorrectionDialog, { target: newer, onClose: close, onCorrected: corrected })));
    await act(async () => { resolveRequest?.(); });
    expect(close).not.toHaveBeenCalled();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});
