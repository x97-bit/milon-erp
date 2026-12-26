/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SaleItem, SalesEntry } from "@/types/sales";

const state = vi.hoisted(() => ({
  response: null as any, detail: null as any, locale: "en", returned: vi.fn(), exchanged: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => false }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  text: (ar: string, en: string) => state.locale === "en" ? en : ar,
  language: state.locale, locale: state.locale, isRtl: state.locale !== "en",
}) }));
vi.mock("@/lib/displayCopy", () => ({
  useDisplayLocale: () => state.locale,
  useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/Invoice", () => ({ Invoice: React.forwardRef((_props: any, ref: any) => React.createElement("div", { ref })) }));
vi.mock("@/components/ui/dialog", () => {
  const wrap = ({ children }: any) => React.createElement("div", null, children);
  return {
    useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, onCompositionStart: () => {}, onCompositionEnd: () => {} }),
    Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
    DialogContent: ({ children, dir }: any) => React.createElement("div", { role: "dialog", dir }, children),
    DialogHeader: wrap, DialogDescription: wrap,
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  };
});
vi.mock("@/components/ui/select", () => {
  const wrap = ({ children }: any) => React.createElement("div", null, children);
  return { Select: wrap, SelectContent: wrap, SelectItem: wrap, SelectTrigger: wrap, SelectValue: () => null };
});
vi.mock("@/lib/trpc", () => {
  const query = (data: unknown) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  const mutation = (mutate = vi.fn()) => ({ mutate, mutateAsync: vi.fn(), isPending: false });
  const utils: any = new Proxy(() => {}, { get: () => utils });
  return { trpc: {
    useUtils: () => utils,
    sales: {
      list: { useQuery: () => query(state.response) }, getById: { useQuery: () => query(state.detail) },
      create: { useMutation: () => mutation() }, update: { useMutation: () => mutation() },
      updateItem: { useMutation: () => mutation() }, delete: { useMutation: () => mutation() },
      deleteItem: { useMutation: () => mutation() }, bulkDelete: { useMutation: () => mutation() },
    },
    settings: { getAll: { useQuery: () => query(undefined) } },
    inventory: { list: { useQuery: () => query({ items: [] }) }, listReplacements: { useQuery: () => query({ items: [] }) } },
    returns: { refundQuote: { useQuery: () => query({ maximumRefund: 100000, maximumPayout: 100000, currency: "IQD" }) }, create: { useMutation: () => mutation(state.returned) } },
    exchanges: { create: { useMutation: () => mutation(state.exchanged) } },
  } };
});

import { useSalesStore } from "@/hooks/useSalesStore";
import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
import { SalesTable } from "@/components/SalesTable";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import { InvoiceModal } from "@/components/InvoiceModal";
import { availableReturnQuantity, clampReturnQuantity } from "@/lib/saleReturnQuantity";

let root: Root, host: HTMLDivElement;
let store: ReturnType<typeof useSalesStore>;
const line = (overrides: Partial<SaleItem> = {}): SaleItem => ({ id: "line-a", inventoryId: "stock-a", productType: "accessory", name: "Cable", quantity: 5, returnedQuantity: 3, priceDinar: 1000, priceUSD: 0, status: "sold", ...overrides });
const sale = (items: SaleItem[], overrides: Partial<SalesEntry> = {}): SalesEntry => ({ id: "sale-a", invoiceNumber: "SN-1", customerName: "Customer", sellerName: "Seller", item: "Cable", color: "", imei: "", priceDinar: 5000, priceUSD: 0, saleDate: "2026-12-18", createdAt: new Date("2026-12-18T09:00:00Z"), status: "posted", items, ...overrides });
function Harness({ targetId }: { targetId?: string }) { store = useSalesStore({ targetId }); return null; }
const render = async (node: React.ReactElement) => { await act(async () => root.render(node)); };
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label)!;
const type = async (selector: string, value: string) => {
  await act(async () => {
    const input = document.querySelector(selector)!;
    const prototype = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
async function modal(item = line(), entry = sale([item])) {
  await render(React.createElement(ReturnExchangeModal, { isOpen: true, item, sale: entry, itemIndex: 0, onClose: vi.fn() }));
  await type("#sale-return-reason", "Synthetic return reason");
}
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.locale = "en"; state.response = { items: [] }; state.detail = null;
  state.returned.mockClear(); state.exchanged.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("R12 partial-return client regression", () => {
  it("keeps legacy one-unit rows returnable and fails closed for malformed counts", () => {
    expect(availableReturnQuantity(line({ quantity: undefined, returnedQuantity: undefined }))).toBe(1);
    expect(availableReturnQuantity(line({ returnedQuantity: 0 }))).toBe(5);
    for (const quantity of [0, -1, 1.5, NaN, Infinity]) expect(availableReturnQuantity(line({ quantity }))).toBe(0);
    for (const returnedQuantity of [-1, 1.5, NaN, Infinity]) expect(availableReturnQuantity(line({ returnedQuantity }))).toBe(0);
    expect(clampReturnQuantity(NaN, 2)).toBe(1);
    expect(clampReturnQuantity(Infinity, 2)).toBe(1);
    expect(clampReturnQuantity(1, 0)).toBe(0);
  });
  it.each(["register", "detail"])("retains returnedQuantity through the real %s mapping", async mode => {
    const raw = { ...sale([line()]), totalPriceDinar: 5000, totalPriceUSD: 0 };
    raw.items![0].exchangedOut = false;
    state.response = { items: [raw] }; state.detail = raw;
    await render(React.createElement(Harness, mode === "detail" ? { targetId: raw.id } : {}));
    expect(store.entries[0].items![0].returnedQuantity).toBe(3);
    expect(store.entries[0].items![0].quantity).toBe(5);
  });
  it("preserves an explicit zero sold count in the actual API mapping rather than inventing a unit", async () => {
    state.response = { items: [sale([line({ quantity: 0, returnedQuantity: 0 })])] };
    await render(React.createElement(Harness));
    const mapped = store.entries[0].items![0];
    expect(mapped.quantity).toBe(0); expect(mapped.returnedQuantity).toBe(0);
    expect(availableReturnQuantity(mapped)).toBe(0);
  });
  it("allows legacy one-unit return submission when previous returns are omitted", async () => {
    await modal(line({ quantity: undefined, returnedQuantity: undefined }));
    expect(document.querySelector("#sale-return-quantity")).toBeNull();
    expect(button("Confirm return").disabled).toBe(false);
    await act(async () => button("Confirm return").click());
    expect(state.returned).toHaveBeenCalledTimes(1);
    expect(state.returned).toHaveBeenCalledWith(expect.objectContaining({ quantity: 1 }));
  });
  it("caps repeat partial returns at sold minus returned and submits the remaining units", async () => {
    await modal();
    const quantity = document.querySelector<HTMLInputElement>("#sale-return-quantity")!;
    expect(quantity.max).toBe("2"); expect(quantity.step).toBe("1");
    await type("#sale-return-quantity", "99"); expect(quantity.value).toBe("2");
    await act(async () => button("Confirm return").click());
    expect(state.returned).toHaveBeenCalledTimes(1);
    expect(state.returned).toHaveBeenCalledWith(expect.objectContaining({ saleId: "sale-a", saleItemId: "line-a", quantity: 2 }));
  });
  it("never submits fractional or negative return quantities", async () => {
    await modal();
    await type("#sale-return-quantity", "1.5");
    expect(Number.isInteger(Number(document.querySelector<HTMLInputElement>("#sale-return-quantity")!.value))).toBe(true);
    await type("#sale-return-quantity", "-1");
    await act(async () => button("Confirm return").click());
    expect(state.returned).toHaveBeenCalledTimes(1);
    expect(state.returned).toHaveBeenCalledWith(expect.objectContaining({ quantity: 1 }));
  });
  it.each([
    { quantity: 5, returnedQuantity: 5 }, { quantity: 5, returnedQuantity: 6 },
    { quantity: 0, returnedQuantity: 0 }, { quantity: 1, returnedQuantity: 0, status: "returned" },
    { quantity: 1, returnedQuantity: 0, exchangedOut: true },
  ])("disables exhausted/ineligible lines in the modal: %j", async overrides => {
    await modal(line(overrides));
    expect(button("Confirm return").disabled).toBe(true);
    await act(async () => button("Confirm return").click());
    expect(state.returned).not.toHaveBeenCalled(); expect(state.exchanged).not.toHaveBeenCalled();
  });
  it("disables return confirmation on voided invoices", async () => {
    const item = line(); await modal(item, sale([item], { status: "voided" }));
    expect(button("Confirm return").disabled).toBe(true);
    await act(async () => button("Confirm return").click()); expect(state.returned).not.toHaveBeenCalled();
  });
  it("refreshes the quantity limit when previously returned units change", async () => {
    const item = line(); await modal(item); await type("#sale-return-quantity", "2");
    await modal({ ...item, returnedQuantity: 5 });
    expect(button("Confirm return").disabled).toBe(true); expect(document.querySelector<HTMLInputElement>("#sale-return-quantity")!.max).toBe("0");
  });
  it.each(["desktop", "mobile"])("%s chooses the first eligible item instead of an exhausted sold-status row", async mode => {
    const exhausted = line({ returnedQuantity: 5 }); const eligible = line({ id: "line-b", inventoryId: "stock-b", returnedQuantity: 4 });
    const entry = sale([exhausted, eligible]); const onReturnExchange = vi.fn();
    const props = { entry, entries: [entry], onReturnExchange, onDelete: vi.fn(), onEdit: vi.fn(), isLoading: false, isSelected: false, canEditSale: false, canDeleteSale: false };
    await render(mode === "desktop" ? React.createElement(SalesTable, props) : React.createElement(MobileSaleCard, props));
    const action = document.querySelector<HTMLButtonElement>('[aria-label="Return or exchange invoice SN-1"]')!;
    expect(action).not.toBeNull(); await act(async () => action.click());
    expect(onReturnExchange).toHaveBeenCalledTimes(1);
    expect(onReturnExchange).toHaveBeenCalledWith(entry, 1, eligible);
  });
  it.each(["desktop", "mobile"])("%s exposes no return actions after every quantity is returned", async mode => {
    const entry = sale([line({ returnedQuantity: 5 }), line({ id: "line-b", inventoryId: "stock-b", returnedQuantity: 5 })]);
    const props = { entry, entries: [entry], onReturnExchange: vi.fn(), onDelete: vi.fn(), onEdit: vi.fn(), isLoading: false, isSelected: false, canEditSale: false, canDeleteSale: false };
    await render(mode === "desktop" ? React.createElement(SalesTable, props) : React.createElement(MobileSaleCard, props));
    const expand = document.querySelector<HTMLButtonElement>("button[aria-expanded]")!; await act(async () => expand.click());
    expect(document.querySelectorAll('[aria-label^="Return or exchange"]')).toHaveLength(0);
  });
  it.each(["desktop", "mobile"])("%s does not bypass return permissions on otherwise eligible lines", async mode => {
    const entry = sale([line()]);
    const props = { entry, entries: [entry], onReturnExchange: vi.fn(), onDelete: vi.fn(), onEdit: vi.fn(), isLoading: false, isSelected: false, canReturnOrExchange: false, canEditSale: false, canDeleteSale: false };
    await render(mode === "desktop" ? React.createElement(SalesTable, props) : React.createElement(MobileSaleCard, props));
    expect(document.querySelectorAll('[aria-label^="Return or exchange"]')).toHaveLength(0);
  });
  it("disables exhausted invoice-selection buttons even if legacy status still says sold", async () => {
    await render(React.createElement(InvoiceModal, { isOpen: true, entry: sale([line({ returnedQuantity: 5 }), line({ id: "line-b", name: "Eligible", returnedQuantity: 4 })]), onClose: vi.fn(), showReturnExchange: true, onReturnExchange: vi.fn() }));
    const actions = [...document.querySelectorAll<HTMLButtonElement>(".pearl-sales-return-options button")];
    expect(actions).toHaveLength(2); expect(actions[0].disabled).toBe(true); expect(actions[1].disabled).toBe(false);
  });
  it.each(["ar", "en", "ckb"])("preserves direction and disabled quantity eligibility for %s", async locale => {
    state.locale = locale; await modal(line({ returnedQuantity: 5 }));
    expect(document.querySelector('[role="dialog"]')!.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    const actions = [...document.querySelectorAll<HTMLButtonElement>("button")];
    expect(actions.find(node => node.textContent?.includes(locale === "en" ? "Confirm return" : "تأكيد الإرجاع"))!.disabled).toBe(true);
  });
});
