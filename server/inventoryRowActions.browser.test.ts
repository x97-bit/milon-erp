/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InventoryRowActions } from "@/components/inventory/InventoryRowActions";
import type { InventoryItem } from "@/types/inventory";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("inventory actions", () => {
  it("offers one labeled edit and secondary actions rather than anonymous mobile icons", async () => {
    const onEdit = vi.fn();
    const onCount = vi.fn();
    const onDelete = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const item = { id: "synthetic-1", name: "جراب اختبار", productType: "accessory", status: "in_stock", quantity: 9 } as InventoryItem;
    await act(async () => root?.render(createElement(InventoryRowActions, {
      item,
      onCount,
      onMaintenance: vi.fn(),
      onEdit,
      onDelete,
    })));
    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="تعديل جراب اختبار"]');
    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="إجراءات جراب اختبار"]');
    expect(edit?.textContent).toContain("تعديل");
    expect(menu?.textContent).toContain("إجراءات");
    await act(async () => edit?.click());
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onCount).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    await act(async () => menu?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    expect(document.body.textContent).toContain("جرد فعلي");
    expect(document.body.textContent).not.toContain("إرسال للصيانة");
    expect(document.body.textContent).toContain("حذف جراب اختبار");
    const count = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((entry) => entry.textContent?.includes("جرد فعلي"));
    await act(async () => count?.click());
    expect(onCount).toHaveBeenCalledTimes(1);
    await act(async () => menu?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const remove = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((entry) => entry.textContent?.includes("حذف جراب اختبار"));
    await act(async () => remove?.click());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
  it.each([
    { status: "in_stock", itemStatus: undefined, allowed: true },
    { status: "sold", itemStatus: undefined, allowed: false },
    { status: "in_stock", itemStatus: "in_maintenance", allowed: false },
  ])("exposes phone maintenance only when available: $status / $itemStatus", async ({ status, itemStatus, allowed }) => {
    const onMaintenance = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const item = { id: "synthetic-phone", name: "هاتف اختبار", productType: "phone", status, quantity: 1, itemStatus } as InventoryItem;
    await act(async () => root?.render(createElement(InventoryRowActions, { item, onMaintenance, onCount: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() })));
    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="إجراءات هاتف اختبار"]');
    await act(async () => menu?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const action = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(entry => entry.textContent?.includes("إرسال للصيانة"));
    expect(Boolean(action)).toBe(allowed);
    expect(document.body.textContent).not.toContain("جرد فعلي");
    if (allowed) { await act(async () => action?.click()); expect(onMaintenance).toHaveBeenCalledTimes(1); }
    else expect(onMaintenance).not.toHaveBeenCalled();
  });
});
