// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { trpc } from "@/lib/trpc";

const state = vi.hoisted(() => ({
  language: "ar",
  loading: false,
  fetching: false,
  readError: false,
  saving: false,
  permissions: { suppliersManage: true, purchasesView: true },
  suppliers: [
    {
      id: "supplier-a",
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظات تجريبية",
      createdAt: "2026-11-21",
      preferredCurrency: "IQD",
    },
  ],
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions }) }));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: state.suppliers,
    isLoading: state.loading,
    isFetching: state.fetching,
    isError: state.readError,
    isSaving: state.saving,
    refetch: vi.fn(),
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
let queryClient: QueryClient;
let rpcClient: ReturnType<typeof trpc.createClient>;
let rpcCalls: string[];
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
  await act(async () => root.render(createElement(trpc.Provider, {
    client: rpcClient,
    queryClient,
    children: createElement(QueryClientProvider, { client: queryClient }, createElement(Suppliers)),
  })));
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
  state.fetching = state.readError = state.saving = false;
  state.permissions = { suppliersManage: true, purchasesView: true };
  state.add.mockReset().mockResolvedValue({ id: "new-supplier" });
  state.update.mockReset().mockResolvedValue({ id: "supplier-a" });
  state.remove.mockReset().mockResolvedValue({ success: true });
  state.suppliers = [
    {
      id: "supplier-a",
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظات تجريبية",
      createdAt: "2026-11-21",
      preferredCurrency: "IQD",
    },
  ];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  rpcCalls = [];
  rpcClient = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
    rpcCalls.push(`${op.type}:${op.path}`);
    if (op.type !== "query" || op.path !== "v2Capabilities" || op.input != null) {
      observer.error(new Error("Unexpected supplier RPC in isolated test") as never);
      return;
    }
    // Positive capability, but this role has no accountingView/suppliersView grant.
    observer.next({ result: { data: ["advances"] } });
    observer.complete();
  })] });
});
afterEach(async () => {
  try {
    expect(container.hasChildNodes()).toBe(true);
    expect(container.textContent).not.toContain("سلف المورد الحالية");
    expect(container.textContent).not.toContain("Current supplier advances");
    expect(rpcCalls).toEqual(["query:v2Capabilities"]);
    expect(state.fetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    queryClient.clear();
    container.remove();
    vi.unstubAllGlobals();
  }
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
    await type("name", "   ");
    await type("notes", "تبقى بعد رفض الحقول المطلوبة");
    await submit();
    expect(dialog()).toBeTruthy();
    expect(input("name").value).toBe("   ");
    expect(input("notes").value).toBe("تبقى بعد رفض الحقول المطلوبة");
    expect(state.error).toHaveBeenCalledWith("يرجى ملء الحقول المطلوبة");
    expect(state.add).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    expect(input("name").required).toBe(true);
    // The current shared supplier schema permits an omitted phone, not an omitted name.
    expect(input("phone").required).toBe(false);
    expect(input("email").type).toBe("email");
  });

  it("accepts a named supplier without an optional phone and keeps all other payload fields", async () => {
    await render();
    await click(button("إضافة مورد"));
    await type("name", "مسودة مورد");
    await type("notes", "الهاتف اختياري");
    await submit();
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenCalledWith({ name: "مسودة مورد", phone: "", email: "", address: "", notes: "الهاتف اختياري", preferredCurrency: "USD" });
    expect(state.error).not.toHaveBeenCalled();
    expect(state.success).toHaveBeenCalledWith("تم إضافة المورد بنجاح");
    expect(dialog()).toBeNull();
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
    expect(state.add).toHaveBeenCalledWith({ ...payload, preferredCurrency: "USD" });
    await click(labelledButton("تعديل المورد مورد تجريبي"));
    expect((document.getElementById("pearl05-supplier-currency") as HTMLSelectElement).value).toBe("IQD");
    await type("notes", "ملاحظة معدّلة");
    await submit();
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update).toHaveBeenCalledWith("supplier-a", {
      name: "مورد تجريبي",
      phone: "+964 770 123 4567",
      email: "supplier@example.test",
      address: "عنوان تجريبي",
      notes: "ملاحظة معدّلة",
      preferredCurrency: "IQD",
    });
    expect(state.success).toHaveBeenCalledWith("تم تحديث المورد بنجاح");
    expect(dialog()).toBeNull();
  });

  it("preserves a rejected valid draft and retries the exact fields successfully without premature success", async () => {
    state.add.mockRejectedValueOnce(new Error("تعذر حفظ المورد"));
    await render();
    await click(button("إضافة مورد"));
    const payload = { name: "مورد كامل", phone: "+964 770 111 2222", email: "full@example.test", address: "بغداد", notes: "تبقى بعد فشل الحفظ" };
    for (const [id, value] of Object.entries(payload)) await type(id, value);
    await submit();
    expect(dialog()).toBeTruthy();
    for (const [id, value] of Object.entries(payload)) expect(input(id).value).toBe(value);
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenLastCalledWith({ ...payload, preferredCurrency: "USD" });
    expect(state.success).not.toHaveBeenCalled();
    expect(state.error).toHaveBeenCalledWith("تعذر حفظ المورد");
    await submit();
    expect(state.add).toHaveBeenCalledTimes(2);
    expect(state.add).toHaveBeenLastCalledWith({ ...payload, preferredCurrency: "USD" });
    expect(state.success).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("waits for a confirmed save, blocks duplicate submits and keeps the pending draft open", async () => {
    let resolve!: (value: unknown) => void;
    state.add.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    await render();
    await click(button("إضافة مورد"));
    await type("name", "مورد قيد الحفظ");
    await type("phone", "+964 770 111 2222");
    await submit();
    expect(dialog()).toBeTruthy();
    expect(dialog()!.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(state.success).not.toHaveBeenCalled();
    await submit();
    await escape();
    expect(dialog()).toBeTruthy();
    expect(state.add).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ id: "saved-supplier" }));
    expect(dialog()).toBeNull();
    expect(state.success).toHaveBeenCalledTimes(1);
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
