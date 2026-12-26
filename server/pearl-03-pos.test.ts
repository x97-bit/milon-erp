/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const state = vi.hoisted(() => ({
  stock: [] as unknown[],
  gate: { data: { state: "open", openedBy: "مالك", openedAt: new Date().toISOString() } as unknown, isLoading: false, isError: false, refetch: () => Promise.resolve() },
  permissions: {} as Record<string, boolean>,
  navigate: [] as string[],
  language: "en" as "ar" | "en",
  stockLoading: false, stockError: false, stockErrorValue: null as unknown,
  accounts: [] as unknown[], accountLoading: false, accountError: false,
}));
const fullPermissionSnapshot = () => Object.fromEntries(
  Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((key) => [key, true]),
) as Record<string, boolean>;

vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: {
      get: { useQuery: () => ({ data: { userId: "synthetic-pos-user", ...state.permissions }, isLoading: false, isError: false, refetch: vi.fn() }) },
    },
    inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: state.stockLoading, isError: state.stockError, error: state.stockErrorValue, refetch: () => Promise.resolve() }) } },
    cashRegister: { salesGate: { useQuery: () => state.gate } },
    debts: { accountOptions: { useQuery: () => ({ data: state.accounts, isLoading: state.accountLoading, isFetching: false, isError: state.accountError }) } },
    delivery: {
      listCompanies: { useQuery: () => ({ data: [{ id: "co1", name: "توصيل بغداد" }], refetch: () => Promise.resolve() }) },
      createCompany: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    },
  },
}));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: () => undefined, playErrorSound: () => undefined, playInfoSound: () => undefined }));
vi.mock("wouter", () => ({
  Link: ({ href, children, className }: any) => React.createElement("a", { href, className }, children),
  useLocation: () => ["/new-sale", (to: string) => state.navigate.push(to)],
}));
vi.mock("@/components/ui/dialog", () => {
  const strip = ({ showCloseButton: _a, onOpenAutoFocus: _b, onCloseAutoFocus: _c, ...rest }: any) => rest;
  return {
    useDialogComposition: () => null,
    Dialog: ({ open, children }: any) => (open ? React.createElement("div", null, children) : null),
    DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", ...strip(props) }, children),
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
    DialogClose: ({ children, ...props }: any) => React.createElement("button", { type: "button", ...props }, children),
  };
});
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => React.createElement("div", { "data-testid": "invoice-modal" }) }));

import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, WORKSPACE_LOCALE_EVENT } from "@/contexts/WorkspaceLocale";
import { spellEnglishInteger } from "@/components/sales/pos/PosPresentation";
import { readFileSync } from "node:fs";
import { SalesForm } from "@/components/SalesForm";
import type { SalesFormData } from "@/types/sales";

const PHONE = { id: "p1", name: "ايفون 15 برو", productType: "phone", imei: "356789012345678", color: "أسود", storage: "256GB", quantity: 1, reservedQuantity: 0, salePriceDinar: 1_200_000, purchasePriceDinar: 1_000_000, totalCostDinar: null, barcode: null, model: null };
const CHARGER = { id: "c1", name: "شاحن أصلي 20W", productType: "accessory", imei: null, color: null, storage: null, quantity: 5, reservedQuantity: 1, salePriceDinar: 25_000, purchasePriceDinar: 15_000, totalCostDinar: 18_000, barcode: "6900001", model: null };

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(onSubmit: (data: SalesFormData, ids: string[]) => unknown) {
  localStorage.setItem(WORKSPACE_LOCALE_KEY, state.language);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(SalesForm, { onSubmit: onSubmit as any, isOpen: true, onClose: () => state.navigate.push("/dashboard") }))));
}
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const text = (selector: string) => q(selector)?.textContent?.trim() ?? "";
function button(label: string, scope: ParentNode = document) {
  const found = Array.from(scope.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim().startsWith(label) || b.getAttribute("aria-label") === label);
  expect(found, `button ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}
async function click(element: HTMLElement) {
  await act(async () => { element.click(); });
}
async function type(selector: string, value: string) {
  const element = q<HTMLInputElement | HTMLSelectElement>(selector)!;
  expect(element, selector).toBeTruthy();
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
async function key(target: EventTarget, name: string) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
}
async function addBySearch(query: string) {
  await type("#pos-q", query);
  await key(q("#pos-q")!, "Enter");
}
const rows = () => Array.from(document.querySelectorAll("tr[data-pos-line]"));

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.language = "en";
  state.stockLoading = false; state.stockError = false; state.stockErrorValue = null;
  state.accounts = []; state.accountLoading = false; state.accountError = false;
  state.stock = [{...PHONE, name:"Test phone", color:"Black"}, {...CHARGER, name:"Test charger"}];
  state.gate = { data: { state: "open", openedBy: "مالك", openedAt: new Date().toISOString() }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
  state.permissions = fullPermissionSnapshot();
  state.navigate = [];
  sessionStorage.setItem("authOpenId", "synthetic-pos-owner");
  sessionStorage.setItem("authRole", "store_admin");
  sessionStorage.setItem("authDisplayName", "مصطفى");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  sessionStorage.clear();
  localStorage.clear();
});

async function reviewAndConfirm() {
  await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);
  const dialog = q('[data-testid=pos-review-dialog]');
  expect(dialog).toBeTruthy();
  await click(button(state.language === 'en' ? 'Confirm and save sale' : 'تأكيد وحفظ البيع', dialog!));
}
describe('Pearl POS actual presentation and preserved contracts', () => {
  it('renders English LTR invoice, stock picker and numeric keypad using local Lucide', async () => {
    await render(() => false);
    expect(q('[data-testid=pos-screen]')?.getAttribute('dir')).toBe('ltr');
    expect(document.body.textContent).toContain('Invoice number');
    expect(document.body.textContent).toContain('Payment reference');
    expect(q('#pos-q')?.getAttribute('placeholder')).toContain('Scan barcode');
    expect(q<HTMLInputElement>('#pos-inv')?.value).toBe('Auto');
    expect(q('[data-testid=pos-pay]')?.textContent).toContain('Review before saving');
    expect(Array.from(q('.keypad')!.querySelectorAll('button')).slice(0, 9).map(x => x.textContent)).toEqual(['1','2','3','4','5','6','7','8','9']);
    await key(document.body,'F4'); const picker=q('[data-testid=pos-product-picker]')!;
    expect(picker.getAttribute('dir')).toBe('ltr'); expect(picker.textContent).toContain('IMEI / Barcode');
    expect(picker.textContent).toContain('Accessory'); expect(picker.textContent).toContain('After sale');
    expect(picker.querySelector('.pos-thumb svg')).toBeTruthy(); expect(picker.querySelector('.pos-thumb img')).toBeNull();
  });
  it('keeps Arabic RTL labels and original amount wording', async () => {
    state.language='ar'; await render(()=>false); await addBySearch('6900001');
    expect(q('[data-testid=pos-screen]')?.getAttribute('dir')).toBe('rtl');
    expect(document.body.textContent).toContain('خمسة وعشرون ألف دينار عراقي');
    await type('#pos-cust','اختبار'); await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);
    expect(q('[data-testid=pos-review-dialog]')?.textContent).toContain('تأكيد وحفظ البيع');
  });
  it('merges repeated accessories excluding reservations and blocks duplicate IMEI phones', async () => {
    await render(()=>false); await addBySearch('6900001'); await addBySearch('6900001');
    expect(rows()[0].querySelector('.qty')?.textContent).toBe('2'); expect(rows()[0].querySelector('.rem')?.textContent).toBe('2');
    await addBySearch('356789012345678'); await addBySearch('356789012345678'); expect(rows()).toHaveLength(2);
    expect(text('[data-testid=pos-status]')).toContain('one IMEI unit');
    await click(rows()[1].querySelector<HTMLButtonElement>('.nmbtn')!);
    expect(q<HTMLInputElement>('#pos-line-qty')?.disabled).toBe(true);
    expect(q('[data-testid=pos-line-editor]')?.textContent).toContain('own IMEI');
  });
  it('requires review, keeps original prices/separate discount and uses server net on success', async () => {
    const submit=vi.fn(async()=>({id:'accepted-test',invoiceNumber:'TEST-42',totalPriceDinar:44900}));
    await render(submit); await addBySearch('6900001'); await addBySearch('6900001');
    await type('#pos-cust','Test customer'); await type('#pos-disc','5000'); await type('#pos-recv','50000');
    await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!); expect(submit).not.toHaveBeenCalled();
    expect(q('[data-testid=pos-review-dialog]')?.textContent).toContain('45,000');
    await click(button('Return to edit',q('[data-testid=pos-review-dialog]')!)); expect(rows()).toHaveLength(1);
    await reviewAndConfirm(); expect(submit).toHaveBeenCalledTimes(1);
    const [data,ids]=submit.mock.calls[0] as unknown as [SalesFormData,string[]]; expect(ids).toEqual(['c1']);
    expect(data).toMatchObject({priceDinar:45000,priceUSD:0,subtotalDinar:50000,discountAmount:5000,discountValue:5000,saleType:'cash',paymentMethod:'cash'});
    expect(data.items?.[0]).toMatchObject({quantity:2,priceDinar:25000});
    expect(q('[data-testid=pos-success-dialog]')?.textContent).toContain('44,900'); expect(q('[data-testid=pos-success-dialog]')?.textContent).toContain('TEST-42'); expect(rows()).toHaveLength(0);
  });
  it('keeps cart and review on rejected/thrown outcome without a success claim', async () => {
    await render(async()=>{throw Object.assign(new Error('Synthetic server refusal'), {data:{code:'CONFLICT'}});}); await addBySearch('6900001'); await type('#pos-cust','Test customer');
    await reviewAndConfirm(); expect(rows()).toHaveLength(1); expect(q<HTMLInputElement>('#pos-cust')?.value).toBe('Test customer');
    expect(q('[data-testid=pos-success-dialog]')).toBeNull(); expect(q('[data-testid=pos-review-dialog]')?.textContent).toContain('your cart is preserved');
    expect(q('[data-testid=pos-pending-recovery]')).toBeNull();
  });
  it('keeps an unknown thrown outcome pending, preserving amounts and blocking a fresh submit', async () => {
    const submit=vi.fn(async()=>{throw new Error('Connection lost after possible commit');});
    await render(submit); await addBySearch('6900001'); await type('#pos-cust','Test customer');
    await reviewAndConfirm(); expect(rows()).toHaveLength(1); expect(q<HTMLInputElement>('#pos-cust')?.value).toBe('Test customer');
    expect(q('[data-testid=pos-success-dialog]')).toBeNull(); expect(text('[data-testid=pos-status]')).toContain('your cart is preserved');
    expect(text('[data-testid=pos-pending-recovery]')).toContain('pending sale attempt is saved');
    expect(text('[data-testid=pos-net]')).toBe('25,000');
    await key(document.body,'F9'); expect(submit).toHaveBeenCalledTimes(1);
  });
  it('locks entry and repeat checkout while waiting for the server', async () => {
    let resolve!:(value:any)=>void; const submit=vi.fn(()=>new Promise(r=>{resolve=r;}));
    await render(submit); await addBySearch('6900001'); await type('#pos-cust','Test'); await reviewAndConfirm();
    expect(submit).toHaveBeenCalledTimes(1); expect(q<HTMLButtonElement>('[data-testid=pos-pay]')?.disabled).toBe(true);
    expect(q<HTMLButtonElement>('.bb-new')?.disabled).toBe(true); expect(q('.pos-main')?.hasAttribute('inert')).toBe(true);
    await key(document.body,'F9'); expect(submit).toHaveBeenCalledTimes(1); await act(async()=>resolve(false)); expect(rows()).toHaveLength(1);
  });
  it('validates customer, cash shortfall and electronic reference in English', async () => {
    const submit=vi.fn(()=>false); await render(submit); await addBySearch('6900001'); await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);
    expect(q('#pos-cust')?.getAttribute('aria-invalid')).toBe('true'); await type('#pos-cust','Test'); await type('#pos-recv','20000');
    await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!); expect(text('[data-testid=pos-status]')).toContain('5,000 IQD short');
    await type('#pos-pay','electronic'); await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);
    expect(q('#pos-ref')?.getAttribute('aria-invalid')).toBe('true'); expect(text('[data-testid=pos-status]')).toContain('at least 3');
    await type('#pos-ref','TEST-REF'); await reviewAndConfirm();
    expect((submit.mock.calls[0] as unknown as [SalesFormData])[0]).toMatchObject({paymentMethod:'electronic',paymentReference:'TEST-REF'});
  });
  it.each(['loading','closed','stale','error'] as const)('blocks %s till including keyboard and previous close reason', async(kind)=>{
    state.gate={data:kind==='loading'||kind==='error'?undefined:{state:kind,sessionDate:'2026-01-01',today:'2026-01-02'},isLoading:kind==='loading',isError:kind==='error',refetch:()=>Promise.resolve()};
    const submit=vi.fn(()=>false); await render(submit); await addBySearch('6900001'); await type('#pos-cust','Test');
    expect(q<HTMLButtonElement>('[data-testid=pos-pay]')?.disabled).toBe(true); await key(document.body,'F9'); expect(submit).not.toHaveBeenCalled();
    if(kind==='stale'){expect(document.body.textContent).toContain('Count cash and close it');expect(document.body.textContent).toContain('Count and close previous till');expect(document.body.textContent).toContain('2026-01-02');}
    if(kind==='closed')expect(document.body.textContent).toContain('Open till');
    if(kind==='error')expect(document.body.textContent).toContain('Retry before selling');
  });
  it('keeps salesAdd distinct from newSale and retains employee date lock',async()=>{
    sessionStorage.setItem('authRole','user'); state.permissions={...fullPermissionSnapshot(),salesAdd:false,newSale:true};
    const submit=vi.fn(()=>false); await render(submit); expect(document.body.textContent).toContain('New sale is unavailable');
    expect(q('[data-testid=pos-screen]')).toBeNull(); await key(document.body,'F9'); expect(submit).not.toHaveBeenCalled();
    await act(async()=>root?.unmount());container?.remove();root=undefined; state.permissions={...fullPermissionSnapshot(),salesAdd:true};await render(submit);
    expect(q<HTMLInputElement>('#pos-date')?.disabled).toBe(true);
  });
  it('keeps credit, installments and delivery separate including reference and settlement',async()=>{
    const submit=vi.fn(()=>{throw Object.assign(new Error('Synthetic refusal'),{data:{code:'CONFLICT'}});});await render(submit);await addBySearch('6900001');await type('#pos-cust','Test');await type('#pos-stype','credit');
    expect(document.body.textContent).toContain('Existing debt account');expect(document.body.textContent).toContain('name alone never merges');expect(q<HTMLInputElement>('#pos-recv')?.disabled).toBe(true);
    await reviewAndConfirm();expect((submit.mock.calls[0] as unknown as [SalesFormData])[0]).toMatchObject({saleType:'credit',existingDebtId:undefined,installmentMonths:undefined,deliveryCompanyId:undefined});
    await click(button('Return to edit',q('[data-testid=pos-review-dialog]')!));await type('#pos-stype','installment');await type('#pos-months','3');await type('#pos-down','1000');await type('#pos-pay','electronic');
    await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);expect(q('#pos-ref')?.getAttribute('aria-invalid')).toBe('true');await type('#pos-ref','DOWN-REF');await reviewAndConfirm();
    expect((submit.mock.calls[1] as unknown as [SalesFormData])[0]).toMatchObject({saleType:'installment',installmentMonths:3,installmentDownPayment:1000,paymentReference:'DOWN-REF',deliveryCompanyId:undefined});
    await click(button('Return to edit',q('[data-testid=pos-review-dialog]')!));await type('#pos-stype','delivery');expect(q('#pos-months')).toBeNull();expect(document.body.textContent).toContain('does not enter the till now');
    await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);expect(q('#pos-dco')?.getAttribute('aria-invalid')).toBe('true');await type('#pos-dco','co1');await type('#pos-dfee','2000');await reviewAndConfirm();
    expect((submit.mock.calls[2] as unknown as [SalesFormData])[0]).toMatchObject({saleType:'delivery',deliveryCompanyId:'co1',deliveryFee:2000,installmentMonths:undefined});
  });
  it('requires loss consent then final review and rechecks stock before final save',async()=>{
    const submit=vi.fn(()=>false);await render(submit);await addBySearch('6900001');await type('#pos-cust','Test');
    await click(rows()[0].querySelector<HTMLButtonElement>('.nmbtn')!);await type('#pos-line-price','10000');await click(button('Save',q('[data-testid=pos-line-editor]')!));await click(q<HTMLButtonElement>('[data-testid=pos-pay]')!);
    expect(q('[data-testid=pos-loss-dialog]')?.textContent).toContain('8,000');expect(submit).not.toHaveBeenCalled();await click(button('Sell at a loss',q('[data-testid=pos-loss-dialog]')!));expect(q('[data-testid=pos-review-dialog]')).toBeTruthy();expect(submit).not.toHaveBeenCalled();
    state.stock=[];await act(async()=>root?.render(React.createElement(WorkspaceLocaleProvider,null,React.createElement(SalesForm,{onSubmit:submit,isOpen:true,onClose:()=>undefined}))));
    expect(button('Confirm and save sale',q('[data-testid=pos-review-dialog]')!).disabled).toBe(true);expect(submit).not.toHaveBeenCalled();
  });
  it('guards unsaved exit and clear and retains mobile remaining stock and logical safe area CSS',async()=>{
    await render(()=>false);await addBySearch('6900001');await click(button('Exit'));expect(q('[data-testid=pos-confirm-dialog]')?.textContent).toContain('not saved');expect(state.navigate).toEqual([]);
    await click(button('No',q('[data-testid=pos-confirm-dialog]')!));expect(rows()).toHaveLength(1);await click(button('Clear cart'));await click(button('Yes, clear cart',q('[data-testid=pos-confirm-dialog]')!));expect(rows()).toHaveLength(0);
    const css=readFileSync('client/src/styles/pearl-03-pos.css','utf8');expect(css).toContain('safe-area-inset-bottom');expect(css).toContain('grid-area: rem');expect(css).toContain('Remaining: ');expect(css).toContain('min-block-size: 48px');expect(css).toContain('prefers-reduced-motion');
  });
  it('spells display integers only',()=>{expect(spellEnglishInteger('670,000')).toBe('Six hundred and seventy thousand');expect(spellEnglishInteger('0')).toBe('Zero');expect(spellEnglishInteger('1,250,000')).toBe('One million two hundred and fifty thousand');});
  it('searches English product-type labels without changing stock ranking or data', async () => {
    await render(()=>false);await type('#pos-q','Accessory');
    expect(q('#pos-results')?.textContent).toContain('Test charger');
    expect(q('#pos-results')?.textContent).not.toContain('Test phone');
  });
  it.each(['loading','empty','error'] as const)('shows English %s stock guidance without enabling checkout',async(kind)=>{
    state.stock=[];state.stockLoading=kind==='loading';state.stockError=kind==='error';
    state.stockErrorValue={message:'Failed to fetch'};await render(()=>false);
    expect(q<HTMLButtonElement>('[data-testid=pos-pay]')?.disabled).toBe(true);
    if(kind==='loading')expect(document.body.textContent).toContain('Loading available stock');
    if(kind==='empty')expect(document.body.textContent).toContain('No stock is currently available');
    if(kind==='error'){expect(document.body.textContent).toContain('Connection lost');expect(document.body.textContent).toContain('Retry');}
  });
  it('explicitly selects a scoped compatible debt account, invalidates edited identity and never auto-selects from search',async()=>{
    state.accounts=[{id:'DEBT-TEST',customerName:'Test customer',customerPhone:'07000000000',direction:'receivable',currency:'IQD',remainingAmount:'15000',status:'active'}, {id:'WRONG-CURRENCY',customerName:'Test customer',customerPhone:'07000000000',direction:'receivable',currency:'USD',remainingAmount:'10',status:'active'}];
    const submit=vi.fn(()=>{throw Object.assign(new Error('Synthetic refusal'),{data:{code:'CONFLICT'}});});await render(submit);await addBySearch('6900001');await type('#pos-cust','Test customer');await type('#pos-phone','07000000000');await type('#pos-stype','credit');
    await type('#existing-debt-account-search','Test');await act(async()=>{await new Promise(r=>setTimeout(r,280));});
    expect(q<HTMLSelectElement>('#existing-debt-account-select')?.value).toBe('');
    expect(q('#existing-debt-account-select')?.textContent).not.toContain('WRONG-CURRENCY');
    await type('#existing-debt-account-select','DEBT-TEST');
    expect(q<HTMLInputElement>('#pos-phone')?.value).toBe('07000000000');
    await reviewAndConfirm();expect((submit.mock.calls[0] as unknown as [SalesFormData])[0]).toMatchObject({saleType:'credit',existingDebtId:'DEBT-TEST',customerName:'Test customer',customerPhone:'07000000000'});
    await click(button('Return to edit',q('[data-testid=pos-review-dialog]')!));await type('#pos-cust','Another customer');
    expect(q<HTMLSelectElement>('#existing-debt-account-select')?.value).toBe('');
  });

  it('switches the complete screen direction and current notice without dropping the draft',async()=>{
    await render(()=>false);await addBySearch('6900001');await type('#pos-cust','Test customer');
    await act(async()=>window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT,{detail:'ar'})));
    expect(q('[data-testid=pos-screen]')?.getAttribute('dir')).toBe('rtl');expect(rows()).toHaveLength(1);expect(q<HTMLInputElement>('#pos-cust')?.value).toBe('Test customer');
    expect(text('[data-testid=pos-status]')).toContain('أُضيف');expect(document.body.textContent).toContain('الزبون');
  });

});
