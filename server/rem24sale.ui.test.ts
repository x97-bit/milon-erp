/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  language: "en" as "ar" | "en",
  gate: "open", canViewDebts: true, workflow: true, receipt: {state:"unknown"} as any, receiptQuery: vi.fn(), scope:"store-a:user-a",
  accountLoading: false, accountError: false,
  accounts: [] as unknown[], queryInputs: [] as unknown[],
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: { salesAdd: true }, canView: (page: string) => page !== "debts" || state.canViewDebts }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({client:{sales:{receiptStatus:{query:state.receiptQuery}}}}),
    unified: { capabilities: { useQuery: () => ({data: { enabled:false }}) }, search: { useQuery: (_: unknown, options:{enabled:boolean}) => { if(options.enabled) throw Error('unified search must stay off'); return {}; } } },
    customerDirectory: { availability: { useQuery: () => ({ data: { enabled: state.workflow, workflow: state.workflow }, isLoading: false, isError: false, refetch: vi.fn() }) } },
    customerView: { balance: { useQuery: () => ({ data: { remaining: 250000, version: "v1" }, refetch: async () => ({ data: { remaining: 250000, version: "v1" } }) }) } },
    inventory: { listAvailable: { useQuery: () => ({ data: [{ id: "stock-1", name: "Test charger", productType: "accessory", barcode: "6900001", quantity: 5, reservedQuantity: 1, salePriceDinar: 25000, purchasePriceDinar: 15000 }], isLoading: false, isError: false, refetch: () => Promise.resolve() }) } },
    cashRegister: { salesGate: { useQuery: () => ({ data: state.gate === "loading" || state.gate === "error" ? undefined : { state: state.gate, openedBy: "Synthetic cashier", sessionDate: "2026-01-01" }, isLoading: state.gate === "loading", isError: state.gate === "error", refetch: () => Promise.resolve() }) } },
    debts: { accountOptions: { useQuery: (input: unknown, options: unknown) => { state.queryInputs.push({ input, options }); return { data: state.accounts, isLoading: state.accountLoading, isFetching: false, isError: state.accountError }; } } },
    delivery: { listCompanies: { useQuery: () => ({ data: [], refetch: () => Promise.resolve() }) }, createCompany: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
  },
}));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({ Link: ({ children, href, ...props }: any) => React.createElement("a", { href, ...props }, children), useLocation: () => ["/new-sale", vi.fn()] }));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _a, onOpenAutoFocus: _b, onCloseAutoFocus: _c, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogClose: ({ children, ...props }: any) => React.createElement("button", props, children),
}));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: ({ entry }: any) => React.createElement("div", { "data-testid": "invoice-snapshot" }, JSON.stringify(entry)) }));

vi.mock("@/components/sales/pos/CustomerCard", () => ({ CustomerCard: () => React.createElement("div", { "data-testid": "customer-card" }, "Selected customer") }));
vi.mock("@/components/sales/pos/PosCustomerPicker", () => ({
  PosCustomerProfileLabel: () => React.createElement("span", null, "Profile"),
  PosCustomerPicker: ({ onSelect, onDirtyChange, legacy }: any) => React.createElement("div", { "data-testid": "customer-picker", "data-legacy": String(!!legacy) },
    React.createElement("button", { onClick: () => onDirtyChange(true) }, "Type unselected search"),
    React.createElement("button", { onClick: () => onSelect({ id: "profile-a", name: "Saved customer", phone: null, publicCode: "C001" }) }, "Select saved customer")),
}));
import { Invoice } from "@/components/Invoice";
import { DisplayLocaleContext } from "@/lib/displayCopy";
vi.mock("@/components/InvoiceQRCode",()=>({InvoiceQRCode:()=>null}));
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { SalesForm, posDraftKey, readPosDraft, writePosDraft, recoverablePosDrafts, type SaleSubmitResult } from "@/components/SalesForm";
import { buildSalesCreatePayload, saleCustomerDisplayName } from "@/hooks/useSalesStore";
import { saleNeedsPaymentReference } from "../shared/saleRules";
import type { SalesFormData } from "@/types/sales";

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let submit = vi.fn<(data: SalesFormData, ids: string[]) => SaleSubmitResult | Promise<SaleSubmitResult>>();
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
async function render() {
  localStorage.setItem(WORKSPACE_LOCALE_KEY, state.language);
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root?.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(SalesForm, { onSubmit: submit, isOpen: true, onClose: vi.fn(), storeNumber: "STORE-123", draftScope:state.scope }))));
}
async function input(selector: string, value: string) {
  const node = q<HTMLInputElement | HTMLSelectElement>(selector);
  expect(node, selector).toBeTruthy();
  const proto = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value); node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
}
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function press(key: string, node: EventTarget = document.body) {
  await act(async () => { node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
}
function button(label: string, parent: ParentNode = document) {
  const node = Array.from(parent.querySelectorAll("button")).find(row => row.textContent?.trim().startsWith(label));
  expect(node, label).toBeTruthy(); return node!;
}
async function prepare() {
  await render(); await input("#pos-q", "6900001"); await press("Enter", q("#pos-q"));
  await input("#pos-cust", "Test customer"); await input("#pos-stype", "partial");
}
async function review() { await click(q<HTMLButtonElement>("[data-testid=pos-pay]")); }
async function confirm() { await click(button(state.language === "en" ? "Confirm and save sale" : "تأكيد وحفظ البيع", q("[data-testid=pos-review-dialog]"))); }

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.language = "en"; state.gate = "open"; state.canViewDebts = true;
  state.accountLoading = false; state.accountError = false; state.accounts = []; state.queryInputs = [];
  state.workflow=true; state.scope="store-a:user-a"; state.receipt={state:"unknown"}; state.receiptQuery.mockImplementation(async()=>state.receipt); submit = vi.fn(() => false);
  sessionStorage.setItem("authDisplayName", "Synthetic cashier");
});
afterEach(async () => {
  await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined;
  sessionStorage.clear(); localStorage.clear(); vi.clearAllMocks();
});


async function basket(){ await render(); await input("#pos-q","6900001"); await press("Enter",q("#pos-q")); }
async function remount(){ await act(async()=>root?.unmount()); host?.remove(); root=undefined; host=undefined; await render(); }
function pending(){return q("[data-testid=pos-pending-recovery]");}
const draftKeys=()=>Object.keys(localStorage).filter(k=>k.startsWith("xm:pos-draft:v1:"));
describe("rem24sale durable POS synthetic DOM",()=>{
 it.each([true,false])("always creates stable request identity, including legacy workflow=%s",async workflow=>{
  state.workflow=workflow; await basket(); if(!workflow) await input("#pos-cust","Legacy customer");
  await review(); await confirm(); expect(submit).toHaveBeenCalledTimes(1); const data=submit.mock.calls[0][0]; expect(data.requestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(pending()).toBeTruthy(); const raw=JSON.parse(localStorage.getItem(draftKeys()[0])!); expect(raw.pending.data.requestId).toBe(data.requestId);
  await click(button("Retry the saved attempt")); expect(submit).toHaveBeenCalledTimes(2); expect(submit.mock.calls[1][0]).toEqual(data);
 });
 it("restores an unsent draft across remount, isolates user/store/tab and never automatically sends",async()=>{
  await basket(); const originalKey=draftKeys()[0]; expect(JSON.parse(localStorage.getItem(originalKey)!).fields.selectedItems).toHaveLength(1);
  await remount(); expect(document.querySelectorAll("[data-pos-row]")).toHaveLength(1); expect(submit).not.toHaveBeenCalled();
  state.scope="store-b:user-a"; await remount(); expect(document.querySelectorAll("[data-pos-row]")).toHaveLength(0);
  state.scope="store-a:user-b"; await remount(); expect(document.querySelectorAll("[data-pos-row]")).toHaveLength(0);
  state.scope="store-a:user-a"; sessionStorage.setItem("xm:pos-tab:v1","another-tab"); await remount(); expect(document.querySelectorAll("[data-pos-row]")).toHaveLength(0);
  expect(localStorage.getItem(originalKey)).toBeTruthy();
 });
 it("lost response survives remount; committed receipt clears pending without a second write",async()=>{
  await basket(); await review(); await confirm(); const data=submit.mock.calls[0][0];
  await remount(); expect(pending()).toBeTruthy(); expect(submit).toHaveBeenCalledTimes(1);
  expect(q("[data-testid=pos-screen]").parentElement?.hasAttribute("inert")).toBe(true);
  state.receipt={state:"committed",result:{id:"sale-1",invoiceNumber:"SN1",totalPriceDinar:25000}};
  await click(button("Check sale receipt")); expect(document.querySelector("[data-testid=pos-pending-recovery]")).toBeNull(); expect(submit).toHaveBeenCalledTimes(1);
  expect(state.receiptQuery).toHaveBeenCalledWith(buildSalesCreatePayload(data)); expect(q("[data-testid=pos-recovery-result]").textContent).toContain("SN1");
 });
 it("unknown or failed status never discards pending, never creates another id, and retry ignores changed till state",async()=>{
  await basket(); await review(); await confirm(); const data=submit.mock.calls[0][0];
  state.receiptQuery.mockRejectedValueOnce(Error("offline")); await click(button("Check sale receipt")); expect(pending()).toBeTruthy();
  state.gate="closed"; await render(); await click(button("Retry the saved attempt")); expect(submit.mock.calls[1][0]).toEqual(data); expect(pending()).toBeTruthy();
 });
 it("known rejection unlocks editable draft while retaining the operation reference",async()=>{
  submit.mockRejectedValueOnce({data:{code:"CONFLICT"}}); await basket(); await review(); await confirm();
  expect(document.querySelector("[data-testid=pos-pending-recovery]")).toBeNull(); await confirm();
  expect(submit.mock.calls[1][0].requestId).toBe(submit.mock.calls[0][0].requestId);
 });
 it("does not submit if durable storage is unavailable",async()=>{
  await basket(); const spy=vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("quota");});
  await review(); await confirm(); expect(submit).not.toHaveBeenCalled(); spy.mockRestore();
 });
 it("writes no English placeholder into business name and preserves literal real customer names",async()=>{
  await basket(); await review(); await confirm(); expect(submit.mock.calls[0][0]).toMatchObject({guest:true,customerName:""});
  expect(saleCustomerDisplayName({guest:true,customerName:""},"ar")).toBe("زبون نقدي بدون اسم");
  expect(saleCustomerDisplayName({guest:true,customerName:""},"en")).toBe("Walk-in guest");
  expect(saleCustomerDisplayName({guest:true,customerName:""},"ckb")).toBe("کڕیاری میوان");
  for(const data of [{customerName:"Walk-in guest"},{guest:true,customerName:"Walk-in guest"},{customerProfileId:"saved",customerName:"Walk-in guest"}]) expect(saleCustomerDisplayName(data,"ar")).toBe("Walk-in guest");
 });
 it("validates bounded envelopes and isolates persistence keys",()=>{
  const key=posDraftKey("s:u","tab"); expect(key).not.toBe(posDraftKey("s2:u","tab")); expect(key).not.toBe(posDraftKey("s:u2","tab")); expect(key).not.toBe(posDraftKey("s:u","tab2"));
  localStorage.setItem(key,"not-json"); expect(readPosDraft(key)).toBeNull();
  localStorage.setItem(key,JSON.stringify({version:1,savedAt:0,fields:{selectedItems:[]},pending:null})); expect(readPosDraft(key)).toBeNull();
  expect(writePosDraft(key,{version:1,savedAt:Date.now(),fields:{selectedItems:[]},attempt:null,pending:null})).toBe(true);
 });
});

describe("rem24sale restart recovery and invoice name",()=>{
 it("closed application draft remains discoverable without sessionStorage and is recovered only explicitly",async()=>{
  await basket(); await review(); await confirm(); const data=submit.mock.calls[0][0];
  await act(async()=>{window.dispatchEvent(new Event("pagehide"));root?.unmount();});host?.remove();root=undefined;host=undefined;sessionStorage.clear();sessionStorage.setItem("authDisplayName","Synthetic cashier");
  await render(); expect(submit).toHaveBeenCalledTimes(1); expect(document.querySelectorAll("[data-pos-row]")).toHaveLength(0);
  await click(button("Recover draft")); expect(pending()).toBeTruthy(); await click(button("Retry the saved attempt"));expect(submit.mock.calls[1][0]).toEqual(data);
 });
 it("active tab lease hides its draft from closed-tab recovery",async()=>{
  await basket();const key=draftKeys()[0];expect(recoverablePosDrafts(state.scope,"another-key")).toEqual([]);
  localStorage.setItem(`xm:pos-lease:${key}`,"0");expect(recoverablePosDrafts(state.scope,"another-key")).toHaveLength(1);
 });
 it.each([["ar","زبون نقدي بدون اسم"],["en","Walk-in guest"],["ckb","کڕیاری میوان"]] as const)("invoice uses guest state in %s without mutating business name",async(locale,label)=>{
  const entry:any={id:"s",invoiceNumber:"SN1",sellerName:"Seller",customerName:"",guest:true,saleDate:"2026-12-24",priceDinar:100000,priceUSD:0,item:"charger",color:"",imei:"",items:[]};
  await render();await act(async()=>root?.render(React.createElement(DisplayLocaleContext.Provider,{value:locale},React.createElement(Invoice,{entry,businessSettings:{} as any}))));
  expect(host?.textContent).toContain(label);expect(entry.customerName).toBe("");
 });
});

describe('POS confirmation and offline boundaries',()=>{
 it.each([undefined,true,{}])('never treats non-receipt %s as a confirmed sale',async result=>{
  submit.mockResolvedValueOnce(result as any);await basket();await review();await confirm();
  expect(pending()).toBeTruthy();expect(document.querySelector('[data-testid=pos-success-dialog]')).toBeNull();
  expect(JSON.parse(localStorage.getItem(draftKeys()[0])!).pending.data.requestId).toBe(submit.mock.calls[0][0].requestId);
 });
 it('blocks offline submission, preserves the draft and never posts on online',async()=>{
  await basket();const spy=vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  try {await review();expect(submit).not.toHaveBeenCalled();expect(document.querySelectorAll('[data-pos-row]')).toHaveLength(1);}
  finally {spy.mockRestore();}
  await act(async()=>window.dispatchEvent(new Event('online')));expect(submit).not.toHaveBeenCalled();
 });
 it('retains a conflicted receipt and disables retry without changing the reference',async()=>{
  await basket();await review();await confirm();const original=submit.mock.calls[0][0].requestId;
  state.receiptQuery.mockRejectedValueOnce({data:{code:'CONFLICT'}});await click(button('Check sale receipt'));
  expect(q('[data-testid=pos-recovery-result]').textContent).toContain('conflict');
  expect(button('Retry the saved attempt').disabled).toBe(true);expect(pending()).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(draftKeys()[0])!).pending.data.requestId).toBe(original);expect(submit).toHaveBeenCalledTimes(1);
 });
});
