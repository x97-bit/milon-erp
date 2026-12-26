/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisplayLocaleContext } from "@/lib/displayCopy";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { loadSorani } from "@/lib/sorani";
import { DataPagination, type PaginationData } from "@/components/DataPagination";
import { ImageUpload } from "@/components/ImageUpload";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import type { SalesEntry } from "@/types/sales";
import { MAX_UPLOAD_FILE_BYTES } from "@/lib/uploadImage";

const upload = vi.hoisted(() => ({ send: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock("@/lib/uploadImage", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/uploadImage")>(),
  uploadImage: upload.send,
}));
vi.mock("sonner", () => ({ toast: { error: upload.error, success: upload.success } }));

type Locale = "ar" | "en" | "ckb";
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  upload.send.mockReset(); upload.error.mockReset(); upload.success.mockReset();
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  // Reset the presentation provider's shared Kurdish override while its listener is mounted.
  await act(async () => { localStorage.clear(); window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null })); });
  await act(async () => root.unmount());
  container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear();
});
async function render(node: React.ReactNode, locale: Locale = "ar") {
  if (locale === "ckb") await loadSorani();
  await act(async () => root.render(createElement(DisplayLocaleContext.Provider, { value: locale }, node)));
}
function namedButton(name: string) {
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(node => node.getAttribute("aria-label") === name);
  expect(button, `button: ${name}`).toBeDefined(); return button!;
}
const pagination: PaginationData = { page: 2, limit: 25, total: 100, totalPages: 4, hasPrev: true, hasNext: true };

describe("XM-11-02 pagination names and preserved callbacks", () => {
  it.each([
    ["ar", "الصفحة السابقة", "الصفحة التالية"],
    ["en", "Previous page", "Next page"],
    ["ckb", "پەڕەی پێشوو", "پەڕەی داهاتوو"],
  ] as const)("has translated names, native focus and decorative icons in %s", async (locale, previous, next) => {
    const onPageChange = vi.fn();
    await render(createElement(DataPagination, { pagination, onPageChange }), locale);
    for (const label of [previous, next]) {
      const button = namedButton(label);
      expect(button.type).toBe("button"); expect(button.title).toBe(label);
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      button.focus(); expect(document.activeElement).toBe(button);
      expect(button.disabled).toBe(false);
    }
    await act(async () => namedButton(previous).click());
    await act(async () => namedButton(next).click());
    expect(onPageChange.mock.calls).toEqual([[1], [3]]);
    expect(container.querySelector('[role="status"]')?.textContent).toContain("2 / 4");
    expect(container.querySelector('[role="status"]')?.getAttribute("aria-live")).toBe("polite");
  });
  it.each([
    [1, false, true, "الصفحة السابقة", "الصفحة التالية", 2],
    [4, true, false, "الصفحة التالية", "الصفحة السابقة", 3],
  ] as const)("preserves disabled bounds on page %s", async (page, hasPrev, hasNext, blocked, enabled, target) => {
    const onPageChange = vi.fn();
    await render(createElement(DataPagination, { pagination: { ...pagination, page, hasPrev, hasNext }, onPageChange }));
    expect(namedButton(blocked).disabled).toBe(true);
    await act(async () => namedButton(blocked).click()); expect(onPageChange).not.toHaveBeenCalled();
    await act(async () => namedButton(enabled).click()); expect(onPageChange.mock.calls).toEqual([[target]]);
  });
  it("keeps empty lists empty and page-size control labeled", async () => {
    await render(createElement(DataPagination, { pagination: { ...pagination, total: 0 }, onPageChange: vi.fn() }));
    expect(container.childElementCount).toBe(0);
    await render(createElement(DataPagination, { pagination, onPageChange: vi.fn(), onLimitChange: vi.fn() }));
    expect(container.querySelector('[role="combobox"]')?.getAttribute("aria-label")).toBe("لكل صفحة:");
  });
  it("opens page-size selection by keyboard and resets to page 1 after choosing a size", async () => {
    const onPageChange = vi.fn(); const onLimitChange = vi.fn();
    await render(createElement(DataPagination, { pagination, onPageChange, onLimitChange }));
    const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    trigger.focus();
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(node => node.textContent === "50");
    expect(option).toBeDefined();
    await act(async () => option!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onLimitChange.mock.calls).toEqual([[50]]); expect(onPageChange.mock.calls).toEqual([[1]]);
  });
  it("updates only the polite current-page status when the caller changes page", async () => {
    const onPageChange = vi.fn();
    await render(createElement(DataPagination, { pagination, onPageChange }));
    await render(createElement(DataPagination, { pagination: { ...pagination, page: 3 }, onPageChange }));
    expect(container.querySelector('[role="status"]')?.textContent).toContain("3 / 4");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(onPageChange).not.toHaveBeenCalled();
  });
});

async function chooseFile(file: File) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  return input;
}

describe("XM-11-03 existing image actions are not hover-dependent", () => {
  it.each([360, 390, 768])("renders persistent named, wrapping controls at synthetic width %s", async width => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    const onChange = vi.fn();
    await render(createElement(ImageUpload, { value: "data:image/png;base64,eA==", onChange }));
    const change = namedButton("تغيير الصورة"); const remove = namedButton("إزالة الصورة");
    expect(change.textContent).toContain("تغيير الصورة"); expect(remove.textContent).toContain("إزالة الصورة");
    expect(change.parentElement?.className).toContain("flex-wrap");
    for (const button of [change, remove]) {
      expect(button.type).toBe("button"); expect(button.className).toContain("min-h-11");
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      for (let ancestor: HTMLElement | null = button; ancestor && ancestor !== container; ancestor = ancestor.parentElement) {
        expect(ancestor.hidden).toBe(false);
        expect(ancestor.className).not.toMatch(/opacity-0|group-hover|invisible|\bhidden\b/);
      }
      button.focus(); expect(document.activeElement).toBe(button);
    }
    expect(container.querySelector("img")?.alt).toBe("صورة المنتج");
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toBe("image/*");
    const picker = vi.spyOn(input, "click").mockImplementation(() => undefined);
    await act(async () => change.click()); expect(picker).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled(); expect(upload.send).not.toHaveBeenCalled();
    await act(async () => remove.click()); expect(onChange.mock.calls).toEqual([[null]]);
    expect(upload.send).not.toHaveBeenCalled();
  });
  it.each([
    ["en", "Change image", "Remove image", "Product image"],
    ["ckb", "گۆڕینی وێنە", "سڕینەوەی وێنە", "وێنەی بەرهەم"],
  ] as const)("localizes action names and preview in %s", async (locale, change, remove, alt) => {
    await render(createElement(ImageUpload, { value: "data:image/png;base64,eA==", onChange: vi.fn() }), locale);
    expect(namedButton(change).textContent).toContain(change); expect(namedButton(remove).textContent).toContain(remove);
    expect(container.querySelector("img")?.alt).toBe(alt);
  });
  it("rejects non-images and oversize files without upload or draft mutation", async () => {
    const onChange = vi.fn();
    await render(createElement(ImageUpload, { value: "data:image/png;base64,eA==", onChange }));
    await chooseFile(new File(["text"], "note.txt", { type: "text/plain" }));
    expect(upload.error).toHaveBeenLastCalledWith("يرجى اختيار ملف صورة فقط");
    const large = new File(["x"], "too-large.png", { type: "image/png" });
    Object.defineProperty(large, "size", { value: MAX_UPLOAD_FILE_BYTES + 1 });
    await chooseFile(large); expect(upload.error).toHaveBeenLastCalledWith("حجم الصورة يجب أن لا يتجاوز 3.5 ميجابايت");
    expect(upload.send).not.toHaveBeenCalled(); expect(onChange).not.toHaveBeenCalled();
  });
  it("locks both existing-image actions while uploading and returns only the successful URL", async () => {
    let resolve!: (value: { url: string }) => void;
    upload.send.mockImplementation(() => new Promise(done => { resolve = done; }));
    const onChange = vi.fn();
    await render(createElement(ImageUpload, { value: "data:image/png;base64,eA==", onChange }));
    const file = new File(["x"], "synthetic.png", { type: "image/png" });
    const input = await chooseFile(file);
    expect(upload.send.mock.calls).toEqual([[file, "synthetic.png"]]);
    expect(namedButton("تغيير الصورة").disabled).toBe(true); expect(namedButton("إزالة الصورة").disabled).toBe(true); expect(input.disabled).toBe(true);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("جاري الرفع...");
    await act(async () => namedButton("إزالة الصورة").click()); expect(onChange).not.toHaveBeenCalled();
    await act(async () => resolve({ url: "/manus-storage/synthetic.png" }));
    expect(onChange.mock.calls).toEqual([["/manus-storage/synthetic.png"]]);
    expect(input.value).toBe(""); expect(namedButton("تغيير الصورة").disabled).toBe(false);
    expect(namedButton("إزالة الصورة").disabled).toBe(false); expect(upload.success).toHaveBeenCalledOnce();
  });
  it("preserves the existing image on failure and allows retry", async () => {
    upload.send.mockRejectedValue(new Error("synthetic upload failure"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onChange = vi.fn();
    await render(createElement(ImageUpload, { value: "data:image/png;base64,eA==", onChange }));
    await chooseFile(new File(["x"], "synthetic.png", { type: "image/png" }));
    expect(onChange).not.toHaveBeenCalled(); expect(upload.error).toHaveBeenCalledOnce();
    expect(namedButton("تغيير الصورة").disabled).toBe(false); expect(namedButton("إزالة الصورة").disabled).toBe(false);
  });
});

const sale = { id: "synthetic-sale", invoiceNumber: "SYN-UX-1", sellerName: "بائع اصطناعي", customerName: "زبون اصطناعي", item: "هاتف اختبار", priceDinar: 100000, priceUSD: 0, saleDate: "2026-12-24", saleType: "cash", paymentMethod: "cash", status: "sold" } as SalesEntry;
async function renderCard(entry: SalesEntry, locale: Locale = "ar", permitted = false) {
  if (locale === "ckb") { await loadSorani(); localStorage.setItem("milon-shared-locale", "ckb"); }
  else localStorage.setItem("milon-workspace-locale", locale);
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, { children: createElement(MobileSaleCard, {
    entry, isSelected: false, onDelete: vi.fn(), onEdit: vi.fn(), canEditSale: permitted, canDeleteSale: permitted, canReturnOrExchange: permitted,
  }) })));
}

describe("XM-11-05 mobile profit is display-only and distinguishes known zero", () => {
  it.each([
    [0, "0 IQD", ""], [1200, "+1,200 IQD", "pearl-sales-profit"], [-1200, "-1,200 IQD", "pearl-sales-loss"],
  ] as const)("shows profit %s without changing the synthetic invoice", async (profit, display, color) => {
    const entry = Object.freeze({ ...sale, profit });
    await renderCard(entry);
    const financial = container.querySelector(".pearl-sales-mobile-financial")!;
    expect(financial.querySelector("dt")?.textContent).toBe("الربح");
    expect(financial.querySelector("dd")?.textContent?.trim()).toBe(display);
    expect(financial.querySelector("dd")?.className).toBe(color);
    expect(financial.querySelector("bdi")?.dir).toBe("ltr"); expect(entry.profit).toBe(profit);
    expect(container.querySelector("footer")?.querySelectorAll("button").length).toBe(0);
  });
  it.each([null, undefined])("does not substitute 0 for missing profit %s", async profit => {
    await renderCard({ ...sale, profit } as SalesEntry);
    expect(container.querySelector(".pearl-sales-mobile-financial")?.textContent).not.toContain("الربح");
    expect(container.querySelector(".pearl-sales-mobile-financial")?.querySelector("dd")).toBeNull();
  });
  it.each([["en", "Profit"], ["ckb", "قازانج"]] as const)("preserves localized profit labels in %s", async (locale, label) => {
    await renderCard({ ...sale, profit: 0 }, locale);
    expect(container.querySelector(".pearl-sales-mobile-financial dt")?.textContent).toBe(label);
    expect(container.querySelector(".pearl-sales-mobile-financial dd")?.textContent?.trim()).toBe("0 IQD");
  });
  it("retains edit and void controls only for an explicitly permitted caller", async () => {
    await renderCard({ ...sale, profit: 0 }, "ar", true);
    expect(namedButton("تعديل الفاتورة SYN-UX-1")).toBeDefined();
    expect(namedButton("إلغاء الفاتورة SYN-UX-1")).toBeDefined();
  });
});
