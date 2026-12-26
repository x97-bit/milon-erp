/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WarrantyClaimDecisionReview } from "@/pages/Warranties";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { loadSorani } from "@/lib/sorani";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const claim = { id: "synthetic-claim", claimNumber: "SYN-001", problemDescription: "عطل صناعي", warranty: { customerName: "عميل", deviceName: "جهاز" } };
async function mount(onSubmit: any, onClose: any, language: string) {
  if (language === "ckb") await loadSorani();
  localStorage.setItem("milon-workspace-locale", language);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, createElement(WarrantyClaimDecisionReview, { claim, decision: "rejected", onSubmit, onClose }))));
}
async function input(value: string) {
  const textarea = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function confirm() {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
  const button = buttons.find(b => b.textContent === "تأكيد القرار" || b.textContent === "Confirm decision") || buttons.filter(b => !b.getAttribute("aria-label")).at(-2);
  expect(button).toBeDefined(); await act(async () => button!.click());
}
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false; Element.prototype.setPointerCapture ??= () => undefined; Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount()); container?.remove(); root = undefined; container = undefined; localStorage.clear(); vi.unstubAllGlobals();
});
describe("rem24 warranty rejection UI", () => {
  it.each([["ar", "rtl"], ["en", "ltr"], ["ckb", "rtl"]])("retains documented reason, waiting and failure in %s", async (language, dir) => {
    let reject!: (error: Error) => void;
    const onSubmit = vi.fn(() => new Promise((_resolve, no) => { reject = no; })); const onClose = vi.fn();
    await mount(onSubmit, onClose, language);
    expect(document.querySelector('[role="dialog"]')?.getAttribute("dir")).toBe(dir);
    await input("خارج المدة: كسر الشاشة موثق"); await confirm();
    expect(onSubmit).toHaveBeenCalledWith({ id: claim.id, decision: "rejected", status: "closed", decisionReason: "خارج المدة: كسر الشاشة موثق" });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLTextAreaElement>("textarea")?.disabled).toBe(true);
    await act(async () => reject(new Error("تعذر التأكيد الصناعي")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("تعذر التأكيد الصناعي");
    expect(document.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("خارج المدة: كسر الشاشة موثق");
    expect(onClose).not.toHaveBeenCalled();
  });
  it("does not submit a blank reason and closes only after an acknowledged success", async () => {
    const onSubmit = vi.fn(async () => ({ success: true })); const onClose = vi.fn();
    await mount(onSubmit, onClose, "ar"); await input("  "); await confirm();
    expect(onSubmit).not.toHaveBeenCalled(); expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await input("سبب رفض موثق"); await confirm();
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(onClose).toHaveBeenCalledTimes(1);
  });
});
