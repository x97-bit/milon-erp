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
  receiptStatus: vi.fn(),
}));
const fullPermissionSnapshot = () => Object.fromEntries(
  Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((key) => [key, true]),
) as Record<string, boolean>;

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ client: { sales: { receiptStatus: { query: state.receiptStatus } } } }),
    permissions: {
      get: { useQuery: () => ({ data: { userId: "synthetic-pos-user", ...state.permissions }, isLoading: false, isError: false, refetch: vi.fn() }) },
    },
    inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: false, isError: false, refetch: () => Promise.resolve() }) } },
    cashRegister: { salesGate: { useQuery: () => state.gate } },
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
    Dialog: ({ open, children }: any) => (open ? React.createElement("div", null, children) : null),
    DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", ...strip(props) }, children),
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
    DialogClose: ({ children, ...props }: any) => React.createElement("button", { type: "button", ...props }, children),
  };
});
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => React.createElement("div", { "data-testid": "invoice-modal" }) }));

import { SalesForm, readPosDraft, posDraftKey } from "@/components/SalesForm";
import { buildSalesCreatePayload } from "@/hooks/useSalesStore";
import type { SalesFormData } from "@/types/sales";

const PHONE = { id: "p1", name: "ايفون 15 برو", productType: "phone", imei: "356789012345678", color: "أسود", storage: "256GB", quantity: 1, reservedQuantity: 0, salePriceDinar: 1_200_000, purchasePriceDinar: 1_000_000, totalCostDinar: null, barcode: null, model: null };
const CHARGER = { id: "c1", name: "شاحن أصلي 20W", productType: "accessory", imei: null, color: null, storage: null, quantity: 5, reservedQuantity: 1, salePriceDinar: 25_000, purchasePriceDinar: 15_000, totalCostDinar: 18_000, barcode: "6900001", model: null };

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(onSubmit: (data: SalesFormData, ids: string[]) => unknown, draftScope?: string) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(React.createElement(SalesForm, { onSubmit: onSubmit as any, isOpen: true, draftScope, onClose: () => state.navigate.push("/dashboard") })));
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
const draftSnapshot = () => ({
  lines: rows().map((row) => ({ id: row.getAttribute("data-pos-line"), text: row.textContent })),
  fields: Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".pos-main input, .pos-main select"))
    .map((field) => ({ id: field.id, value: field.value, disabled: field.disabled })),
  net: text("[data-testid=pos-net]"),
  change: text("[data-testid=pos-change]"),
  navigate: [...state.navigate],
});
async function openReview(onSubmit: ReturnType<typeof vi.fn>) {
  const draft = draftSnapshot();
  await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
  const dialog = q("[data-testid=pos-review-dialog]");
  expect(dialog).toBeTruthy();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(q("[data-testid=pos-success-dialog]")).toBeNull();
  expect(draftSnapshot()).toEqual(draft);
  // F9 opens review; it is not an implicit final-confirm shortcut.
  await key(document.body, "F9");
  expect(onSubmit).not.toHaveBeenCalled();
  expect(draftSnapshot()).toEqual(draft);
  return dialog!;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.stock = [PHONE, CHARGER];
  state.gate = { data: { state: "open", openedBy: "مالك", openedAt: new Date().toISOString() }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
  state.permissions = fullPermissionSnapshot();
  state.navigate = [];
  state.receiptStatus.mockReset().mockResolvedValue({ state: "unknown" });
  sessionStorage.setItem("authOpenId", "synthetic-pos-owner");
  sessionStorage.setItem("authRole", "store_admin");
  sessionStorage.setItem("authDisplayName", "مصطفى");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  sessionStorage.clear(); localStorage.clear();
  vi.unstubAllGlobals();
});

describe("cashier new-sale screen", () => {
  it("shows the product photo in suggestions, cart and picker, and the type icon when there is none or it fails", async () => {
    state.stock = [{ ...CHARGER, imageUrl: "/manus-storage/products/charger_1.webp" }, { ...PHONE, imageUrl: null }];
    await render(() => true);
    await type("#pos-q", "شاحن");
    const option = q("#pos-results [role=option]");
    expect(option?.querySelector("[data-pos-thumb]")?.getAttribute("data-pos-thumb")).toBe("photo");
    expect(option?.querySelector<HTMLImageElement>(".pos-thumb img")?.getAttribute("src")).toBe("/manus-storage/products/charger_1.webp");
    await key(q("#pos-q")!, "Enter");
    await addBySearch("356789012345678");
    const [charger, phone] = rows();
    const photo = charger.querySelector<HTMLImageElement>(".pos-thumb img")!;
    expect(charger.querySelector("[data-pos-thumb]")?.getAttribute("data-pos-thumb")).toBe("photo");
    expect(photo.getAttribute("loading")).toBe("lazy");
    expect(photo.getAttribute("alt")).toBe("");
    expect(phone.querySelector("[data-pos-thumb]")?.getAttribute("data-pos-thumb")).toBe("icon");
    // A broken photo link falls back to the type icon instead of a broken image.
    await act(async () => { photo.dispatchEvent(new Event("error")); });
    expect(rows()[0].querySelector("[data-pos-thumb]")?.getAttribute("data-pos-thumb")).toBe("icon");
    await key(document.body, "F4");
    const picker = q("[data-testid=pos-product-picker]")!;
    expect(picker.querySelectorAll("tr[data-picker-row] [data-pos-thumb]")).toHaveLength(2);
    const preview = picker.querySelector(".pick-preview .pos-thumb-lg img");
    expect(preview?.getAttribute("alt")).toBe("شاحن أصلي 20W");
    expect(preview?.getAttribute("loading")).toBe("eager");
  });
  it("shows the till bar, prefilled seller and an empty cart with checkout disabled", async () => {
    await render(() => true);
    expect(q("[data-testid=pos-screen]")?.getAttribute("data-till-state")).toBe("open");
    expect(q("[data-testid=sales-till-bar]")?.getAttribute("data-state")).toBe("open");
    expect(q<HTMLInputElement>("#pos-seller")?.value).toBe("مصطفى");
    expect(document.body.textContent).toContain("السلة فارغة");
    expect(q<HTMLButtonElement>("[data-testid=pos-pay]")?.disabled).toBe(true);
    expect(text("[data-testid=pos-net]")).toBe("0");
  });

  it("adds by barcode or name, merges repeats and respects reserved stock", async () => {
    await render(() => true);
    await addBySearch("6900001");
    expect(rows()).toHaveLength(1);
    expect(text("[data-testid=pos-net]")).toBe("25,000");
    await addBySearch("شاحن");
    expect(rows()).toHaveLength(1);
    expect(rows()[0].querySelector(".qty")?.textContent).toBe("2");
    // 5 in stock, 1 reserved: 4 sellable, 2 left after this sale.
    expect(rows()[0].querySelector(".rem")?.textContent).toBe("2");
    await addBySearch("ايفون");
    await addBySearch("356789012345678");
    expect(rows()).toHaveLength(2);
    expect(text("[data-testid=pos-status]")).toContain("الهاتف قطعة واحدة");
    expect(text("[data-testid=pos-net]")).toBe("1,250,000");
    expect(document.body.textContent).toContain("مليون ومئتان وخمسون ألف دينار عراقي فقط لا غير");
  });

  it("changes quantity and price with the keypad, blocking more than the sellable stock", async () => {
    await render(() => true);
    await addBySearch("6900001");
    const pad = q(".keypad")!;
    await click(button("5", pad));
    await click(button("تغيير الكمية"));
    expect(text("[data-testid=pos-status]")).toContain("أكبر من المتاح");
    expect(rows()[0].querySelector(".qty")?.textContent).toBe("1");
    await click(button("مسح الإدخال"));
    await click(button("3", pad));
    await click(button("تغيير الكمية"));
    expect(rows()[0].querySelector(".qty")?.textContent).toBe("3");
    await click(button("2", pad));
    await click(button("0", pad));
    await click(button("000", pad));
    await click(button("تغيير السعر"));
    expect(rows()[0].querySelector(".price bdi")?.textContent).toBe("20,000 د.ع");
    expect(text("[data-testid=pos-net]")).toBe("60,000");
  });

  it("applies a discount, computes change and records the same payload rules as before", async () => {
    const savedSale = { id: "s1", invoiceNumber: "SN0042", loyaltyPointsEarned: 0, totalPriceDinar: 45_000 };
    let resolveSubmit!: (result: typeof savedSale) => void;
    const onSubmit = vi.fn(() => new Promise<typeof savedSale>((resolve) => { resolveSubmit = resolve; }));
    await render(onSubmit);
    await addBySearch("6900001");
    await addBySearch("6900001");
    await type("#pos-disc", "5000");
    expect(text("[data-testid=pos-net]")).toBe("45,000");
    await type("#pos-recv", "50000");
    expect(text("[data-testid=pos-change]")).toBe("5,000");
    await type("#pos-cust", "علي حسين");
    const review = await openReview(onSubmit);
    expect(review.textContent).toContain("علي حسين");
    expect(review.textContent).toContain("50,000");
    expect(review.textContent).toContain("45,000");
    expect(review.textContent).toContain("5,000");
    const draft = draftSnapshot();
    await click(button("رجوع للتعديل", review));
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(draftSnapshot()).toEqual(draft);
    const finalConfirm = button("تأكيد وحفظ البيع", await openReview(onSubmit));
    await click(finalConfirm);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(finalConfirm.disabled).toBe(true);
    expect(q<HTMLButtonElement>("[data-testid=pos-pay]")?.disabled).toBe(true);
    expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    await click(finalConfirm);
    await key(document.body, "F9");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(draftSnapshot().lines).toEqual(draft.lines);
    await act(async () => { resolveSubmit(savedSale); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [data, ids] = onSubmit.mock.calls[0] as unknown as [SalesFormData, string[]];
    expect(ids).toEqual(["c1"]);
    expect(data).toMatchObject({
      sellerName: "مصطفى",
      customerName: "علي حسين",
      saleType: "cash",
      paymentMethod: "cash",
      priceDinar: 45_000,
      subtotalDinar: 50_000,
      discountType: "fixed",
      discountValue: 5000,
      discountAmount: 5000,
      warrantyPeriod: "none",
      warrantyDays: 0,
    });
    expect(data.items?.[0]).toMatchObject({ inventoryId: "c1", quantity: 2, priceDinar: 25_000 });
    const dialog = q("[data-testid=pos-success-dialog]");
    expect(dialog?.textContent).toContain("SN0042");
    expect(dialog?.textContent).toContain("5,000");
    expect(rows()).toHaveLength(0);
    expect(q<HTMLInputElement>("#pos-cust")?.value).toBe("");
    expect(q<HTMLInputElement>("#pos-seller")?.value).toBe("مصطفى");
    await click(button("طباعة الفاتورة", dialog!));
    expect(q("[data-testid=invoice-modal]")).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps the cart when the server refuses the sale", async () => {
    const onSubmit = vi.fn(async () => { throw Object.assign(new Error("Synthetic stock refusal"), { data: { code: "CONFLICT" } }); });
    await render(onSubmit);
    await addBySearch("6900001");
    await type("#pos-cust", "زبون");
    const draft = draftSnapshot();
    const review = await openReview(onSubmit);
    await click(button("تأكيد وحفظ البيع", review));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(1);
    expect(q<HTMLInputElement>("#pos-cust")?.value).toBe("زبون");
    expect(text("[data-testid=pos-status]")).toContain("السلة محفوظة");
    expect(draftSnapshot()).toEqual(draft);
    expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    expect(q("[data-testid=pos-review-dialog] [role=alert]")?.textContent).toContain("السلة محفوظة");
    expect(q("[data-testid=pos-pending-recovery]")).toBeNull();
    await key(document.body, "F9");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it.each(["false response", "unknown exception"])("restores an uncertain %s and reconciles a committed receipt without a second sale", async outcome => {
    const onSubmit = vi.fn(async () => { if (outcome === "unknown exception") throw new Error("Connection lost after possible commit"); return false; });
    const scope = "synthetic-store:synthetic-cashier:receipt";
    await render(onSubmit, scope); await addBySearch("6900001"); await type("#pos-cust", "زبون الاستعادة");
    await type("#pos-disc", "1000"); await type("#pos-recv", "30000");
    const draft = draftSnapshot(); const review = await openReview(onSubmit);
    await click(button("تأكيد وحفظ البيع", review));
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(draftSnapshot()).toEqual(draft);
    const [data, ids] = onSubmit.mock.calls[0] as unknown as [SalesFormData, string[]];
    expect(ids).toEqual(["c1"]); expect(data).toMatchObject({ priceDinar: 24000, subtotalDinar: 25000, discountAmount: 1000, customerName: "زبون الاستعادة", items: [{ inventoryId: "c1", quantity: 1, priceDinar: 25000 }] });
    expect(data.requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    expect(q("[data-testid=pos-screen]")?.parentElement?.hasAttribute("inert")).toBe(true);
    await key(document.body, "F9"); await key(document.body, "F2"); await key(document.body, "Escape");
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(draftSnapshot()).toEqual(draft);
    expect(q("[data-testid=pos-confirm-dialog]")).toBeNull();
    const draftKey = posDraftKey(scope, sessionStorage.getItem("xm:pos-tab:v1")!);
    expect(readPosDraft(draftKey)?.pending).toEqual(JSON.parse(JSON.stringify({ data, inventoryIds: ids })));
    await act(async () => root?.unmount()); container?.remove();
    await render(onSubmit, scope);
    expect(draftSnapshot()).toEqual(draft); expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await click(button("التحقق من اعتماد البيع"));
    expect(state.receiptStatus).toHaveBeenCalledTimes(1); expect(state.receiptStatus.mock.calls[0][0]).toEqual(buildSalesCreatePayload(data));
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(draftSnapshot()).toEqual(draft);
    expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    state.receiptStatus.mockResolvedValueOnce({ state: "committed", result: { id: "saved-recovery", invoiceNumber: "SN-RECOVERY", totalPriceDinar: 24000 } });
    await click(button("التحقق من اعتماد البيع"));
    expect(state.receiptStatus).toHaveBeenCalledTimes(2); expect(state.receiptStatus.mock.calls[1][0]).toEqual(buildSalesCreatePayload(data));
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(rows()).toHaveLength(0);
    expect(q("[data-testid=pos-pending-recovery]")).toBeNull(); expect(readPosDraft(draftKey)?.pending ?? null).toBeNull();
    expect(text("[data-testid=pos-recovery-result]")).toContain("SN-RECOVERY");
    expect(q("[data-testid=pos-success-dialog]")).toBeNull();
  });

  it("retries only the saved exact intent after receipt lookup, retaining the attempt on lookup failure", async () => {
    const onSubmit = vi.fn<(data: SalesFormData, ids: string[]) => Promise<any>>().mockResolvedValueOnce(false).mockResolvedValueOnce({ id: "retry-accepted", invoiceNumber: "SN-RETRY", totalPriceDinar: 25000 });
    await render(onSubmit, "synthetic-store:synthetic-cashier:retry"); await addBySearch("6900001"); await type("#pos-cust", "زبون المحاولة");
    await click(button("تأكيد وحفظ البيع", await openReview(onSubmit)));
    const first = structuredClone(onSubmit.mock.calls[0]);
    state.receiptStatus.mockRejectedValueOnce(new Error("Lookup unavailable"));
    await click(button("إعادة نفس المحاولة المحفوظة"));
    expect(onSubmit).toHaveBeenCalledTimes(1); expect(rows()).toHaveLength(1); expect(q("[data-testid=pos-pending-recovery]")).toBeTruthy();
    expect(text("[data-testid=pos-recovery-result]")).toContain("تعذرت المصالحة");
    await click(button("إعادة نفس المحاولة المحفوظة"));
    expect(state.receiptStatus).toHaveBeenCalledTimes(2); expect(state.receiptStatus.mock.calls.every(([payload]) => JSON.stringify(payload) === JSON.stringify(buildSalesCreatePayload(first[0])))).toBe(true);
    expect(onSubmit).toHaveBeenCalledTimes(2); expect(onSubmit.mock.calls[1]).toEqual(first);
    expect(rows()).toHaveLength(0); expect(q("[data-testid=pos-pending-recovery]")).toBeNull();
    expect(text("[data-testid=pos-recovery-result]")).toContain("SN-RETRY");
  });

  it("refuses a short cash payment, a missing customer and a transfer without a reference", async () => {
    const onSubmit = vi.fn(() => true);
    await render(onSubmit);
    await addBySearch("6900001");
    await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
    expect(text("[data-testid=pos-status]")).toContain("اسم الزبون");
    expect(q("#pos-cust")?.getAttribute("aria-invalid")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    await type("#pos-cust", "زبون");
    await type("#pos-recv", "20000");
    expect(text("[data-testid=pos-change]")).toBe("5,000");
    await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
    expect(text("[data-testid=pos-status]")).toContain("المستلم أقل من الصافي");
    expect(q("#pos-recv")?.getAttribute("aria-invalid")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    expect(rows()).toHaveLength(1);
    expect(q<HTMLInputElement>("#pos-recv")?.value).toBe("20000");
    await type("#pos-pay", "electronic");
    expect(q<HTMLInputElement>("#pos-recv")?.disabled).toBe(true);
    await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
    expect(q("#pos-ref")?.getAttribute("aria-invalid")).toBe("true");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    await type("#pos-ref", "TRX-881");
    const review = await openReview(onSubmit);
    expect(review.textContent).toContain("TRX-881");
    await click(button("تأكيد وحفظ البيع", review));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect((onSubmit.mock.calls[0] as unknown as [SalesFormData])[0]).toMatchObject({ paymentMethod: "electronic", paymentReference: "TRX-881" });
    await key(document.body, "F9");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("asks for confirmation before selling below cost", async () => {
    const onSubmit = vi.fn(() => true);
    await render(onSubmit);
    await addBySearch("6900001");
    const pad = q(".keypad")!;
    for (const digit of ["1", "0", "000"]) await click(button(digit, pad));
    await click(button("تغيير السعر"));
    expect(rows()[0].className).toContain("loss");
    await type("#pos-cust", "زبون");
    const draft = draftSnapshot();
    await click(q<HTMLButtonElement>("[data-testid=pos-pay]")!);
    const dialog = q("[data-testid=pos-loss-dialog]");
    expect(dialog?.textContent).toContain("8,000");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-review-dialog]")).toBeNull();
    expect(draftSnapshot()).toEqual(draft);
    await click(button("بيع بخسارة", dialog!));
    expect(q("[data-testid=pos-loss-dialog]")).toBeNull();
    const review = q("[data-testid=pos-review-dialog]");
    expect(review).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(q("[data-testid=pos-success-dialog]")).toBeNull();
    expect(draftSnapshot()).toEqual(draft);
    await key(document.body, "F9");
    expect(onSubmit).not.toHaveBeenCalled();
    await click(button("تأكيد وحفظ البيع", review!));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const [data, ids] = onSubmit.mock.calls[0] as unknown as [SalesFormData, string[]];
    expect(ids).toEqual(["c1"]);
    expect(data).toMatchObject({ customerName: "زبون", priceDinar: 10_000, saleType: "cash", paymentMethod: "cash" });
    expect(data.items?.[0]).toMatchObject({ inventoryId: "c1", quantity: 1, priceDinar: 10_000 });
    await key(document.body, "F9");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("blocks checkout while the till is closed and shows the open-till link", async () => {
    state.gate = { data: { state: "closed" }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
    const onSubmit = vi.fn(() => true);
    await render(onSubmit);
    await addBySearch("6900001");
    await type("#pos-cust", "زبون");
    expect(q("[data-testid=sales-till-bar]")?.getAttribute("data-state")).toBe("closed");
    expect(q('[data-testid=sales-till-bar] a[href="/cash-register"]')).toBeTruthy();
    expect(q<HTMLButtonElement>("[data-testid=pos-pay]")?.disabled).toBe(true);
    await key(document.body, "F9");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(text("[data-testid=pos-status]")).toContain("القاصة مغلقة");
  });

  it("locks the sale date for employees and guards leaving with an unsaved invoice", async () => {
    // The employee has salesAdd (so POS is legitimately reachable) but is not
    // an owner, therefore the business-date and unsaved-invoice safeguards stay active.
    sessionStorage.setItem("authOpenId", "synthetic-pos-employee");
    sessionStorage.setItem("authRole", "user");
    state.permissions = { ...fullPermissionSnapshot(), salesAdd: true };
    await render(() => true);
    expect(q<HTMLInputElement>("#pos-date")?.disabled).toBe(true);
    await addBySearch("6900001");
    await type("#pos-cust", "زبون مسودة الخروج");
    const draft = draftSnapshot();
    expect(document.querySelectorAll('.xm-page-return, .pearl-header-back, .xm-dock')).toHaveLength(0);
    await click(button("خروج"));
    const dialog = q("[data-testid=pos-confirm-dialog]");
    expect(dialog?.textContent).toContain("غير مسجّلة بعد");
    expect(state.navigate).toEqual([]);
    await click(button("لا", dialog!));
    expect(q("[data-testid=pos-confirm-dialog]")).toBeNull();
    expect(draftSnapshot()).toEqual(draft);
    await click(button("خروج"));
    expect(state.navigate).toEqual([]);
    await click(button("نعم، خروج", q("[data-testid=pos-confirm-dialog]")!));
    expect(state.navigate).toEqual(["/dashboard"]);
  });

  it("shows installment and delivery fields only for those sale types", async () => {
    await render(() => true);
    expect(q("#pos-months")).toBeNull();
    await type("#pos-stype", "installment");
    expect(q("#pos-months")).toBeTruthy();
    await type("#pos-stype", "delivery");
    expect(q("#pos-months")).toBeNull();
    expect(q("#pos-dco")?.textContent).toContain("توصيل بغداد");
    expect(q<HTMLInputElement>("#pos-recv")?.disabled).toBe(true);
  });
});
