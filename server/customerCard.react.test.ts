/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ detailPhone: "07712345678" as string | null, invalidated: vi.fn(), unlinked: false, target: null as any, historyCalls: [] as any[], error: false, manage: false, returned: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ CustomerProfileEditor: () => null }));
vi.mock("@/components/sales/pos/CustomerRecord", () => ({ CustomerRecord: (props: any) => { state.target = props; return React.createElement("button", { onClick: props.onClose }, "Close original record"); } }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ customerView: { summary: { invalidate: state.invalidated }, invoices: { invalidate: state.invalidated }, balance: { invalidate: state.invalidated } }, customerDirectory: { detail: { invalidate: state.invalidated } } }),
  customerDirectory: { detail: { useQuery: () => ({ data: { id: "p-a", phone: state.detailPhone, note: "Verified note", canEdit: true }, isError: false }) } },
  customerView: {
    summary: { useQuery: () => ({ isError: state.error, isPlaceholderData: false, data: { id: "p-a", possibleUnlinkedDebt: state.unlinked, invoices: 1, lastSale: "2026-12-01", debts: [{ currency: "IQD", direction: "receivable", remaining: "125000" }], installments: [], loyalty: null,
      permissions: { salesView: true, debtsView: true, debtsManage: state.manage, installmentsView: true, installmentsManage: false, maintenanceView: true, loyaltyView: false, statement: false },
      debtAccounts: [{ id: "debt-real-id", direction: "receivable", currency: "IQD", remaining: "125000" }], contracts: [] } }) },
    invoices: { useQuery: (input: any, opts: any) => { state.historyCalls.push({ input, opts }); return { isError: false, isFetching: false, isPlaceholderData: false, refetch: vi.fn(), data: { id: "p-a", invoices: [{ id: "sale-real-id", number: "INV-DISPLAY", date: "2026-12-01", status: "posted" }], items: [{ id: "line-a", saleId: "sale-real-id", name: "Phone", quantity: 1, returnedQuantity: 1, imei: "123456789012345" }], warranties: [{ id: "warranty-real-id", saleId: "sale-real-id", device: "Phone", status: "voided", expiry: "2026-12-15" }], repairs: [], exchanges: [], hasMore: false, truncated: false } }; } },
  },
} }));
const { CustomerCard } = await import("../client/src/components/sales/pos/CustomerCard");
let root: Root; let host: HTMLElement; let props: any;
const button = (label: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === label)!;
const click = async (label: string) => { await act(async () => button(label).click()); };
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; state.detailPhone = "07712345678"; state.error = false; state.manage = false; state.unlinked = false; state.target = null; state.historyCalls.length = 0; state.invalidated.mockClear(); state.returned.mockClear(); state.invalidated.mockResolvedValue(undefined);
  window.addEventListener("xm:customer-return", state.returned); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { profile: { id: "p-a", name: "Customer A", phone: "07712345678", publicCode: "CUST-0001", note: "" }, disabled: false, onChange: vi.fn(), onSaved: vi.fn(), onOpenChange: vi.fn() };
  await act(async () => root.render(React.createElement(CustomerCard, props)));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); window.removeEventListener("xm:customer-return", state.returned); });
describe("compact selected profile card", () => {
  it("honours a removed phone in the latest matching profile without reusing the old snapshot", async () => {
    state.detailPhone = null;
    await click("View profile F7");
    const contact = document.querySelector(".xm-customer-drawer-title .xm-customer-subline");
    expect(contact?.textContent).toContain("No phone");
    expect(contact?.textContent).not.toContain(props.profile.phone);
    expect(contact?.textContent).toContain(props.profile.publicCode);
  });
  it("opens from a debt without showing cashier controls and warns that the similar legacy debt is separate", async () => {
    state.unlinked = true;
    await act(async () => root.render(React.createElement(CustomerCard, { ...props, key: "drawer", drawerOnly: true })));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("An unlinked open debt");
    expect(button("View profile F7")).toBeUndefined();
    await click("Back");
    expect(props.onOpenChange).toHaveBeenLastCalledWith(false);
  });
  it("fetches invoice history only on request and exposes exactly two tabs", async () => {
    expect(state.historyCalls.at(-1).opts.enabled).toBe(false); await click("View profile F7");
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(2); expect(state.historyCalls.at(-1).opts.enabled).toBe(false);
    await act(async () => document.querySelector('[role="tab"][data-state="inactive"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    expect(state.historyCalls.at(-1).opts.enabled).toBe(true);
  });
  it("opens invoice with sales.id, warranty with warranties.id and refreshes every read on return", async () => {
    await click("View profile F7"); await act(async () => document.querySelector('[role="tab"][data-state="inactive"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    await click("View invoice"); expect(state.target).toMatchObject({ kind: "invoice", id: "sale-real-id" }); expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click("Close original record"); expect(state.invalidated).toHaveBeenCalledTimes(4); expect(state.returned).toHaveBeenCalledOnce();
    await click("Warranty"); expect(state.target).toMatchObject({ kind: "warranty", id: "warranty-real-id" });
  });
  it("does not offer payment without manage permission and opens the exact debt account", async () => {
    await click("View profile F7"); expect(button("Payment")).toBeUndefined(); await click("Open"); expect(state.target).toMatchObject({ kind: "debt", id: "debt-real-id" });
  });
  it("authorized payment passes the exact account ID to the original payment action", async () => {
    state.manage = true; await act(async () => root.render(React.createElement(CustomerCard, props)));
    await click("View profile F7"); await click("Payment"); expect(state.target).toMatchObject({ kind: "debt", id: "debt-real-id", payment: true });
  });
  it("opens the selected profile event only when the POS is unlocked", async () => {
    await act(async () => window.dispatchEvent(new CustomEvent("xm:customer-profile")));
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(2); expect(props.onOpenChange).toHaveBeenLastCalledWith(true);
    await click("Back"); props.disabled = true; await act(async () => root.render(React.createElement(CustomerCard, props)));
    await act(async () => window.dispatchEvent(new CustomEvent("xm:customer-profile")));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("failed summaries never display stale financial amounts as verified", async () => {
    state.error = true; await act(async () => root.render(React.createElement(CustomerCard, props)));
    expect(host.textContent).not.toContain("125,000"); expect(host.textContent).toContain("Unavailable");
    await click("View profile F7"); expect(document.body.textContent).toContain("A missing balance is not zero");
  });
});
