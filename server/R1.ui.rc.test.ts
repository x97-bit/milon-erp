/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ language: "en", quote: { data: { maximumRefund: 90000, maximumPayout: 30000 }, isError: false, isFetching: false } as any, returned: vi.fn(), exchanged: vi.fn(), query: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string, en: string) => state.language === "en" ? en : ar, isRtl: state.language !== "en" }) }));
vi.mock("@/lib/trpc", () => {
  const utils: any = new Proxy(() => {}, { get: () => utils });
  return { trpc: {
    permissions: { get: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }) } },
    useUtils: () => utils,
    returns: { refundQuote: { useQuery: (input: any) => { state.query(input); return state.quote; } }, create: { useMutation: () => ({ mutate: state.returned, isPending: false }) } },
    exchanges: { create: { useMutation: () => ({ mutate: state.exchanged, isPending: false }) } },
    inventory: { listReplacements: { useQuery: () => ({ data: { items: [] }, isError: false, isFetching: false }) } },
  } };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => {
  const wrap = ({ children }: any) => React.createElement("div", null, children);
  return { useDialogComposition: () => null, Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null, DialogContent: ({ children, dir }: any) => React.createElement("div", { role: "dialog", dir }, children), DialogHeader: wrap, DialogTitle: wrap, DialogDescription: wrap };
});
vi.mock("@/components/ui/select", () => {
  const wrap = ({ children }: any) => React.createElement("div", null, children);
  return { Select: wrap, SelectContent: wrap, SelectItem: wrap, SelectTrigger: wrap, SelectValue: () => null };
});
vi.mock("@/components/financial-forms/FinancialFormLayout", () => ({ FinancialFormLayout: ({ header, summary, actions, children }: any) => React.createElement("div", null, header, summary, children, actions) }));
import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
let root: Root, host: HTMLDivElement;
const props = { isOpen: true, onClose: vi.fn(), sale: { id: "sale", invoiceNumber: "SN1", status: "posted" } as any, item: { id: "item", name: "Device", quantity: 1, returnedQuantity: 0, priceDinar: 100000, priceUSD: 0, status: "sold" } as any, itemIndex: 0 };
const render = () => act(async () => root.render(React.createElement(ReturnExchangeModal, props)));
async function input(id: string, value: string) {
  const node = document.getElementById(id)!;
  await act(async () => {
    const prototype = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function confirm() { return [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(state.language === "en" ? "Confirm return" : "تأكيد الإرجاع"))!; }
beforeEach(async () => {
  vi.clearAllMocks(); state.language = "en"; state.quote = { data: { maximumRefund: 90000, maximumPayout: 30000 }, isError: false, isFetching: false };
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); await render();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("R1 refund UI", () => {
  it.each(["en", "ar", "ckb"])("shows maximum adjustment separately from collected payout and preserves %s direction", async language => {
    state.language = language; await render();
    expect(host.textContent).toContain("90,000 IQD"); expect(host.textContent).toContain("30,000 IQD");
    expect(host.querySelector('[role="dialog"]')?.getAttribute("dir")).toBe(language === "en" ? "ltr" : "rtl");
    expect(state.query).toHaveBeenCalledWith({ saleId: "sale", saleItemId: "item", quantity: 1 });
  });
  it("keeps maximum visible and disables an above-maximum manual refund", async () => {
    await input("sale-return-reason", "Return reason"); await input("sale-refund-iqd", "95000");
    expect(host.textContent).toContain("90,000 IQD"); expect(confirm().disabled).toBe(true);
    expect((document.getElementById("sale-refund-iqd") as HTMLInputElement).max).toBe("90000");
    await act(async () => confirm().click()); expect(state.returned).not.toHaveBeenCalled();
    await input("sale-refund-iqd", "80000"); expect(confirm().disabled).toBe(false);
    await act(async () => confirm().click()); expect(state.returned).toHaveBeenCalledWith(expect.objectContaining({ refundAmountDinar: 80000, refundAmountUSD: 0 }));
  });
  it.each(["error", "loading", "missing"])("fails closed while the quote is %s", async kind => {
    await input("sale-return-reason", "Return reason");
    state.quote = kind === "missing" ? { data: undefined, isError: false, isFetching: false } : { ...state.quote, isError: kind === "error", isFetching: kind === "loading" };
    await render(); expect(confirm().disabled).toBe(true);
    await act(async () => confirm().click()); expect(state.returned).not.toHaveBeenCalled();
  });
});
