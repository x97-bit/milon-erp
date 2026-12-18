/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PurchaseRowActions } from "@/components/purchases/PurchaseRowActions";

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
  container?.remove(); root = undefined; container = undefined;
  vi.unstubAllGlobals();
});

describe("supplier purchase row actions", () => {
  it("keeps edit visible, routes maintenance and delete through named actions", async () => {
    const onEdit = vi.fn(); const onMaintenance = vi.fn(); const onDelete = vi.fn();
    container = document.createElement("div"); document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(createElement(PurchaseRowActions, {
      canManage: true, name: "هاتف اختبار", canSendToMaintenance: true, canDelete: true, onEdit, onMaintenance, onDelete,
    })));
    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="تعديل سعر هاتف اختبار"]');
    const menu = container.querySelector<HTMLButtonElement>('button[aria-label="إجراءات هاتف اختبار"]');
    expect(edit?.textContent).toContain("تعديل السعر");
    await act(async () => edit?.click());
    expect(onEdit).toHaveBeenCalledTimes(1);
    await act(async () => menu?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const maintenance = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => item.textContent?.includes("إرسال للصيانة"));
    await act(async () => maintenance?.click());
    expect(onMaintenance).toHaveBeenCalledTimes(1);
    await act(async () => menu?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const remove = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => item.textContent?.includes("حذف هاتف اختبار"));
    await act(async () => remove?.click());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("does not expose maintenance or deletion for an already sold purchase", async () => {
    container = document.createElement("div"); document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(createElement(PurchaseRowActions, {
      canManage: true, name: "فاتورة مباعة", canSendToMaintenance: false, canDelete: false,
      onEdit: vi.fn(), onMaintenance: vi.fn(), onDelete: vi.fn(),
    })));
    expect(container.querySelector('button[aria-label="تعديل سعر فاتورة مباعة"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="إجراءات فاتورة مباعة"]')).toBeNull();
  });
});
