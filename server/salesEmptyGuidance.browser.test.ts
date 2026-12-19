/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SalesTable } from "@/components/SalesTable";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(filtered: boolean, reset = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(SalesTable, {
    entries: [], isLoading: false, onDelete: async () => undefined, onEdit: () => undefined,
    hasActiveFilters: filtered, onResetFilters: reset,
  })));
  return reset;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  vi.unstubAllGlobals();
});

describe("sales register empty-state guidance", () => {
  it("does not point to an inaccessible or nonexistent tab when the current page has no invoices", async () => {
    await render(false);
    expect(container?.textContent).toContain("لا توجد فواتير نشطة");
    expect(container?.textContent).not.toContain('تبويب "بيع جديد"');
    expect(container?.querySelectorAll("a")).toHaveLength(0);
  });
  it("distinguishes zero matching invoices and resets the filters explicitly", async () => {
    const reset = await render(true);
    expect(container?.textContent).toContain("لا توجد نتائج مطابقة");
    const button = Array.from(container?.querySelectorAll("button") || []).find((item) => item.textContent?.includes("مسح الفلاتر"));
    await act(async () => button?.click());
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
