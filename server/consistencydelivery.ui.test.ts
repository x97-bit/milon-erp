/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedHit } from "../shared/unified";

const s = vi.hoisted(() => ({
  locale: "ar", caps: { enabled: true, write: false, roles: [] as string[], visible: ["delivery"] as string[] },
  capsError: false, listError: false, fetching: false,
  items: [] as (UnifiedHit & { deliveryInactive?: boolean })[],
  search: vi.fn(), byId: vi.fn(), selected: vi.fn(),
  permissions: { salesView: true, salesAdd: true, accountingManage: true } as Record<string, boolean>,
  companies: [] as any[], refetch: vi.fn(), settle: vi.fn(), create: vi.fn(), invalidate: vi.fn(), error: vi.fn(),
}));
vi.mock("@/lib/trpc", () => {
  const queryUtils = new Proxy({}, { get: () => ({ invalidate: s.invalidate }) });
  const mutation = (fn: any) => ({ isPending: false, isError: false, error: null, reset: vi.fn(), mutateAsync: fn });
  return { trpc: {
    unified: {
      capabilities: { useQuery: () => ({ data: s.caps, isError: s.capsError }) },
      search: { useQuery: (input: any, options: any) => {
        s.search(input, options);
        return { data: options.enabled ? { items: s.items, more: false } : undefined, isError: s.listError, isFetching: s.fetching };
      } },
    },
    useUtils: () => ({ unified: { byId: { fetch: s.byId } }, delivery: queryUtils, cashRegister: queryUtils, accounting: queryUtils }),
    delivery: {
      listCompanies: { useQuery: () => ({ data: s.companies, isFetching: false, isError: false, refetch: s.refetch }) },
      stats: { useQuery: () => ({ data: { totalPending: 10000, companiesCount: 2 }, isFetching: false, isError: false }) },
      createCompany: { useMutation: () => mutation(s.create) },
      recordSettlement: { useMutation: () => mutation(s.settle) },
    },
  } };
});
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: false, isLoading: false, permissions: s.permissions }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: s.locale, language: s.locale, isRtl: s.locale !== "en", text: (ar: string, en: string) => s.locale === "en" ? en : ar,
}) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayLocale: () => s.locale, useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((out, part, i) => out + part + (values[i] ?? ""), "") }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: s.error } }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, ...props }: any) => createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children, onOpenChange }: any) => open ? createElement("div", null, children, createElement("button", { "data-dismiss": true, onClick: () => onOpenChange(false) }, "Dismiss")) : null,
  DialogContent: ({ children, showCloseButton: _close, ...props }: any) => createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children }: any) => createElement("div", null, children),
  DialogTitle: ({ children }: any) => createElement("h2", null, children),
  DialogDescription: ({ children }: any) => createElement("p", null, children),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children }: any) => createElement("div", null, children),
  CounterPageHeader: ({ title, actions }: any) => createElement("header", null, title, actions),
  CounterPanel: ({ title, children }: any) => createElement("section", null, title, children),
  CounterToolbar: ({ children }: any) => createElement("div", null, children),
}));
import { GlobalPartySelector } from "@/components/statements/GlobalPartySelector";
import Delivery from "@/pages/Delivery";

const card = (id = "party-a", carrier = "carrier-a", inactive = true): UnifiedHit & { deliveryInactive?: boolean } => ({
  id, name: id === "party-a" ? "شركة التسوية" : "شركة أخرى", kind: "company", code: `XM-${id}`, phone: null, version: 1,
  links: [{ role: "delivery", sourceKey: `delivery:${carrier}`, name: "شركة التسوية" }], deliveryInactive: inactive,
});
let host: HTMLDivElement, root: Root;
let props: React.ComponentProps<typeof GlobalPartySelector>;
function result() { return host.querySelector<HTMLButtonElement>("button.xm-party-result")!; }
function button(text: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(n => n.textContent?.trim() === text);
  expect(found).toBeTruthy(); return found!;
}
async function mount() { await act(async () => root.render(createElement(GlobalPartySelector, props))); }
async function click(node: HTMLElement) { await act(async () => node.click()); }
async function open() {
  const trigger = host.querySelector<HTMLButtonElement>("[data-unified-selector] button[aria-expanded]");
  expect(trigger, "The unified party selector trigger must be present").not.toBeNull();
  await click(trigger!);
}
async function type(value: string) {
  await act(async () => {
    const input = host.querySelector("input[type=search]")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function deferred<T>() { let resolve!: (v: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  s.locale = "ar"; s.caps = { enabled: true, write: false, roles: [], visible: ["delivery"] };
  s.capsError = false; s.listError = false; s.fetching = false;
  s.items = [card()]; s.byId.mockResolvedValue(card());
  s.permissions = { salesView: true, salesAdd: true, accountingManage: true };
  s.companies = [
    { id: "carrier-a", name: "شركة التسوية", isActive: false, pendingBalanceDinar: 10000 },
    { id: "carrier-b", name: "شركة أخرى", isActive: false, pendingBalanceDinar: -3000 },
  ];
  s.refetch.mockImplementation(async () => ({ data: s.companies, isError: false }));
  props = { role: "delivery", context: "delivery-settlement", onSelect: s.selected };
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("B6: real settlement selector and Delivery component", () => {
  it.each(["ar", "en", "ckb"])("labels inactive companies in %s and submits the operational profile ID after fresh verification", async locale => {
    s.locale = locale; await mount(); await open();
    expect(host.querySelector("[data-unified-selector]")?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(result().textContent).toContain(locale === "en" ? "Inactive · settlement only" : locale === "ar" ? "غير نشط · للتسوية فقط" : "ناچالاک");
    expect(s.search.mock.calls.at(-1)?.[0]).toMatchObject({ kind: "company", role: "delivery", context: "delivery-settlement" });
    await click(result());
    expect(s.byId).toHaveBeenCalledWith({ id: "party-a", context: "delivery-settlement" }, { staleTime: 0, retry: false });
    expect(s.selected).toHaveBeenCalledWith("carrier-a", card());
    expect(s.settle).not.toHaveBeenCalled(); expect(s.create).not.toHaveBeenCalled();
  });
  it("does not label an active settlement profile as inactive", async () => {
    s.items = [card("party-a", "carrier-a", false)]; await mount(); await open();
    expect(result().textContent).not.toContain("غير نشط");
  });
  it("leaves ordinary delivery/new-work lookup without settlement context or selectable inactive links", async () => {
    props.context = undefined; s.items = [{ ...card(), links: [], deliveryInactive: undefined }];
    await mount(); await open();
    expect(s.search.mock.calls.at(-1)?.[0]).not.toHaveProperty("context");
    expect(result()).toBeNull(); expect(host.textContent).toContain("لا يوجد ملف متاح");
    expect(s.byId).not.toHaveBeenCalled();
  });
  it.each(["version", "link", "id", "balance"])("rejects a changed %s on exact settlement reread", async changed => {
    if (changed === "version") s.byId.mockResolvedValue({ ...card(), version: 2 });
    if (changed === "link") s.byId.mockResolvedValue(card("party-a", "carrier-b"));
    if (changed === "id") s.byId.mockResolvedValue(card("party-b"));
    if (changed === "balance") s.byId.mockRejectedValue(new Error("Company no longer eligible"));
    await mount(); await open(); await click(result());
    expect(s.selected).not.toHaveBeenCalled(); expect(host.querySelector('[role=alert]')).toBeTruthy();
  });
  it.each(["context", "disabled", "close", "query", "role"])("ignores a pending verification after %s changes", async change => {
    const pending = deferred<UnifiedHit>(); s.byId.mockReturnValue(pending.promise);
    await mount(); await open(); await click(result());
    if (change === "context") { props.context = undefined; await mount(); }
    if (change === "disabled") { props.disabled = true; await mount(); }
    if (change === "role") { s.caps.visible = []; await mount(); }
    if (change === "close") await open();
    if (change === "query") await type("بحث جديد");
    await act(async () => pending.resolve(card()));
    expect(s.selected).not.toHaveBeenCalled();
  });
  it.each(["off", "role", "caps-error", "invalid-context"])("does not enable lookup with %s", async denied => {
    if (denied === "off") s.caps.enabled = false;
    if (denied === "role") s.caps.visible = [];
    if (denied === "caps-error") s.capsError = true;
    if (denied === "invalid-context") props.role = "supplier";
    await mount(); expect(host.textContent).toBe("");
    expect(s.search.mock.calls.every(([, options]) => options.enabled === false)).toBe(true);
    expect(s.byId).not.toHaveBeenCalled();
  });
  it("keeps debounce and read failures from allowing stale selection", async () => {
    await mount(); await open(); await type("شركة");
    expect(result()).toBeNull(); expect(s.search.mock.calls.at(-1)?.[1].enabled).toBe(false);
    await act(async () => vi.advanceTimersByTime(200));
    expect(s.search.mock.calls.at(-1)?.[0].q).toBe("شركة");
    s.listError = true; await mount(); expect(result()).toBeNull();
    expect(host.querySelector('[role=alert]')).toBeTruthy(); expect(s.byId).not.toHaveBeenCalled();
  });
  it("Delivery uses settlement context only in settlement, rereads the operational ID and preserves payout semantics without writing", async () => {
    s.items = [card("party-b", "carrier-b")]; s.byId.mockResolvedValue(card("party-b", "carrier-b"));
    await act(async () => root.render(createElement(Delivery)));
    await click(button("تحصيل من الشركة")); await open(); await click(result());
    expect(s.byId).toHaveBeenCalledWith({ id: "party-b", context: "delivery-settlement" }, expect.anything());
    expect(s.refetch).toHaveBeenCalledTimes(1);
    expect((host.querySelector("#delivery-settlement-amount") as HTMLInputElement).value).toBe("3000");
    expect(host.querySelector('[role=dialog]')?.textContent).toContain("تسجيل سداد للشركة");
    expect(s.settle).not.toHaveBeenCalled(); expect(s.create).not.toHaveBeenCalled();
    await click(host.querySelector<HTMLButtonElement>("[data-dismiss]")!);
    await click(button("إضافة شركة")); await open();
    expect(s.search.mock.calls.at(-1)?.[0]).not.toHaveProperty("context");
  });
  it("Delivery refuses a company whose operational balance became zero", async () => {
    s.items = [card("party-b", "carrier-b")]; s.byId.mockResolvedValue(card("party-b", "carrier-b"));
    s.refetch.mockResolvedValue({ data: [{ ...s.companies[1], pendingBalanceDinar: 0 }], isError: false });
    await act(async () => root.render(createElement(Delivery)));
    await click(button("تحصيل من الشركة")); await open(); await click(result());
    expect(s.error).toHaveBeenCalledWith(expect.stringContaining("لا يوجد رصيد معلّق"));
    expect((host.querySelector("#delivery-settlement-amount") as HTMLInputElement).value).toBe("10000");
    expect(s.settle).not.toHaveBeenCalled();
  });
  it("Delivery cancels a pending operational read when the settlement closes", async () => {
    const pending = deferred<any>(); s.refetch.mockReturnValue(pending.promise);
    await act(async () => root.render(createElement(Delivery)));
    await click(button("تحصيل من الشركة")); await open(); await click(result());
    await click(host.querySelector<HTMLButtonElement>("[data-dismiss]")!);
    await act(async () => pending.resolve({ data: s.companies, isError: false }));
    expect(host.querySelector('[role=dialog]')).toBeNull(); expect(s.settle).not.toHaveBeenCalled();
  });
  it("Delivery does not expose settlement UI to an accounting viewer without manage", async () => {
    s.permissions.accountingManage = false;
    await act(async () => root.render(createElement(Delivery)));
    expect(host.querySelector("[aria-label^='تسجيل تحصيل']")).toBeNull();
    expect(host.querySelector("[data-unified-selector]")).toBeNull(); expect(s.settle).not.toHaveBeenCalled();
  });
});
