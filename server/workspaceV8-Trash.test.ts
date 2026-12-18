/* @vitest-environment jsdom */
// Synthetic component DOM only: no browser, database, server caller or network.
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  list: { data: undefined as any, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() },
  stats: { data: undefined as any, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() },
  restore: vi.fn(), remove: vi.fn(), empty: vi.fn(), invalidate: vi.fn(),
  success: vi.fn(), error: vi.fn(), language: "ar",
}));
vi.mock("@/lib/trpc", () => {
  function useMutation(operation: any, options: any) {
    const [isPending, setPending] = React.useState(false);
    return {
      isPending,
      mutate: (variables: any) => {
        setPending(true);
        Promise.resolve().then(() => operation(variables)).then(
          (result) => options.onSuccess?.(result),
          (error) => options.onError?.(error),
        ).finally(() => { setPending(false); options.onSettled?.(); });
      },
    };
  }
  return { trpc: {
    useUtils: () => ({ trash: { list: { invalidate: state.invalidate }, stats: { invalidate: state.invalidate } } }),
    trash: {
      list: { useQuery: () => state.list },
      stats: { useQuery: () => state.stats },
      restore: { useMutation: (options: any) => useMutation(state.restore, options) },
      permanentDelete: { useMutation: (options: any) => useMutation(state.remove, options) },
      emptyAll: { useMutation: (options: any) => useMutation(state.empty, options) },
    },
  } };
});
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  language: state.language, isRtl: state.language === "ar",
  text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
import Trash from "@/pages/Trash";

let root: Root;
let container: HTMLDivElement;
const rows = [
  { id: "trash-a", originalId: "REF-A", itemType: "inventory", itemData: { name: "جهاز اختباري", imei: "123456789012345", priceUSD: 0, priceDinar: -500 }, deletedAt: "2026-11-20T10:00:00Z", expiresAt: "2099-12-20T10:00:00Z" },
  { id: "trash-b", originalId: "REF-B", itemType: "maintenance", itemData: { description: "وصف اختباري طويل كامل لا ينبغي اقتطاعه عند عرض السجل أو تأكيد قرار الحذف النهائي" }, deletedAt: "2026-11-20T10:00:00Z", expiresAt: "2099-12-20T10:00:00Z" },
];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function button(text: string, scope: ParentNode = document) {
  const node = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.textContent?.trim() === text);
  expect(node).toBeTruthy();
  return node!;
}
async function click(node: HTMLButtonElement) { await act(async () => node.click()); }
async function render() { await act(async () => root.render(createElement(Trash))); }
async function search(value: string) {
  const input = container.querySelector<HTMLInputElement>("#trash-search")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  Object.assign(state.list, { data: rows, isLoading: false, isError: false, isFetching: false });
  Object.assign(state.stats, { data: { total: 2, inventory: 1, purchases: 0, maintenance: 1 }, isLoading: false, isError: false, isFetching: false });
  state.restore.mockResolvedValue({ success: true });
  state.remove.mockResolvedValue({ success: true });
  state.empty.mockResolvedValue({ success: true });
  state.invalidate.mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Workspace v8 Trash bounded presentation and awaited confirmation", () => {
  it.each([["IQD", "2000.00", "6,000 IQD"], ["USD", "1.15", "3.45 USD"]])("shows the whole purchase in its original %s currency", async (purchaseCurrency, priceOriginal, total) => {
    state.list.data = [{...rows[0], itemType: "supplier_purchase", itemData: { name: "Receipt", priceOriginal, priceUSD: "0.00", purchaseCurrency, quantity: 3 }}];
    await render();
    expect(container.textContent).toContain(total);
    expect(container.textContent).not.toContain("0.00 USD");
  });
  it("retains the individual delete identity on rejection and sends only the original trash id", async () => {
    const response = deferred<{ success: boolean }>();
    state.remove.mockReturnValueOnce(response.promise);
    await render();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="حذف جهاز اختباري نهائياً"]')!);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("جهاز اختباري");
    expect(dialog.textContent).toContain("REF-A");
    expect(dialog.textContent).toContain("123456789012345");
    await click(button("حذف نهائي", dialog));
    expect(state.remove).toHaveBeenCalledWith("trash-a");
    expect(state.remove).toHaveBeenCalledTimes(1);
    expect(state.success).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(button("جارٍ الحذف…", dialog).disabled).toBe(true);
    expect(button("إلغاء", dialog).disabled).toBe(true);
    expect((container.querySelector("#trash-search") as HTMLInputElement).disabled).toBe(true);
    await click(button("جارٍ الحذف…", dialog));
    expect(state.remove).toHaveBeenCalledTimes(1);
    await act(async () => response.reject(new Error("Synthetic rejection")));
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("REF-A");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("حدث خطأ أثناء الحذف");
    expect(state.success).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("closes the delete confirmation only after confirmed success, not a success:false response", async () => {
    state.remove.mockResolvedValueOnce({ success: false });
    await render();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="حذف جهاز اختباري نهائياً"]')!);
    await click(button("حذف نهائي", document.querySelector('[role="alertdialog"]')!));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(state.success).not.toHaveBeenCalled();
    await click(button("حذف نهائي", document.querySelector('[role="alertdialog"]')!));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(state.success).toHaveBeenCalledTimes(1);
    expect(state.invalidate).toHaveBeenCalledTimes(2);
  });

  it("explains whole-trash scope even with zero search matches, waits for empty response and preserves undefined payload", async () => {
    const response = deferred<{ success: boolean }>();
    state.empty.mockReturnValueOnce(response.promise);
    await render();
    await search("no-match");
    expect(container.textContent).toContain("لا توجد نتائج مطابقة");
    expect(container.querySelector("#trash-search")).not.toBeNull();
    await click(button("إفراغ السلة بالكامل"));
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("إجمالي السلة: 2");
    expect(dialog.textContent).toContain("خارج البحث أو فلتر النوع الحالي");
    await click(button("حذف السلة بالكامل", dialog));
    expect(state.empty).toHaveBeenCalledTimes(1);
    expect(state.empty).toHaveBeenCalledWith(undefined);
    expect(state.success).not.toHaveBeenCalled();
    expect(button("جارٍ إفراغ السلة…", dialog).disabled).toBe(true);
    await act(async () => response.reject(new Error("Synthetic rejection")));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("حدث خطأ أثناء الإفراغ");
    expect(state.success).not.toHaveBeenCalled();
    expect((container.querySelector("#trash-search") as HTMLInputElement).value).toBe("no-match");
  });

  it("locks conflicting actions during restore and preserves restore payload and confirmed success callbacks", async () => {
    const response = deferred<{ success: boolean }>();
    state.restore.mockReturnValueOnce(response.promise);
    await render();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="استعادة جهاز اختباري، المرجع REF-A"]')!);
    expect(state.restore).toHaveBeenCalledWith({ trashId: "trash-a", userId: "" });
    expect(state.success).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLButtonElement>('[aria-label="حذف جهاز اختباري نهائياً"]')!.disabled).toBe(true);
    expect(button("إفراغ السلة بالكامل").disabled).toBe(true);
    await act(async () => response.resolve({ success: true }));
    expect(state.success).toHaveBeenCalledWith("تم استعادة العنصر بنجاح");
    expect(state.invalidate).toHaveBeenCalledTimes(2);
  });

  it("distinguishes unresolved, query rejection, filter-empty and confirmed empty without invented zero summary", async () => {
    Object.assign(state.list, { data: undefined, isLoading: true });
    Object.assign(state.stats, { data: undefined, isLoading: true });
    await render();
    expect(container.textContent).toContain("جارٍ تحميل ملخص المحذوفات");
    expect(container.textContent).not.toContain("سلة المحذوفات فارغة");
    Object.assign(state.list, { isLoading: false, isError: true });
    Object.assign(state.stats, { isLoading: false, isError: true });
    await render();
    expect(container.textContent).toContain("تعذر تحميل المحذوفات");
    expect(container.textContent).not.toContain("سلة المحذوفات فارغة");
    await click(button("إعادة تحميل القائمة"));
    await click(button("إعادة تحميل الملخص"));
    expect(state.list.refetch).toHaveBeenCalledTimes(1);
    expect(state.stats.refetch).toHaveBeenCalledTimes(1);
    Object.assign(state.list, { data: [], isError: false });
    Object.assign(state.stats, { data: { total: 0, inventory: 0, purchases: 0, maintenance: 0 }, isError: false });
    await render();
    expect(container.textContent).toContain("سلة المحذوفات فارغة");
    expect(state.empty).not.toHaveBeenCalled();
  });

  it("uses existing English locale and keeps complete identity, zero/signed money and mobile decision details", async () => {
    state.language = "en";
    await render();
    expect(container.querySelector('[data-milon-page="Trash"]')?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector('label[for="trash-search"]')?.textContent).toBe("Search deleted items");
    expect(container.querySelector('[aria-label="Item type"]')).not.toBeNull();
    expect(container.querySelector('table[aria-label="Deleted items"]')).not.toBeNull();
    expect(container.textContent).toContain(rows[1].itemData.description);
    const row = container.querySelector("tbody tr")!;
    expect(row.querySelector(".md\\:hidden")?.textContent).toContain("123456789012345");
    expect(row.querySelector(".sm\\:hidden")?.textContent).toContain("Expires in:");
    expect(Array.from(row.querySelectorAll('bdi[dir="ltr"]')).map((node) => node.textContent)).toContain("0 USD");
    expect(row.textContent).toContain("-500 IQD");
    state.list.isFetching = true;
    await render();
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.textContent).toContain("last successful read");
    expect(button("Empty entire trash").disabled).toBe(true);
  });
});
