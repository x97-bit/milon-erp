import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { JSDOM } from "jsdom";
const h = vi.hoisted(() => ({ query: {} as any, grants: {} as any, customer: {} as any, financial: {} as any, mutation: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { externalMaintenance: {
  cancellationParts: { useQuery: () => h.query }, financialHistory: { useQuery: () => h.financial }, customerPaymentHistory: { useQuery: () => h.customer },
  ...Object.fromEntries(["servicePayment", "recordTechnicianObligation", "settleTechnician", "reverseTechnicianPayment", "returnUnrepairedDevice"].map(key => [key, { useMutation: () => ({ isPending: false, mutateAsync: h.mutation }) }])),
} } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (arabic: string, english: string) => english }) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: h.grants }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({ settings: {} }) }));
vi.mock("@/utils/maintenanceInvoiceTemplates", () => ({ generateMaintenancePaymentReceipt: () => "document" }));
vi.mock("sonner", () => ({ toast: { error: h.error, success: vi.fn() } }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/label", () => ({ Label: (props: any) => createElement("label", props) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ size, variant, ...props }: any) => createElement("button", props) }));
import { MaintenanceCancellationParts, useCancellationPartConfirmation } from "../client/src/components/maintenance/MaintenanceCancellationParts";
import { MaintenanceFinancialPanel } from "../client/src/components/maintenance/MaintenanceFinancialPanel";
let dom: JSDOM, root: Root, host: HTMLDivElement;
beforeEach(async () => {
  vi.clearAllMocks(); dom = new JSDOM("<!doctype html><html><body></body></html>");
  vi.stubGlobal("window", dom.window); vi.stubGlobal("document", dom.window.document); vi.stubGlobal("HTMLElement", dom.window.HTMLElement); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { createRoot } = await import("react-dom/client");
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  h.query = { isSuccess: true, isFetching: false, isError: false, data: [{ partId: "part-a", partName: "Screen", quantity: 2 }] };
  h.grants = { maintenanceFinancialDelivery: true, maintenancePrice: false };
  h.customer = { isError: false, isFetching: false, data: { custody: "held", netServiceDepositIqd: 0, events: [] }, refetch: vi.fn() }; h.financial = {};
});
afterEach(async () => { await act(async () => root.unmount()); dom.window.close(); vi.unstubAllGlobals(); });
function Harness({ id }: { id: string | null }) {
  const review = useCancellationPartConfirmation(id);
  return createElement("div", {}, createElement(MaintenanceCancellationParts, { review }), createElement("button", { id: "cancel", disabled: !review.ready }, "Confirm"));
}
async function render(node: React.ReactNode) { await act(async () => root.render(node)); }
const cancelButton = () => host.querySelector<HTMLButtonElement>("#cancel")!;
const selectRelease = async () => {
  const select = host.querySelector<HTMLSelectElement>("select")!;
  await act(async () => { select.value = "release"; select.dispatchEvent(new window.Event("change", { bubbles: true })); });
};
describe("XM-08-12 physical return UI (local DOM, no browser or network)", () => {
  it("never pre-confirms a consumed part; acknowledgement and document are both required", async () => {
    await render(createElement(Harness, { id: "repair-a" })); expect(cancelButton().disabled).toBe(true);
    expect(host.textContent).toContain("Damaged parts or parts remaining in the device are not stock returns");
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => checkbox.click()); expect(cancelButton().disabled).toBe(true);
    const reference = host.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(reference, "signed-return-a"); reference.dispatchEvent(new window.Event("input", { bubbles: true })); reference.dispatchEvent(new window.Event("change", { bubbles: true })); });
    expect(cancelButton().disabled).toBe(false);
    await act(async () => checkbox.click()); expect(cancelButton().disabled).toBe(true);
  });
  it("fails closed when part history errors or is refetching", async () => {
    h.query = { ...h.query, isSuccess: false, isError: true }; await render(createElement(Harness, { id: "repair-a" })); expect(cancelButton().disabled).toBe(true); expect(host.querySelector('[role="alert"]')).not.toBeNull();
    h.query = { ...h.query, isSuccess: true, isError: false, isFetching: true }; await render(createElement(Harness, { id: "repair-a" })); expect(cancelButton().disabled).toBe(true);
  });
  it("a successful empty part history permits no-parts cancellation without invented stock", async () => {
    h.query.data = []; await render(createElement(Harness, { id: "repair-a" })); expect(cancelButton().disabled).toBe(false);
  });
  it.each(["missing", "released", "deposit", "error", "fetching"])("does not submit unrepaired custody when history is %s", async kind => {
    if (kind === "missing") h.customer.data = undefined;
    if (kind === "released") h.customer.data.custody = "released";
    if (kind === "deposit") h.customer.data.netServiceDepositIqd = 8000;
    if (kind === "error") h.customer.isError = true;
    if (kind === "fetching") h.customer.isFetching = true;
    await render(createElement(MaintenanceFinancialPanel, { id: "repair-a", status: "cancelled" })); await selectRelease();
    expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    await act(async () => host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    expect(h.mutation).not.toHaveBeenCalled(); expect(host.textContent).toContain("optional charges require an explicit business policy");
  });
});
