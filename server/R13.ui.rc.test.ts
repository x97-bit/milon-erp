/* @vitest-environment jsdom */
// Synthetic DOM and tRPC hook fixtures only; no browser, network, database or services.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  queries: [] as any[], returns: vi.fn(), exchanges: vi.fn(), error: vi.fn(),
  refetch: vi.fn(), invalidated: vi.fn(), isError: false, isFetching: false,
  selectedQuery: { page: 1, search: "" },
}));
const rows = Array.from({ length: 76 }, (_, index) => ({ id: `stock-${index + 1}`, name: `Device ${index + 1}`, model: `Model ${index + 1}`, barcode: `barcode-${index + 1}`, status: "in_stock" }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }) } },
    useUtils: () => {
    const endpoint = { invalidate: state.invalidated };
    return { inventory: { list: endpoint, listReplacements: endpoint }, sales: { list: endpoint }, returns: { list: endpoint }, exchanges: { list: endpoint } };
  },
  inventory: {
    // Legacy hook deliberately models the old first-page bug for the before-fix reproduction.
    list: { useQuery: () => ({ data: { items: rows.slice(0, 50) } }) },
    listReplacements: { useQuery: (input: any, options: any) => {
      state.queries.push({ input, options });
      state.selectedQuery = input;
      const filtered = rows.filter((row) => `${row.name} ${row.model} ${row.barcode}`.toLowerCase().includes((input.search || "").toLowerCase()));
      return { data: { items: filtered.slice((input.page - 1) * input.limit, input.page * input.limit), pagination: { page: input.page, total: filtered.length, totalPages: Math.ceil(filtered.length / input.limit), hasPrev: input.page > 1, hasNext: input.page * input.limit < filtered.length } }, isError: state.isError, isFetching: state.isFetching, refetch: state.refetch };
    } },
  },
  returns: {
    refundQuote: { useQuery: () => ({ data: { maximumRefund: 100, maximumPayout: 100 }, isError: false, isFetching: false }) },
    create: { useMutation: () => ({ mutate: state.returns, isPending: false }) },
  },
  exchanges: { create: { useMutation: () => ({ mutate: state.exchanges, isPending: false }) } },
} }));
vi.mock("sonner", () => ({ toast: { error: state.error, success: vi.fn() } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ children, open }: any) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children, dir }: any) => createElement("div", { role: "dialog", dir }, children),
  DialogHeader: ({ children }: any) => createElement("div", null, children),
  DialogTitle: ({ children }: any) => createElement("h1", null, children),
  DialogDescription: ({ children }: any) => createElement("p", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, disabled, children }: any) => createElement("select", { id: "sale-exchange-inventory", value, disabled, onChange: (event: any) => onValueChange(event.target.value) }, createElement("option", { value: "" }, "Choose"), children),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => createElement(React.Fragment, null, children),
  SelectItem: ({ value, children }: any) => {
    const label = (node: React.ReactNode): string => React.Children.toArray(node).map(child =>
      React.isValidElement<{ children?: React.ReactNode }>(child) ? label(child.props.children) : String(child)
    ).join("");
    return createElement("option", { value }, label(children));
  },
}));
vi.mock("@/components/financial-forms/FinancialFormLayout", () => ({ FinancialFormLayout: ({ header, summary, actions, children }: any) => createElement("div", null, header, summary, children, actions) }));

import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
let root: Root;
let container: HTMLDivElement;
const props = { isOpen: true, onClose: vi.fn(), sale: { id: "sale-r13", invoiceNumber: "SN13" } as any, item: { id: "line-r13", name: "Original", quantity: 1, priceDinar: 100, priceUSD: 0 } as any, itemIndex: 0 };
async function click(text: string) {
  const button = Array.from(container.querySelectorAll("button")).find((node) => node.textContent === text);
  expect(button, `button ${text}`).toBeTruthy();
  await act(async () => button!.click());
}
async function input(id: string, value: string) {
  const element = document.getElementById(id) as HTMLInputElement;
  expect(element, `input ${id}`).toBeTruthy();
  await act(async () => {
    const prototype = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function select(value: string) {
  const element = document.getElementById("sale-exchange-inventory") as HTMLSelectElement;
  await act(async () => { element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function render() { await act(async () => root.render(createElement(ReturnExchangeModal, props))); }

beforeEach(async () => {
  vi.clearAllMocks();
  state.queries = [];
  state.isError = false;
  state.isFetching = false;
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await render();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("R13 replacement picker UI", () => {
  it("requests the server-side replacement endpoint only while exchanging, searches all stock, and reaches page four", async () => {
    expect(state.queries.at(-1)?.options.enabled).toBe(false);
    await click("Exchange");
    expect(state.queries.at(-1)).toMatchObject({ input: { page: 1, limit: 25 }, options: { enabled: true } });
    await click("Next");
    await click("Next");
    await click("Next");
    expect(state.selectedQuery.page).toBe(4);
    expect(container.textContent).toContain("Model 76");
    await input("sale-exchange-search", "barcode-76");
    expect(state.selectedQuery).toMatchObject({ page: 1, search: "barcode-76" });
    expect(container.querySelector('option[value="stock-76"]')).toBeTruthy();
  });

  it("turns return-only into the normal return form and never submits an exchange or a stale price difference", async () => {
    await click("Exchange");
    await input("sale-return-reason", "Customer changed their mind");
    await input("sale-difference-iqd", "50");
    await select("none");
    expect(container.querySelector("#sale-refund-iqd")).toBeTruthy();
    await click("Confirm return");
    expect(state.returns).toHaveBeenCalledWith(expect.objectContaining({ saleId: "sale-r13", saleItemId: "line-r13", refundAmountDinar: 0, quantity: 1, reason: "Customer changed their mind" }));
    expect(state.exchanges).not.toHaveBeenCalled();
    expect(state.error).not.toHaveBeenCalled();
  });

  it("clears a replacement when the result page changes so the hidden stale selection cannot be submitted", async () => {
    await click("Exchange");
    await input("sale-return-reason", "Replacement requested");
    await select("stock-1");
    await click("Next");
    await click("Confirm exchange");
    expect(state.exchanges).not.toHaveBeenCalled();
    expect((document.getElementById("sale-exchange-inventory") as HTMLSelectElement).value).toBe("");
  });

  it("shows query errors and retry instead of a misleading empty-stock list and blocks stale confirmation", async () => {
    await click("Exchange");
    await input("sale-return-reason", "Replacement requested");
    await select("stock-1");
    state.isError = true;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not load inventory");
    await click("Retry");
    expect(state.refetch).toHaveBeenCalled();
    await click("Confirm exchange");
    expect(state.exchanges).not.toHaveBeenCalled();
  });
});
