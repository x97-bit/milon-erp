/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ locale: "en", allowed: true, debtAllowed: true, serverDebtAllowed: true,
  summaryError: false, summaryId: "p-a", repairError: false, placeholder: false, wrongId: false, wrongPage: false, wrongFilter: false,
  fetching: false, empty: false, target: null as any, calls: [] as any[], invoiceCalls: [] as any[], invalidate: vi.fn(), refetch: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, isRtl: state.locale !== "en", text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, isLoading: false, isError: false, permissions: {} }) }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({ CustomerProfileEditor: () => null }));
vi.mock("@/components/sales/pos/CustomerRecord", async importOriginal => {
  const actual = await importOriginal<typeof import("../client/src/components/sales/pos/CustomerRecord")>();
  return { ...actual, CustomerRecord: (props: any) => { state.target = props; return React.createElement("button", { onClick: props.onClose }, "Close original record"); } };
});
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ customerView: { summary: { invalidate: state.invalidate }, invoices: { invalidate: state.invalidate }, balance: { invalidate: state.invalidate }, repairs: { invalidate: state.invalidate } }, customerDirectory: { detail: { invalidate: state.invalidate } } }),
  customerDirectory: { detail: { useQuery: () => ({ data: { id: "p-a", canEdit: false, note: "" }, isError: false }) } },
  customerView: {
    summary: { useQuery: () => ({ isError: state.summaryError, isPlaceholderData: false, data: { id: state.summaryId, invoices: 1, debts: [{ currency: "IQD", direction: "receivable", remaining: "125000" }], installments: [], loyalty: null,
      permissions: { salesView: true, debtsView: state.debtAllowed, debtsManage: false, installmentsView: true, installmentsManage: false, maintenanceView: state.allowed, repairsView: state.allowed, loyaltyView: false, statement: false },
      debtAccounts: [{ id: "debt-real-id", direction: "receivable", currency: "IQD", remaining: "125000" }], contracts: [] } }) },
    invoices: { useQuery: (input: any, options: any) => { state.invoiceCalls.push({ input, options }); return { isError: false, isFetching: false, data: { id: "p-a", invoices: [], items: [], warranties: [], repairs: [], exchanges: [], hasMore: false } }; } },
    repairs: { useQuery: (input: any, options: any) => { state.calls.push({ input, options }); return { isError: state.repairError, isPlaceholderData: state.placeholder, isFetching: state.fetching, refetch: state.refetch, data: {
      id: state.wrongId ? "foreign-profile" : input.id, offset: state.wrongPage ? input.offset + 20 : input.offset, debtId: state.wrongFilter ? "foreign-debt" : input.debtId ?? null,
      permissions: { debtsView: state.serverDebtAllowed }, hasMore: input.offset === 0,
      repairs: state.empty ? [] : [{ id: "repair-real-id", reference: "repair-real-id", device: input.offset === 0 ? "Device A" : "Device B", date: "2026-12-01", status: "delivered", debt: { id: "debt-real-id", reference: "debt-real-id", status: "paid" },
        deviceImei: "SECRET-IMEI", identityDocuments: "SECRET-DOC", notes: "SECRET-NOTE", partsCost: 9999, chargeAmount: 9999, remaining: 9999 }],
    } }; } },
  },
} }));
const { CustomerCard } = await import("../client/src/components/sales/pos/CustomerCard");
let root: Root, host: HTMLElement, props: any;
const button = (label: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === label)!;
const click = async (label: string) => { const node = button(label); expect(node, `button ${label}`).toBeDefined(); await act(async () => node.click()); };
const select = async (label: string) => {
  const tab = [...document.querySelectorAll('[role="tab"]')].find(node => node.textContent === label)!;
  expect(tab).toBeDefined(); await act(async () => tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
};
const render = async () => { await act(async () => root.render(React.createElement(CustomerCard, props))); };
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(state, { locale: "en", allowed: true, debtAllowed: true, serverDebtAllowed: true, summaryError: false, summaryId: "p-a", repairError: false, placeholder: false, wrongId: false, wrongPage: false, wrongFilter: false, fetching: false, empty: false, target: null });
  state.calls.length = 0; state.invoiceCalls.length = 0; state.invalidate.mockReset().mockResolvedValue(undefined); state.refetch.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { profile: { id: "p-a", name: "Customer A", publicCode: "CUST-1", phone: "07700000000", note: "" }, disabled: false, onChange: vi.fn(), onSaved: vi.fn(), onOpenChange: vi.fn() };
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
describe("saved customer repairs tab", () => {
  it("does not make repair requests until selected and leaves existing invoice tab intact", async () => {
    expect(state.calls).toHaveLength(0); await click("View profile F7");
    expect(document.querySelectorAll('[role="tab"]')).toHaveLength(3); expect(state.calls).toHaveLength(0);
    await select("Invoices & devices"); expect(state.invoiceCalls.at(-1).options.enabled).toBe(true); expect(state.calls).toHaveLength(0);
    await select("Repairs"); expect(state.calls.at(-1).input).toEqual({ id: "p-a", offset: 0, debtId: undefined });
    expect(state.invoiceCalls.at(-1).options.enabled).toBe(false); expect(document.body.textContent).toContain("Device A");
    expect(state.calls.at(-1).options).toMatchObject({ gcTime: 0, staleTime: 0, placeholderData: undefined, retry: false });
  });
  it.each(["permission", "summary error", "foreign summary"])("hides the repairs tab and makes no requests with %s", async reason => {
    if (reason === "permission") state.allowed = false; else if (reason === "summary error") state.summaryError = true; else state.summaryId = "p-other";
    await render(); await click("View profile F7"); expect(button("Repairs")).toBeUndefined(); expect(state.calls).toHaveLength(0);
    expect(button("Linked repairs")).toBeUndefined();
  });
  it("paginates using offset with a bounded next button and keeps balance amounts out", async () => {
    await click("View profile F7"); await select("Repairs"); expect(button("Previous").disabled).toBe(true);
    await click("Next"); expect(state.calls.at(-1).input.offset).toBe(20); expect(document.body.textContent).toContain("Device B"); expect(button("Next").disabled).toBe(true);
    await click("Previous"); expect(state.calls.at(-1).input.offset).toBe(0); expect(document.body.textContent).toContain("Device A");
    for (const secret of ["SECRET-IMEI", "SECRET-DOC", "SECRET-NOTE", "9,999", "9999", "125,000"]) expect(document.querySelector('.xm-customer-repairs')!.textContent).not.toContain(secret);
    expect(document.body.textContent).toContain("No repair amount is added here.");
  });
  it("filters repairs by exact debt account and clearing returns to all repairs", async () => {
    await click("View profile F7"); await click("Linked repairs"); expect(state.calls.at(-1).input.debtId).toBe("debt-real-id");
    expect(document.querySelector('.xm-customer-repair-filter')!.textContent).toContain("debt-real-id");
    await click("Next"); expect(state.calls.at(-1).input.offset).toBe(20);
    await click("Show all repairs"); expect(state.calls.at(-1).input).toEqual({ id: "p-a", offset: 0, debtId: undefined });
  });
  it("opens the verified debt ID via the existing record path and refreshes on return", async () => {
    await click("View profile F7"); await select("Repairs"); await click("Open debt account");
    expect(state.target).toMatchObject({ kind: "debt", id: "debt-real-id" }); expect(state.target.payment).toBeUndefined();
    const calls = state.calls.length; await click("Close original record"); expect(state.invalidate).toHaveBeenCalledTimes(5); expect(state.calls.length).toBeGreaterThan(calls);
  });
  it.each(["client", "server"])("hides debt reference and actions without verified %s financial permission", async permission => {
    if (permission === "client") state.debtAllowed = false; else state.serverDebtAllowed = false;
    await render(); await click("View profile F7"); if (permission === "client") expect(button("Linked repairs")).toBeUndefined();
    await select("Repairs"); expect(button("Open debt account")).toBeUndefined();
    expect(document.querySelector('.xm-customer-repairs')!.textContent).not.toContain("debt-real-id"); expect(document.body.textContent).toContain("Device A");
  });
  it.each(["placeholder", "wrongId", "wrongPage", "wrongFilter"])("does not render cached repair rows when %s", async flag => {
    (state as any)[flag] = true; await click("View profile F7"); await select("Repairs");
    expect(document.body.textContent).toContain("Loading repairs…"); expect(document.body.textContent).not.toContain("Device A"); expect(button("Open debt account")).toBeUndefined();
  });
  it("shows retry on failed requests, not a misleading empty history", async () => {
    state.repairError = true; await click("View profile F7"); await select("Repairs"); expect(document.body.textContent).toContain("Repair history unavailable");
    expect(document.body.textContent).not.toContain("No explicitly linked repairs"); await click("Retry"); expect(state.refetch).toHaveBeenCalledOnce();
  });
  it("shows an honest empty state and disables pagination while fetching", async () => {
    state.empty = true; state.fetching = true; await click("View profile F7"); await select("Repairs");
    expect(document.body.textContent).toContain("No explicitly linked repairs for this profile"); expect(button("Next").disabled).toBe(true);
  });
  it("unmounts repair reads when tab permissions are revoked", async () => {
    await click("View profile F7"); await select("Repairs"); const count = state.calls.length;
    state.allowed = false; await render(); expect(state.calls).toHaveLength(count); expect(document.body.textContent).not.toContain("Device A"); expect(button("Repairs")).toBeUndefined();
  });
  it("does not mix histories when switching profiles", async () => {
    await click("View profile F7"); await select("Repairs"); const count = state.calls.length;
    props.profile = { ...props.profile, id: "p-b", name: "Customer B" }; await render();
    expect(state.calls).toHaveLength(count); expect(document.body.textContent).not.toContain("Device A"); expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it.each([
    ["ar", "عرض الملف F7", "الصيانة", "مسلّمة", "مسدد", "المرجع:"],
    ["ckb", "عرض الملف F7", "چاککردنەوە", "ڕادەستکراو", "دراوە", "سەرچاوە:"],
  ])("renders repairs and financial reference statuses in %s", async (locale, open, tab, repairStatus, debtStatus, reference) => {
    state.locale = locale; await render(); await click(open); await select(tab);
    const panel = document.querySelector('.xm-customer-repairs')!; expect(panel.textContent).toContain(repairStatus); expect(panel.textContent).toContain(debtStatus); expect(panel.textContent).toContain(reference);
    expect(document.querySelector('[role="dialog"]')!.getAttribute("dir")).toBe("rtl");
  });
});
