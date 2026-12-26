/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const lab = vi.hoisted(() => ({ allowed: true, mutate: vi.fn(), committed: vi.fn() }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { purchasesManage: lab.allowed } }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
vi.mock("@/lib/trpc", () => ({ trpc: { supplierPayments: { void: { useMutation: () => ({ mutateAsync: lab.mutate }) } } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
import { SupplierPaymentReversal } from "../client/src/components/purchases/SupplierPaymentReversal";
let root: Root, container: HTMLDivElement;
const source = { id: "synthetic-payment", amountOriginal: "500000", paymentCurrency: "IQD", cashTransactionId: "cash-original" };
const button = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent === text)!;
async function input(id: string, value: string) { await act(async () => {
  const node = document.getElementById(id)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
  node.dispatchEvent(new Event("input", { bubbles: true }));
}); }
async function render(payment: any = source) { await act(async () => root.render(createElement(SupplierPaymentReversal, { payment, onCommitted: lab.committed }))); }
async function open() { await act(async () => button("Reverse payment").click()); }
async function confirm() { await act(async () => button("Confirm reversal").click()); }
beforeEach(() => {
  lab.allowed = true; lab.mutate.mockReset(); lab.committed.mockReset();
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.hasPointerCapture ??= () => false; Element.prototype.setPointerCapture ??= () => undefined; Element.prototype.releasePointerCapture ??= () => undefined;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("supplier payment reversal UI uses its dedicated server operation", () => {
  it("is absent without purchasesManage or for a previously reversed payment", async () => {
    lab.allowed = false; await render(); expect(container.textContent).toBe("");
    lab.allowed = true; await render({ ...source, reversal: { id: "existing" } }); expect(container.textContent).toBe(""); expect(lab.mutate).not.toHaveBeenCalled();
  });
  it("requires a reason and shows exact amount, source reference and cash effect", async () => {
    await render(); await open(); expect(document.body.textContent).toContain("500,000 IQD"); expect(document.body.textContent).toContain(source.id);
    expect(document.body.textContent).toContain("Records cash entering the open till"); expect(button("Confirm reversal").disabled).toBe(true);
    await input(`supplier-reversal-reason-${source.id}`, " ab "); expect(button("Confirm reversal").disabled).toBe(true);
    await input(`supplier-reversal-reason-${source.id}`, "  erroneous payment  "); expect(button("Confirm reversal").disabled).toBe(false);
  });
  it("guards double tap while pending and commits only once after the server response", async () => {
    let finish!: (value: unknown) => void; lab.mutate.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await render(); await open(); await input(`supplier-reversal-reason-${source.id}`, "duplicate entry");
    await act(async () => { button("Confirm reversal").click(); button("Confirm reversal").click(); });
    expect(lab.mutate).toHaveBeenCalledTimes(1); expect(lab.committed).not.toHaveBeenCalled(); expect(button("Cancel").disabled).toBe(true);
    await act(async () => finish({ success: true })); expect(lab.committed).toHaveBeenCalledTimes(1); expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(lab.mutate.mock.calls[0][0]).toMatchObject({ id: source.id, reason: "duplicate entry", requestId: expect.any(String), reversalDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
  });
  it("retries an unknown result using precisely the same immutable input and key", async () => {
    lab.mutate.mockRejectedValueOnce(new Error("synthetic lost response")).mockResolvedValueOnce({ success: true });
    await render(); await open(); await input(`supplier-reversal-reason-${source.id}`, "duplicate entry"); await confirm();
    expect(document.body.textContent).toContain("Outcome unconfirmed"); expect((document.getElementById(`supplier-reversal-reason-${source.id}`) as HTMLInputElement).disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    await act(async () => button("Confirm same request result").click());
    expect(lab.mutate).toHaveBeenCalledTimes(2); expect(lab.mutate.mock.calls[1][0]).toEqual(lab.mutate.mock.calls[0][0]); expect(lab.committed).toHaveBeenCalledOnce();
  });
  it.each(["BAD_REQUEST", "PRECONDITION_FAILED"])("keeps a %s reason/period/till rejection inline without claiming commit", async code => {
    lab.mutate.mockRejectedValue(Object.assign(new Error("synthetic rejection"), { data: { code } }));
    await render({ ...source, cashTransactionId: null }); await open(); expect(document.body.textContent).toContain("without till cash");
    await input(`supplier-reversal-reason-${source.id}`, "duplicate entry"); await confirm();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("synthetic rejection"); expect(lab.committed).not.toHaveBeenCalled(); expect(button("Cancel").disabled).toBe(false);
  });
  it("does not execute after permission is withdrawn while the confirmation is open", async () => {
    await render(); await open(); await input(`supplier-reversal-reason-${source.id}`, "duplicate entry"); lab.allowed = false; await render();
    expect(lab.mutate).not.toHaveBeenCalled(); expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});
