// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  language: "ar",
  loading: false,
  suppliers: [
    {
      id: "supplier-a",
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظات تجريبية",
      createdAt: "2026-11-21",
    },
  ],
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { suppliersManage: true } }) }));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: state.suppliers,
    isLoading: state.loading,
    addSupplier: state.add,
    updateSupplier: state.update,
    deleteSupplier: state.remove,
  }),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("@/lib/scanSounds", () => ({
  playPageFlipOpenSound: vi.fn(),
  playPageFlipCloseSound: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error },
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, variant: _variant, size: _size, ...props }: any) =>
    createElement("button", props, children),
  buttonVariants: () => "",
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => createElement("input", props),
}));
vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: any) =>
    createElement("label", props, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) =>
    createElement("div", { className }, children),
  CounterPageHeader: ({ title, subtitle, actions }: any) =>
    createElement(
      "header",
      null,
      createElement("h1", null, title),
      subtitle,
      actions
    ),
  CounterPanel: ({ title, children, actions, className }: any) =>
    createElement(
      "section",
      { className },
      createElement("h2", null, title),
      actions,
      children
    ),
  CounterToolbar: ({ label, children, className }: any) =>
    createElement("div", { "aria-label": label, className }, children),
}));

import Suppliers from "@/pages/Suppliers";
let root: Root;
let container: HTMLDivElement;
const input = (id: string) =>
  document.getElementById(`pearl05-supplier-${id}`) as HTMLInputElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    node => node.textContent?.trim() === label
  )!;
const labelledButton = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
async function render() {
  await act(async () => root.render(createElement(Suppliers)));
}
async function click(node: HTMLButtonElement) {
  await act(async () => {
    node.focus();
    node.click();
  });
}
async function type(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input(id), value);
    input(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function escape() {
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    await new Promise(resolve => setTimeout(resolve, 5));
  });
}
async function submit() {
  await act(async () =>
    dialog()!
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", state.fetch);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  state.language = "ar";
  state.loading = false;
  state.suppliers = [
    {
      id: "supplier-a",
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظات تجريبية",
      createdAt: "2026-11-21",
    },
  ];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  expect(state.fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("Suppliers v8 narrow presentation and draft contracts", () => {
  it("does not announce empty data or zero counts while the initial read is loading", async () => {
    state.suppliers = [];
    state.loading = true;
    await render();
    expect(container.textContent).toContain("جارٍ تحميل الموردين");
    expect(container.textContent).not.toContain("لا يوجد موردون مسجلون");
    expect(container.textContent).not.toContain("0");
    expect(
      container.querySelector('input[aria-label="بحث في الموردين"]')
    ).toBeTruthy();
    state.loading = false;
    await render();
    expect(container.textContent).toContain("لا يوجد موردون مسجلون");
    expect(state.add).not.toHaveBeenCalled();
  });

  it("focuses the name, closes edit with Escape, restores the opener and clears all fields for a new task", async () => {
    await render();
    const opener = labelledButton("تعديل المورد مورد تجريبي");
    await click(opener);
    expect(document.activeElement).toBe(input("name"));
    expect(dialog()!.getAttribute("aria-labelledby")).toBe(
      "pearl05-supplier-title"
    );
    await type("notes", "مسودة تعديل غير محفوظة");
    await escape();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
    await click(button("إضافة مورد"));
    expect(dialog()!.textContent).toContain("إضافة مورد جديد");
    for (const id of ["name", "phone", "email", "address", "notes"])
      expect(input(id).value).toBe("");
    expect(state.add).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
  });

  it("keeps a locally rejected required-fields draft open without changing validation or sending a request", async () => {
    await render();
    await click(button("إضافة مورد"));
    await type("name", "مسودة مورد");
    await type("notes", "تبقى بعد رفض الحقول المطلوبة");
    await submit();
    expect(dialog()).toBeTruthy();
    expect(input("name").value).toBe("مسودة مورد");
    expect(input("notes").value).toBe("تبقى بعد رفض الحقول المطلوبة");
    expect(state.error).toHaveBeenCalledWith("يرجى ملء الحقول المطلوبة");
    expect(state.add).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    expect(input("name").required).toBe(true);
    expect(input("phone").required).toBe(true);
    expect(input("email").type).toBe("email");
  });

  it("keeps the existing create and update payload shapes and protected field order", async () => {
    await render();
    await click(button("إضافة مورد"));
    const payload = {
      name: "مورد جديد",
      phone: "+964 770 111 2222",
      email: "new@example.test",
      address: "بغداد",
      notes: "ملاحظة",
    };
    for (const [id, value] of Object.entries(payload)) await type(id, value);
    expect(
      [...dialog()!.querySelectorAll("input")].map(node => node.id)
    ).toEqual(
      ["name", "phone", "email", "address", "notes"].map(
        id => `pearl05-supplier-${id}`
      )
    );
    await submit();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenCalledWith(payload);
    await click(labelledButton("تعديل المورد مورد تجريبي"));
    await type("notes", "ملاحظة معدّلة");
    await submit();
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update).toHaveBeenCalledWith("supplier-a", {
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظة معدّلة",
    });
    // Awaited server-result semantics are NOT claimed: the protected store exposes fire-and-forget mutations.
  });

  it("uses the existing English locale, preserves the phone value and shows deletion identity without deleting on cancel", async () => {
    state.language = "en";
    await render();
    expect(
      container
        .querySelector('[data-milon-page="Suppliers"]')!
        .getAttribute("dir")
    ).toBe("ltr");
    expect(
      container.querySelector('[role="region"]')!.getAttribute("tabindex")
    ).toBe("0");
    expect(container.querySelector("caption")!.textContent).toContain(
      "Suppliers matching the search"
    );
    await click(button("Add supplier"));
    expect(dialog()!.getAttribute("lang")).toBe("en");
    expect(input("phone").type).toBe("tel");
    expect(input("phone").inputMode).toBe("tel");
    expect(input("phone").autocomplete).toBe("tel");
    await type("phone", "+964 770 123 4567");
    expect(input("phone").value).toBe("+964 770 123 4567");
    await click(button("Cancel"));
    await click(labelledButton("Delete supplier مورد تجريبي"));
    const confirmation = document.querySelector('[role="alertdialog"]')!;
    expect(confirmation.textContent).toContain("مورد تجريبي");
    expect(confirmation.querySelector('bdi[dir="ltr"]')!.textContent).toBe(
      "+964 770 123 4567"
    );
    expect(confirmation.textContent).toContain("This action cannot be undone.");
    await click(button("Cancel"));
    expect(state.remove).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
  });
});
