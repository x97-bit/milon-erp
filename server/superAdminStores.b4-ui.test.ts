/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  stores: [] as any[],
  storeError: false,
  language: "ar",
  mutations: {} as Record<string, any>,
  callbacks: {} as Record<string, any>,
  refetch: vi.fn(),
  details: vi.fn(),
  queryInputs: {} as Record<string, any>,
  detailsError: false,
  pickerStores: [] as any[],
  pickerError: false,
  page: 1,
  invalidateList: vi.fn(), invalidatePicker: vi.fn(), invalidateDetails: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    isRtl: harness.language === "ar",
    text: (ar: string, en: string) => harness.language === "ar" ? ar : en,
  }),
}));
vi.mock("sonner", () => ({ toast: { success: harness.success, error: harness.error, warning: vi.fn() } }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ superAdmin: { listStores: { invalidate: harness.invalidateList }, listStorePicker: { invalidate: harness.invalidatePicker }, getStoreDetails: { invalidate: harness.invalidateDetails } } }), superAdmin: new Proxy({}, {
  get: (_target, key) => ({
    useQuery: (input: any) => {
      harness.queryInputs[String(key)] = input;
      if (key === "listStores") { harness.page = input.page; return { data: harness.storeError ? undefined : { stores: input.page === 7 ? [store("last-130")] : harness.stores, total: 130, hasMore: input.page < 7 }, isLoading: false, isError: harness.storeError, refetch: harness.refetch }; }
      if (key === "listStorePicker") return { data: { stores: harness.pickerStores, total: 130, hasMore: input.page < 7 }, isFetching: false, isError: harness.pickerError, refetch: harness.refetch };
      if (key === "listSubscriptions") return { data: { subscriptions: [] }, isLoading: false, isError: false, refetch: harness.refetch };
      if (key === "listSubscriptionPlans") return { data: { plans: [] }, isLoading: false, isError: false };
      harness.details(input);
      return { data: harness.detailsError ? undefined : { subscription: { id: "server-effective-paid", status: "suspended", endDate: "2027-01-01" }, subscriptionState: "suspended", users: [{ openId: "employee-A", username: "employee", role: "user", storeId: "A", displayName: "Synthetic employee" }], usage: { sales: 0, inventory: 0, suppliers: 0 } }, isLoading: false, isFetching: false, isError: harness.detailsError, refetch: harness.refetch };
    },
    useMutation: (callbacks: any) => {
      const id = String(key);
      harness.callbacks[id] = callbacks;
      harness.mutations[id] ??= { isPending: false, error: null, mutate: vi.fn() };
      return harness.mutations[id];
    },
  }),
}) } }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant, size, ...props }: any) => createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: ({ checked, onCheckedChange, ...props }: any) => createElement("button", {
  ...props, role: "checkbox", "aria-checked": checked === "indeterminate" ? "mixed" : checked,
  onClick: () => onCheckedChange(checked === true ? false : true),
}) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("section", { role: "dialog" }, children) : null,
  DialogContent: ({ children, ...props }: any) => createElement("div", props, children),
  DialogHeader: ({ children }: any) => createElement("header", null, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: any) => createElement(Fragment, null, children),
  SelectContent: ({ children }: any) => createElement("div", null, children),
  SelectItem: ({ children }: any) => createElement("span", null, children),
  SelectTrigger: ({ children, ...props }: any) => createElement("button", props, children),
  SelectValue: ({ placeholder }: any) => createElement("span", null, placeholder),
}));
vi.mock("@/components/StoreCombobox", () => ({ StoreCombobox: ({ id, stores, onValueChange, disabled }: any) => createElement("button", { id, disabled, onClick: () => onValueChange(stores[0]?.id) }, stores.map((store: any) => store.name).join(",")) }));
vi.mock("@/components/RoleSelector", () => ({ RoleSelector: () => null }));
import SuperAdminManagement from "@/pages/SuperAdminManagement";
let root: Root;
let host: HTMLDivElement;
const store = (id: string) => ({ subscription: { id: `paid-${id}`, status: "active", endDate: "2027-01-01" }, subscriptionState: "active", id, name: `متجر ${id}`, slug: id, isActive: true, memberCount: 2 });
async function render() { await act(async () => root.render(createElement(SuperAdminManagement))); }
async function click(button: HTMLElement | null) {
  expect(button).not.toBeNull();
  await act(async () => button!.click());
}
function named(text: string) { return [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === text) || null; }
async function input(id: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  harness.stores = [store("A")]; harness.storeError = false; harness.language = "ar";
  harness.mutations = {}; harness.callbacks = {}; harness.queryInputs = {}; harness.detailsError = false; harness.pickerError = false; harness.pickerStores = [store("independent-130")];
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("B4 Stores actual React page", () => {
  it("browses to last server page and never loads a global subscription list", async () => {
    await render();
    for (let index = 1; index < 7; index++) await click(named("التالي"));
    expect(harness.queryInputs.listStores.page).toBe(7);
    expect(host.textContent).toContain("متجر last-130");
    expect(named("التالي")?.hasAttribute("disabled")).toBe(true);
    expect(harness.queryInputs.listSubscriptions).toBeUndefined();
    expect(host.textContent).not.toContain("بدون اشتراك");
  });
  it("keeps store picker independent from visible page filters", async () => {
    await render(); await click(named("مستخدم جديد"));
    expect(host.querySelector("#milon-management-field-26")?.textContent).toContain("independent-130");
    expect(harness.queryInputs.listStorePicker.search).toBeUndefined();
    expect(harness.queryInputs.listStorePicker.status).toBeUndefined();
    await click(host.querySelector("#milon-management-field-26"));
    expect(host.textContent).toContain("المتجر المحدد:");
    expect(host.textContent).toContain("independent-130");
  });
  it("refreshes list, picker and open details after employee edit success, never on rejection", async () => {
    await render(); await click(host.querySelector('button[aria-controls="store-details-A"]'));
    expect(host.querySelector("#store-details-A")).not.toBeNull();
    await act(async () => harness.callbacks.updateUser.onError(new Error("synthetic rejection")));
    expect(harness.invalidateDetails).not.toHaveBeenCalled();
    await act(async () => harness.callbacks.updateUser.onSuccess());
    expect(harness.invalidateList).toHaveBeenCalledTimes(1);
    expect(harness.invalidatePicker).toHaveBeenCalledTimes(1);
    expect(harness.invalidateDetails).toHaveBeenCalledTimes(1);
    expect(host.querySelector("#store-details-A")).not.toBeNull();
  });
  it("refreshes the same list/detail queries for completed existing subscription mutations", async () => {
    await render(); await click(host.querySelector('button[aria-controls="store-details-A"]'));
    await act(async () => harness.callbacks.adjustSubscriptionDuration.onSuccess({ newEndDate: "2028-01-01" }));
    await act(async () => harness.callbacks.createSubscription.onSuccess());
    expect(harness.invalidateList).toHaveBeenCalledTimes(2);
    expect(harness.invalidateDetails).toHaveBeenCalledTimes(2);
    expect(host.querySelector("#store-details-A")).not.toBeNull();
  });
  it("shows canonical detail suspension instead of the list's live row", async () => {
    await render(); await click(host.querySelector('button[aria-controls="store-details-A"]'));
    expect(host.querySelector("#store-details-A")?.textContent).toContain("مجمّد");
    expect(host.querySelector("#store-details-A")?.textContent).toContain("إلغاء التجميد");
  });
  it("distinguishes detail/list/picker errors from absence and disables unsafe subscription creation", async () => {
    harness.detailsError = true; await render();
    await click(host.querySelector('button[aria-controls="store-details-A"]'));
    expect(host.querySelector("#store-details-A")?.textContent).toContain("غير محسومين");
    expect(host.querySelector("#store-details-A")?.textContent).not.toContain("بدون اشتراك");
    await click(named("اشتراك جديد"));
    expect(named("إنشاء الاشتراك")?.hasAttribute("disabled")).toBe(true);
    harness.pickerError = true; await render();
    expect(host.textContent).toContain("تعذر قراءة المتاجر للاختيار");
    harness.storeError = true; harness.language = "en"; await render();
    expect(host.textContent).toContain("Could not load stores");
    expect(host.textContent).not.toContain("No stores yet");
  });
});
