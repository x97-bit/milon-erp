/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { EditSalesForm } from "@/components/EditSalesForm";
import { ItemEditModal } from "@/components/ItemEditModal";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { SaleVoidDialog } from "@/components/SaleVoidDialog";
import { VoidedSalesArchive } from "@/components/VoidedSalesArchive";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry, SaleItem } from "@/types/sales";
import { ReturnExchangeModal } from "@/components/ReturnExchangeModal";
import { toast } from "sonner";

const operations = vi.hoisted(() => ({
  quote: undefined as any,
  returnOptions: {} as any,
  exchangeOptions: {} as any,
  createReturn: vi.fn(),
  createExchange: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({
    sales: { list: { invalidate: operations.invalidate } },
    returns: { list: { invalidate: operations.invalidate } },
    exchanges: { list: { invalidate: operations.invalidate } },
    inventory: { list: { invalidate: operations.invalidate }, listReplacements: { invalidate: operations.invalidate } },
  }),
  returns: {
    refundQuote: { useQuery: () => ({ data: operations.quote, isFetching: false, isError: false }) },
    create: { useMutation: (options: any) => { operations.returnOptions = options; return { mutate: operations.createReturn, isPending: false }; } },
  },
  exchanges: { create: { useMutation: (options: any) => { operations.exchangeOptions = options; return { mutate: operations.createExchange, isPending: false }; } } },
  inventory: { listReplacements: { useQuery: () => ({ data: { items: [{ id: "replacement-1", name: "Replacement" }], pagination: { totalPages: 1, hasNext: false, hasPrev: false } }, isFetching: false, isError: false }) } },
} }));
// Only the layout-dependent Select transport is replaced, not eligibility or mutations.
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<any>({});
  return {
    Select: ({ value, onValueChange, children }: any) => createElement(Context.Provider, { value: { value, onValueChange } }, children),
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectTrigger: ({ children, id }: any) => createElement("div", { id }, children),
    SelectValue: () => null,
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(Context);
      return createElement("button", { type: "button", role: "option", "data-value": value, "aria-selected": context.value === value, onClick: () => context.onValueChange(value) }, children);
    },
  };
});

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions: { salesEdit: true } }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const item: SaleItem = {
  id: "synthetic-item",
  inventoryId: "synthetic-inventory",
  model: "Synthetic device",
  name: "Synthetic device",
  color: "Silver",
  imei: "000000000000001",
  priceDinar: 120000,
  priceUSD: 0,
  quantity: 1,
};
const entry: SalesEntry & { invoiceNumber: string } = {
  id: "synthetic-sale",
  invoiceNumber: "SYNTHETIC-001",
  sellerName: "Synthetic seller",
  customerName: "Synthetic customer",
  item: "2 items",
  color: "Multiple",
  imei: item.imei || "",
  saleDate: "2026-11-21",
  priceDinar: 240000,
  priceUSD: 0,
  createdAt: new Date("2026-11-21T00:00:00Z"),
  items: [
    item,
    {
      ...item,
      id: "synthetic-item-2",
      inventoryId: "synthetic-inventory-2",
      name: "Second device",
    },
  ],
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(node: React.ReactNode, language: "ar" | "en" = "en") {
  localStorage.setItem("milon-workspace-locale", language);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement(WorkspaceLocaleProvider, null, node))
  );
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function click(element: Element) {
  await act(async () =>
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  HTMLElement.prototype.scrollIntoView ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Home v8 scoped UI contracts — DOM unit tests, not browser acceptance", () => {
  it("preserves the v7 invoice draft and awaited rejection", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const close = vi.fn();
    await render(
      createElement(EditSalesForm, {
        entry,
        isOpen: true,
        onSave: save,
        onClose: close,
      })
    );
    const form = document.querySelector("form")!;
    await act(async () =>
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      )
    );
    expect(save).toHaveBeenCalledWith(entry.id, {
      sellerName: entry.sellerName,
      customerName: entry.customerName,
      item: entry.item,
      color: entry.color,
      imei: entry.imei,
      saleDate: entry.saleDate,
      priceDinar: entry.priceDinar,
      priceUSD: entry.priceUSD,
    });
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("Synthetic rejection")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Synthetic rejection"
    );
    expect(
      document.querySelector<HTMLInputElement>("#v7-sale-customer")?.value
    ).toBe(entry.customerName);
    expect(close).not.toHaveBeenCalled();
  });
  it("blocks close, duplicate submit and editable fields until item response; rejected request keeps draft and exact payload", async () => {
    const pending = deferred();
    const save = vi.fn(() => pending.promise);
    const close = vi.fn();
    await render(
      createElement(ItemEditModal, {
        item,
        isOpen: true,
        onSave: save,
        onClose: close,
      })
    );
    const form = document.querySelector("form")!;
    const inputOrder = [
      ...form.querySelectorAll<HTMLInputElement>("input"),
    ].map(input => input.id);
    expect(inputOrder).toEqual([
      "sale-item-model",
      "sale-item-color",
      "sale-item-imei",
      "sale-item-price",
    ]);
    for (const id of inputOrder)
      expect(form.querySelector(`label[for="${id}"]`)).not.toBeNull();
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({
      model: item.model,
      color: item.color,
      imei: item.imei,
      priceDinar: item.priceDinar,
    });
    expect(
      document.querySelector<HTMLInputElement>("#sale-item-model")?.disabled
    ).toBe(true);
    await click(document.querySelector('button[aria-label="Close"]')!);
    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        })
      )
    );
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("Synthetic item rejected")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Synthetic item rejected"
    );
    expect(
      document.querySelector<HTMLInputElement>("#sale-item-model")?.value
    ).toBe(item.model);
    expect(
      document.querySelector<HTMLInputElement>("#sale-item-price")?.readOnly
    ).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });
  it("closes the item editor only after an accepted response", async () => {
    const pending = deferred();
    const close = vi.fn();
    await render(
      createElement(ItemEditModal, {
        item,
        isOpen: true,
        onSave: () => pending.promise,
        onClose: close,
      })
    );
    await act(async () =>
      document
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
    expect(close).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("requires phone item confirmation, cancellation sends nothing, confirmation retains sale id and item index", async () => {
    const deleteItem = vi.fn();
    await render(
      createElement(MobileSaleCard, {
        entry,
        onDelete: async () => undefined,
        onEdit: vi.fn(),
        onDeleteItem: deleteItem,
        isSelected: false,
      })
    );
    await click(document.querySelector('button[aria-expanded="false"]')!);
    await click(
      document.querySelector('button[aria-label="Delete Synthetic device"]')!
    );
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain(entry.invoiceNumber);
    expect(dialog.textContent).toContain(item.name);
    expect(deleteItem).not.toHaveBeenCalled();
    await click(
      [...dialog.querySelectorAll("button")].find(
        button => button.textContent === "Cancel"
      )!
    );
    expect(deleteItem).not.toHaveBeenCalled();
    await click(
      document.querySelector('button[aria-label="Delete Synthetic device"]')!
    );
    await click(
      [
        ...document
          .querySelector('[role="alertdialog"]')!
          .querySelectorAll("button"),
      ].find(button => button.textContent === "Delete")!
    );
    expect(deleteItem).toHaveBeenCalledTimes(1);
    expect(deleteItem).toHaveBeenCalledWith(entry.id, 0);
  });
  it("localizes and links date fields, announces reversed range without changing dates or callbacks", async () => {
    const from = vi.fn();
    const to = vi.fn();
    await render(
      createElement(DateRangeFilter, {
        fromDate: "2026-11-21",
        toDate: "2026-11-20",
        onFromDateChange: from,
        onToDateChange: to,
        onClear: vi.fn(),
      }),
      "ar"
    );
    const inputs = [...container!.querySelectorAll<HTMLInputElement>("input")];
    expect(inputs.map(input => input.value)).toEqual([
      "2026-11-21",
      "2026-11-20",
    ]);
    for (const input of inputs) {
      expect(
        container!.querySelector(`label[for="${input.id}"]`)
      ).not.toBeNull();
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(
        document
          .getElementById(input.getAttribute("aria-describedby")!)
          ?.getAttribute("role")
      ).toBe("alert");
    }
    expect(container!.textContent).toContain("هذا الأسبوع");
    expect(from).not.toHaveBeenCalled();
    expect(to).not.toHaveBeenCalled();
  });
  it("translates reason labels but sends the unchanged original preset and retains it on rejected void", async () => {
    const confirm = vi.fn(async () => {
      throw new Error("Synthetic void rejected");
    });
    await render(
      createElement(SaleVoidDialog, {
        invoiceNumber: entry.invoiceNumber,
        onConfirm: confirm,
        trigger: createElement("button", null, "Open"),
      })
    );
    await click(container!.querySelector("button")!);
    const select = document.querySelector("select")!;
    expect(select.options[1].textContent).toBe("Invoice recorded by mistake");
    await act(async () => {
      select.value = "تم تسجيل الفاتورة بالخطأ";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(
      [...document.querySelectorAll("button")].find(
        button => button.textContent === "Confirm void"
      )!
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("تم تسجيل الفاتورة بالخطأ");
    expect(select.value).toBe("تم تسجيل الفاتورة بالخطأ");
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "Synthetic void rejected"
    );
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  });
  it("shows archive currency values on separate lines including negatives, complete item text and semantic headers", async () => {
    await render(
      createElement(VoidedSalesArchive, {
        items: [
          {
            ...entry,
            voidedByName: "Synthetic operator",
            voidReason: "سبب محفوظ",
            voidedTotalDinar: -500,
            voidedTotalUSD: 20,
            items: entry.items!.map(item => ({
              id: item.id!,
              name: item.name!,
            })),
          },
        ],
        isLoading: false,
        isError: false,
        hasActiveFilters: false,
        page: 1,
        totalPages: 1,
        total: 1,
        onRetry: vi.fn(),
        onResetFilters: vi.fn(),
        onPageChange: vi.fn(),
      })
    );
    expect(container!.textContent).toContain("Cancellation reason");
    expect(container!.textContent).toContain("سبب محفوظ");
    expect(container!.querySelectorAll('th[scope="col"]')).toHaveLength(6);
    expect(container!.querySelector("caption")).not.toBeNull();
    expect(
      container!.querySelector('[role="region"][tabindex="0"]')
    ).not.toBeNull();
    const amounts = [...container!.querySelectorAll("bdi")].map(
      node => node.textContent
    );
    expect(amounts).toContain("-500 IQD");
    expect(amounts).toContain("20 USD");
    expect(container!.querySelector('[class*="line-clamp"]')).toBeNull();
  });
  it.each(["return", "exchange"] as const)("%s requires a verified quote, preserves the complete payload and reuses the operation key after an error", async mode => {
    operations.quote = undefined;
    const close = vi.fn();
    const success = vi.fn();
    const modal = createElement(ReturnExchangeModal, { isOpen: true, onClose: close, sale: entry, item, itemIndex: 0, onSuccess: success });
    await render(modal);
    const button = (label: string) => {
      const result = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === label);
      expect(result, label).toBeDefined();
      return result!;
    };
    const type = async (id: string, value: string) => {
      const node = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
      expect(node).not.toBeNull();
      await act(async () => {
        const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
        node.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    if (mode === "exchange") {
      await click(button("Exchange"));
      await click(document.querySelector('button[role="option"][data-value="replacement-1"]')!);
    }
    await type("sale-return-reason", "Verified reason");
    await type("sale-return-date", "2026-11-21");
    const label = mode === "return" ? "Confirm return" : "Confirm exchange";
    expect(button(label).disabled).toBe(true);
    await click(button(label));
    expect(operations.createReturn).not.toHaveBeenCalled();
    expect(operations.createExchange).not.toHaveBeenCalled();
    operations.quote = { maximumRefund: 120000, maximumPayout: 120000 };
    await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, modal)));
    expect(button(label).disabled).toBe(false);
    const mutate = mode === "return" ? operations.createReturn : operations.createExchange;
    await click(button(label));
    expect(mutate).toHaveBeenCalledOnce();
    const payload = mutate.mock.calls[0][0];
    const requestId = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(payload).toEqual(mode === "return"
      ? { requestId, saleId: entry.id, saleItemId: item.id, returnDate: "2026-11-21", reason: "Verified reason", refundAmountDinar: 0, refundAmountUSD: 0, quantity: 1, notes: "", status: "completed" }
      : { requestId, saleId: entry.id, originalItemId: item.id, newInventoryId: "replacement-1", exchangeDate: "2026-11-21", reason: "Verified reason", priceDifferenceDinar: 0, priceDifferenceUSD: 0, notes: "", status: "completed" });
    await click(button(label));
    expect(mutate).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    const options = mode === "return" ? operations.returnOptions : operations.exchangeOptions;
    await act(async () => options.onError(new Error("Synthetic rejection")));
    expect(toast.error).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect((document.getElementById("sale-return-reason") as HTMLTextAreaElement).value).toBe("Verified reason");
    await click(button(label));
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[1][0]).toEqual(payload);
    await act(async () => options.onSuccess());
    expect(success).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledOnce();
  });
  it("preserves return/exchange mutation fields and never announces deleteItem success before its unavailable result", () => {
    const source = readFileSync(
      resolve(process.cwd(), "client/src/components/ReturnExchangeModal.tsx"),
      "utf8"
    );
    const file = ts.createSourceFile(
      "modal.tsx",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    const payloads: Record<string, string[]> = {};
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "mutate" &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        payloads[node.expression.expression.getText(file)] =
          node.arguments[0].properties.map(prop =>
            prop.getText(file).replace(/\s+/g, "")
          );
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(payloads.createReturn).toEqual([
      "requestId:operationRef.current.requestId",
      "saleId:sale.id",
      "saleItemId:saleItemId",
      "returnDate:date",
      "reason",
      "refundAmountDinar:refundDinar",
      "refundAmountUSD:refundUSD",
      "quantity:returnQuantity",
      "notes",
      'status:"completed"',
      // Split refunds preserve their exact capability and non-empty allocation
      // gates; no unrestricted additional mutation fields are accepted.
      "...(splitEnabled&&parts.length?{refundAllocations:allocationPayload(parts)}:{})",
      // The optional bank selection is part of the live return contract;
      // retain its capability gate rather than ignoring additional fields.
      "...(bankEnabled&&refundBank?{bank:refundBank}:{})",
    ]);
    expect(payloads.createExchange).toEqual([
      "requestId:operationRef.current.requestId",
      "saleId:sale.id",
      "originalItemId:saleItemId",
      "newInventoryId:selectedInventoryId",
      "exchangeDate:date",
      "reason",
      "priceDifferenceDinar:priceDiffDinar",
      "priceDifferenceUSD:priceDiffUSD",
      "notes",
      'status:"completed"',
    ]);
    const home = readFileSync(
      resolve(process.cwd(), "client/src/pages/Home.tsx"),
      "utf8"
    );
    expect(home).not.toContain('toast.success("تم حذف الجهاز من الفاتورة")');
    expect(home).toContain('data-milon-page="Home"');
    expect(home).toMatch(
      /await updateEntryAsync\(id, data\);\s*setEditingEntry\(null\);\s*toast.success/
    );
  });
});
