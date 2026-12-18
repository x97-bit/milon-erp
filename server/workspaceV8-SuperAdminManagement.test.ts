/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript";

const harness = vi.hoisted(() => ({
  stores: [] as any[],
  storeError: false,
  language: "ar",
  mutations: {} as Record<string, any>,
  callbacks: {} as Record<string, any>,
  refetch: vi.fn(),
  details: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  createStore: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    isRtl: harness.language === "ar",
    text: (ar: string, en: string) => harness.language === "ar" ? ar : en,
  }),
}));
vi.mock("sonner", () => ({ toast: { success: harness.success, error: harness.error, warning: vi.fn() } }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({ client: { superAdmin: { createStore: { mutate: harness.createStore } } }, superAdmin: { listStores: { invalidate: harness.refetch }, listStorePicker: { invalidate: harness.refetch }, getStoreDetails: { invalidate: harness.refetch } } }), superAdmin: new Proxy({}, {
  get: (_target, key) => ({
    useQuery: (input: any) => {
      if (key === "listStores") return { data: harness.storeError ? undefined : { stores: harness.stores }, isLoading: false, isError: harness.storeError, refetch: harness.refetch };
      if (key === "listStorePicker") return { data: { stores: harness.stores, total: harness.stores.length, hasMore: false }, isFetching: false, isError: false, refetch: harness.refetch };
      if (key === "listSubscriptions") return { data: { subscriptions: [] }, isLoading: false, isError: false, refetch: harness.refetch };
      if (key === "listSubscriptionPlans") return { data: { plans: [] }, isLoading: false, isError: false };
      harness.details(input);
      return { data: { users: [], usage: { sales: 0, inventory: 0, suppliers: 0 } }, isLoading: false, isError: false, refetch: harness.refetch };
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
vi.mock("@/components/StoreCombobox", () => ({ StoreCombobox: ({ id }: any) => createElement("button", { id }, "store") }));
vi.mock("@/components/RoleSelector", () => ({ RoleSelector: () => null }));
import SuperAdminManagement from "@/pages/SuperAdminManagement";
import { clearWorkspaceLeaveGuards, confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
import { gitShowOrNull } from "./testSupport/gitBaseline";
// Approved v7 reference; comparison is skipped (visibly) when the historical commit is not reachable.
const V8_BASELINE = gitShowOrNull(process.cwd(), "83f6de6576edba0a8b22820886f2b3891b8feb22", "client/src/pages/SuperAdminManagement.tsx");

let root: Root;
let host: HTMLDivElement;
let queryClient: QueryClient;
const store = (id: string) => ({ id, name: `متجر ${id}`, slug: id, isActive: true, memberCount: 2 });
async function render() { await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, createElement(SuperAdminManagement)))); }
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
  harness.mutations = {}; harness.callbacks = {};
  harness.createStore.mockReset().mockResolvedValue({ id: "new-store" });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clearWorkspaceLeaveGuards();
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External transport forbidden"); }));
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); queryClient.clear(); expect(fetch).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Workspace v8 SuperAdminManagement presentation contracts", () => {
  it.skipIf(V8_BASELINE === null)("preserves unrelated arguments and field order, allowing only the explicit new-owner contract", () => {
    const path = "client/src/pages/SuperAdminManagement.tsx";
    const previous = V8_BASELINE!;
    const current = readFileSync(path, "utf8");
    function contracts(source: string) {
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const calls: string[] = []; const fields: string[] = [];
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && /\.(mutate|useQuery)$/.test(node.expression.getText(file))) {
          calls.push(node.expression.getText(file) + node.arguments.map(arg => arg.getText(file).replace(/\s+/g, " ")).join(","));
        }
        if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === "Input") {
          const value = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(file) === "value") as ts.JsxAttribute | undefined;
          fields.push(value?.initializer?.getText(file) ?? "");
        }
        ts.forEachChild(node, visit);
      }
      visit(file); return { calls, fields };
    }
    const before = contracts(previous), after = contracts(current);
    const oldCreate = "createStore.mutate";
    const newCreate = "utils.client.superAdmin.createStore.mutate";
    expect(after.calls.filter(call => call.startsWith(newCreate))).toHaveLength(1);
    expect(after.calls.filter(call => !call.startsWith(newCreate))).toEqual(before.calls.filter(call => !call.startsWith(oldCreate)));
    expect(before.fields.filter(field => field === "{storeFormData.ownerOpenId}")).toHaveLength(1);
    expect(after.fields.filter(field => field === "{ownerUsername}")).toHaveLength(1);
    expect(after.fields.filter(field => field === "{ownerPassword}")).toHaveLength(1);
    expect(after.fields.filter(field => field !== "{ownerPassword}").map(field => field === "{ownerUsername}" ? "{storeFormData.ownerOpenId}" : field)).toEqual(before.fields);
  });
  it("opens the exact store through its labelled native button without selecting it", async () => {
    await render();
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-controls="store-details-A"]')!;
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("#store-details-A")).not.toBeNull();
    expect(harness.details).toHaveBeenCalledWith({ storeId: "A" });
    expect(host.querySelector('[role="checkbox"][aria-label="تحديد المتجر متجر A"]')?.getAttribute("aria-checked")).toBe("false");
  });
  it("compares selected identities and keeps out-of-filter selections with unchanged bulk payload", async () => {
    await render();
    await click(host.querySelector('[role="checkbox"][aria-label="تحديد المتجر متجر A"]'));
    harness.stores = [store("B")]; await render();
    const all = () => host.querySelector<HTMLElement>('[role="checkbox"][aria-label="تحديد النتائج المعروضة"]');
    expect(all()?.getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("1 خارجها");
    await click(all());
    expect(host.textContent).toContain("تم تحديد 2 متجر");
    await click(all());
    expect(host.textContent).toContain("تم تحديد 1 متجر");
    await click([...host.querySelectorAll("button")].find(button => button.textContent?.includes("حذف المحدد")) || null);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("A");
    await click(named("تعطيل 1 متجر"));
    expect(harness.mutations.bulkDeleteStores.mutate).toHaveBeenCalledWith({ storeIds: ["A"], hardDelete: false });
    await act(async () => harness.callbacks.bulkDeleteStores.onError(new Error("رفض الاختبار")));
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    expect(host.textContent).toContain("تم تحديد 1 متجر");
    expect(harness.success).not.toHaveBeenCalled();
  });
  it("submits only the new-owner payload, prevents duplicate pending writes and clears secrets even on rejection", async () => {
    let reject!: (reason: Error) => void;
    harness.createStore.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await render(); await click(named("متجر جديد"));
    await input("milon-management-field-1", "مسودة اختبار");
    await input("milon-management-field-2", "draft-test");
    await input("milon-management-field-3", "  Owner_Test  ");
    const password = " OwnerPass123 ";
    await input("milon-management-owner-password", password);
    const submit = named("إنشاء المتجر")!;
    await act(async () => { submit.click(); submit.click(); });
    expect(harness.createStore).toHaveBeenCalledTimes(1);
    expect(harness.createStore).toHaveBeenCalledWith({
      name: "مسودة اختبار", slug: "draft-test", ownerUsername: "owner_test", ownerPassword: password,
      phone: undefined, email: undefined, address: undefined, city: undefined, country: undefined,
      currency: "IQD", secondaryCurrency: "USD", exchangeRate: "1480", taxNumber: undefined,
    });
    expect(harness.mutations.createStore).toBeUndefined();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    expect(harness.success).not.toHaveBeenCalled();
    expect(confirmWorkspaceLeave("/super-admin/management", "/super-admin")).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(named("جاري الإنشاء...")?.matches(":disabled")).toBe(true);
    expect(named("إلغاء")?.matches(":disabled")).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#milon-management-field-3")?.matches(":disabled")).toBe(true);
    expect(host.querySelector<HTMLInputElement>("#milon-management-owner-password")?.value).toBe("");
    await click(named("إلغاء"));
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => reject(new Error(`رفض الحفظ ${password}`)));
    expect(host.querySelector<HTMLInputElement>("#milon-management-field-1")?.value).toBe("مسودة اختبار");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("أعد إدخال كلمة مرور المالك");
    expect(host.textContent).not.toContain(password);
    expect(JSON.stringify(harness.error.mock.calls)).not.toContain(password);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
    expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
    expect(harness.success).not.toHaveBeenCalled();
    await click(named("إنشاء المتجر"));
    expect(harness.createStore).toHaveBeenCalledTimes(1); // Password must be re-entered.
    await input("milon-management-owner-password", password);
    await click(named("إنشاء المتجر"));
    expect(harness.createStore).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(harness.success).toHaveBeenCalledWith("تم إنشاء المتجر بنجاح");
    expect(harness.refetch).toHaveBeenCalledTimes(3);
    await click(named("متجر جديد"));
    expect(host.querySelector<HTMLInputElement>("#milon-management-field-3")?.value).toBe("");
    expect(host.querySelector<HTMLInputElement>("#milon-management-owner-password")?.value).toBe("");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });
  it.each([
    ["", "OwnerPass123"], ["owner_test", ""], ["   ", "OwnerPass123"],
    ["ab", "OwnerPass123"], ["a".repeat(101), "OwnerPass123"], ["owner-test", "OwnerPass123"],
    ["owner_test", "short1"], ["owner_test", "onlyletters"], ["owner_test", "12345678"],
    ["owner_test", "a1".repeat(65)],
  ])("rejects missing or invalid trial-style owner details (%s)", async (username, password) => {
    await render(); await click(named("متجر جديد"));
    await input("milon-management-field-1", "مسودة اختبار");
    await input("milon-management-field-2", "draft-test");
    await input("milon-management-field-3", username);
    await input("milon-management-owner-password", password);
    await click(named("إنشاء المتجر"));
    expect(harness.createStore).not.toHaveBeenCalled();
    expect(harness.error).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });
  it.each(["milon-management-field-1", "milon-management-field-2"])("still requires the original store field %s", async id => {
    await render(); await click(named("متجر جديد"));
    await input("milon-management-field-1", "مسودة اختبار");
    await input("milon-management-field-2", "draft-test");
    await input("milon-management-field-3", "owner_test");
    await input("milon-management-owner-password", "OwnerPass123");
    await input(id, "");
    await click(named("إنشاء المتجر"));
    expect(harness.createStore).not.toHaveBeenCalled();
    expect(harness.error).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["ABC", "abcdefg1"], ["A".repeat(100), "a1".repeat(64)], ["owner_test", "كلمةمرور1"],
  ])("accepts valid trial credential boundaries for %s", async (username, password) => {
    await render(); await click(named("متجر جديد"));
    await input("milon-management-field-1", "مسودة اختبار");
    await input("milon-management-field-2", "draft-test");
    await input("milon-management-field-3", username);
    await input("milon-management-owner-password", password);
    await click(named("إنشاء المتجر"));
    expect(harness.createStore).toHaveBeenCalledTimes(1);
    expect(harness.createStore.mock.calls[0][0]).toMatchObject({ ownerUsername: username.toLowerCase(), ownerPassword: password });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
  });
  it.each(["milon-management-field-3", "milon-management-owner-password"])("guards an owner-only draft without exposing %s in the prompt", async id => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await render(); await click(named("متجر جديد"));
    await input(id, id.endsWith("password") ? "OwnerPass123" : "owner_test");
    expect(confirmWorkspaceLeave("/super-admin/management", "/super-admin")).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(confirm.mock.calls)).not.toContain("OwnerPass123");
    expect(JSON.stringify(confirm.mock.calls)).not.toContain("owner_test");
    await click(named("إلغاء"));
    confirm.mockClear();
    expect(confirmWorkspaceLeave("/super-admin/management", "/super-admin")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
  it.each(["ar", "en"])("provides required labelled credential controls and clears them on Cancel in %s", async language => {
    harness.language = language;
    await render(); await click(named(language === "ar" ? "متجر جديد" : "New store"));
    const username = host.querySelector<HTMLInputElement>("#milon-management-field-3")!;
    const password = host.querySelector<HTMLInputElement>("#milon-management-owner-password")!;
    expect(username.labels?.[0]?.textContent).toBe(language === "ar" ? "اسم مستخدم المالك الجديد *" : "New owner username *");
    expect(password.labels?.[0]?.textContent).toBe(language === "ar" ? "كلمة مرور المالك الجديد *" : "New owner password *");
    expect(username.required).toBe(true); expect(password.required).toBe(true);
    expect(username.autocomplete).toBe("off"); expect(password.autocomplete).toBe("new-password");
    expect(username.minLength).toBe(3); expect(username.maxLength).toBe(100);
    expect(password.type).toBe("password"); expect(password.minLength).toBe(8); expect(password.maxLength).toBe(128);
    expect(username.spellcheck).not.toBe(true); expect(password.spellcheck).not.toBe(true);
    expect(host.querySelector(`#${username.getAttribute("aria-describedby")}`)?.textContent).toBeTruthy();
    expect(host.querySelector(`#${password.getAttribute("aria-describedby")}`)?.textContent).toBeTruthy();
    expect(host.textContent).not.toContain("OpenID");
    await input(username.id, "owner_test"); await input(password.id, "OwnerPass123");
    await click(named(language === "ar" ? "إلغاء" : "Cancel"));
    await click(named(language === "ar" ? "متجر جديد" : "New store"));
    expect(host.querySelector<HTMLInputElement>(`#${username.id}`)?.value).toBe("");
    expect(host.querySelector<HTMLInputElement>(`#${password.id}`)?.value).toBe("");
    expect(harness.createStore).not.toHaveBeenCalled();
  });
  it("keeps owner login data out of store edits and preserves the store_admin role contract", async () => {
    await render(); await click(named("متجر جديد"));
    await input("milon-management-field-3", "owner_test"); await input("milon-management-owner-password", "OwnerPass123");
    await click(named("إلغاء"));
    await click(host.querySelector('button[aria-controls="store-details-A"]'));
    await click(named("تعديل"));
    expect(host.querySelector('input[name="ownerUsername"]')).toBeNull();
    expect(host.querySelector('input[name="ownerPassword"]')).toBeNull();
    await click(named("حفظ التعديلات"));
    expect(harness.mutations.updateStore.mutate).toHaveBeenCalledWith({
      storeId: "A", name: "متجر A", slug: "A", phone: undefined, email: undefined, address: undefined,
      city: undefined, country: undefined, currency: "IQD", secondaryCurrency: "USD", exchangeRate: "1480", taxNumber: undefined,
    });
    expect(harness.createStore).not.toHaveBeenCalled();
    const source = readFileSync("client/src/pages/SuperAdminManagement.tsx", "utf8");
    expect(source).toContain('role: "admin" | "store_admin" | "user"');
    expect(source.match(/case "store_admin": return \{ label: text\("مدير المتجر", "Store administrator"\)/g)).toHaveLength(2);
    expect(source).toContain("assigning it does not transfer ownership");
    expect(source).not.toContain("storeFormData.ownerPassword");
    expect(source).not.toContain("storeFormData.ownerUsername");
    expect(source).not.toContain("trpc.superAdmin.createStore.useMutation");
    const file = ts.createSourceFile("SuperAdminManagement.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const ownerPayloadCalls: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && /\.mutate(?:Async)?$/.test(node.expression.getText(file)) && node.arguments.some(argument => /\bowner(?:Username|Password)\b/.test(argument.getText(file)))) {
        ownerPayloadCalls.push(node.expression.getText(file));
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(ownerPayloadCalls).toEqual(["utils.client.superAdmin.createStore.mutate"]);
  });
  it("distinguishes query failure from empty results and uses the existing English locale", async () => {
    harness.language = "en"; harness.storeError = true; await render();
    expect(host.querySelector('[data-milon-page="SuperAdminManagement"]')?.getAttribute("dir")).toBe("ltr");
    expect(host.textContent).toContain("Could not load stores");
    expect(host.textContent).not.toContain("No stores yet");
    await click(named("Retry")); expect(harness.refetch).toHaveBeenCalled();
  });
});
