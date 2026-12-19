/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateClaimForm, WarrantyClaimDecisionReview } from "@/pages/Warranties";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

const claim = {
  id: "synthetic-claim-v8",
  claimNumber: "SYNTHETIC-V8-001",
  problemDescription: "وصف صناعي طويل للمشكلة\nالسطر الثاني يجب أن يبقى كاملاً قبل اتخاذ القرار.",
  warranty: { customerName: "عميل صناعي", deviceName: "جهاز صناعي" },
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function render(node: React.ReactNode, language: "ar" | "en" = "ar") {
  localStorage.setItem("milon-workspace-locale", language);
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, node)));
}
async function click(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  container = undefined;
  root = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Workspace v8 Warranties focused UI semantics", () => {
  it("keeps rejection review open and complete after failure, with the unchanged rejection payload", async () => {
    const request = deferred();
    const onSubmit = vi.fn(() => request.promise);
    const onClose = vi.fn();
    await render(createElement(WarrantyClaimDecisionReview, { claim, decision: "rejected", onSubmit, onClose }));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(claim.problemDescription);
    await click("تأكيد القرار");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ id: claim.id, decision: "rejected", status: "closed", decisionReason: "خارج نطاق الضمان" });
    expect(onClose).not.toHaveBeenCalled();
    expect([...document.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.textContent === "تراجع" || button.textContent === "جارٍ اعتماد القرار...").every(button => button.disabled)).toBe(true);
    await act(async () => request.reject(new Error("رفض صناعي: لا تغيير في السجل")));
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("رفض صناعي: لا تغيير في السجل");
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(claim.problemDescription);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("closes approval only after the response and keeps English review direction and payload", async () => {
    const request = deferred();
    const onSubmit = vi.fn(() => request.promise);
    const onClose = vi.fn();
    await render(createElement(WarrantyClaimDecisionReview, { claim, decision: "approved", onSubmit, onClose }), "en");
    expect(document.querySelector('[role="dialog"]')?.getAttribute("dir")).toBe("ltr");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Approval automatically creates a maintenance request");
    await click("Confirm decision");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ id: claim.id, decision: "approved" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => request.resolve({ maintenanceId: "synthetic-maintenance" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("links local claim fields and retains draft/error through the pending and rejected save states", async () => {
    const onSubmit = vi.fn();
    const form = (pending: boolean, errorMessage?: string) => createElement(CreateClaimForm, { warrantyId: "synthetic-warranty", onSubmit, isLoading: pending, errorMessage });
    await render(form(false));
    const textarea = document.querySelector<HTMLTextAreaElement>("#warranty-claim-problem")!;
    expect(document.querySelector('label[for="warranty-claim-problem"]')).not.toBeNull();
    expect(document.querySelector('label[for="warranty-claim-technician"]')).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, claim.problemDescription);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ warrantyId: "synthetic-warranty", problemDescription: claim.problemDescription, problemCategory: "screen", technicianName: undefined });
    await render(form(true));
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await render(form(false, "رفض حفظ صناعي"));
    expect(document.querySelector<HTMLTextAreaElement>("#warranty-claim-problem")?.value).toBe(claim.problemDescription);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("رفض حفظ صناعي");
  });
});
