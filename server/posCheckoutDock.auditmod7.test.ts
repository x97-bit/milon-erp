/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const state = vi.hoisted(() => ({
  stock: [] as unknown[],
  gate: { data: { state: "open" } as unknown, isLoading: false, isError: false, refetch: () => Promise.resolve() },
  permissions: {} as Record<string, boolean>,
  locale: "en" as "en" | "ar" | "ckb",
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => ({ data: { userId: "synthetic-dock-user", ...state.permissions }, isLoading: false, isError: false }) } },
    inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: false, isError: false, refetch: () => Promise.resolve() }) } },
    cashRegister: { salesGate: { useQuery: () => state.gate } },
    debts: { accountOptions: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false }) } },
    delivery: {
      listCompanies: { useQuery: () => ({ data: [], refetch: () => Promise.resolve() }) },
      createCompany: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
  },
}));
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => ["/new-sale", vi.fn()],
  Link: ({ href, children, className }: any) => React.createElement("a", { href, className }, children),
}));
vi.mock("@/components/ui/dialog", () => {
  const strip = ({ showCloseButton: _a, onOpenAutoFocus: _b, onCloseAutoFocus: _c, ...rest }: any) => rest;
  return {
    useDialogComposition: () => null,
    Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
    DialogContent: ({ children, ...props }: any) => React.createElement("div", { role: "dialog", ...strip(props) }, children),
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
    DialogClose: ({ children, ...props }: any) => React.createElement("button", { type: "button", ...props }, children),
  };
});
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => null }));

import { SalesForm } from "@/components/SalesForm";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, WORKSPACE_LOCALE_EVENT, SHARED_LOCALE_EVENT } from "@/contexts/WorkspaceLocale";
import { loadSorani } from "@/lib/sorani";
import type { SalesFormData } from "@/types/sales";

const ITEM = { id: "dock-accessory", name: "Synthetic charger", productType: "accessory", quantity: 20, reservedQuantity: 2, salePriceDinar: 25_000, purchasePriceDinar: 15_000, totalCostDinar: 18_000, barcode: "DOCK-TEST", model: null, imei: null, color: null, storage: null };
let root: Root | undefined;
let container: HTMLDivElement | undefined;
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const pay = () => q<HTMLButtonElement>("[data-testid=pos-pay]");
const dock = () => q("[data-testid=pos-checkout-dock]");
const review = () => q("[data-testid=pos-review-dialog]");
const rows = () => document.querySelectorAll("[data-pos-line]");

async function render(onSubmit = vi.fn(() => false) as (data: SalesFormData, ids: string[]) => unknown) {
  if (state.locale === "ckb") await loadSorani();
  localStorage.setItem(WORKSPACE_LOCALE_KEY, state.locale);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await rerender(onSubmit);
}
async function rerender(onSubmit: (data: SalesFormData, ids: string[]) => unknown) {
  await act(async () => root?.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(SalesForm, { isOpen: true, onSubmit: onSubmit as any, onClose: vi.fn() }))));
}
async function type(selector: string, value: string) {
  const element = q<HTMLInputElement | HTMLSelectElement>(selector);
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
async function key(target: EventTarget, name: string, repeat = false) {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, repeat, bubbles: true, cancelable: true })); });
}
async function click(element: HTMLElement) { await act(async () => { element.click(); }); }
async function add() { await type("#pos-q", "DOCK-TEST"); await key(q("#pos-q"), "Enter"); }
async function ready() { await add(); await type("#pos-cust", "Synthetic customer"); }
function confirm() { return review().querySelector<HTMLButtonElement>(".pearl-primary")!; }

beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.locale = "en";
  state.stock = [{ ...ITEM }];
  state.permissions = Object.fromEntries(Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map(key => [key, true]));
  state.gate = { data: { state: "open", openedBy: "Synthetic owner", openedAt: new Date().toISOString() }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
  sessionStorage.setItem("authOpenId", "synthetic-dock-owner");
  sessionStorage.setItem("authRole", "store_admin");
  sessionStorage.setItem("authDisplayName", "Synthetic seller");
});
afterEach(async () => {
  // The real locale module deliberately shares Sorani across providers. Reset it
  // through its public event while the provider is mounted, not a mocked copy.
  localStorage.clear();
  localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  await act(async () => { window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null })); });
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined; container = undefined;
  sessionStorage.clear(); localStorage.clear();
  document.documentElement.classList.remove("dark");
  vi.restoreAllMocks();
});

describe("auditmod7 reachable checkout dock", () => {
  it("places the only real checkout button and net amount before long invoice/payment panels", async () => {
    await render();
    expect(document.querySelectorAll("[data-testid=pos-pay]")).toHaveLength(1);
    expect(document.querySelectorAll(".bb-pay")).toHaveLength(1);
    expect(document.querySelectorAll("[data-testid=pos-net]")).toHaveLength(1);
    expect(pay().tagName).toBe("BUTTON");
    expect(pay().type).toBe("button");
    expect(pay().closest(".pos-checkout-dock")).toBe(dock());
    expect(q("[data-testid=pos-net]").closest(".pos-checkout-dock")).toBe(dock());
    expect(dock().compareDocumentPosition(q(".pos-main")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(".pos-ctrl").contains(pay())).toBe(false);
    expect(pay().getAttribute("aria-keyshortcuts")).toBe("F9");
    expect(pay().getAttribute("aria-describedby")?.split(" ").map(id => q(`#${id}`))).toEqual([q("#pos-checkout-context"), q("#pos-checkout-reason")]);
  });

  it("keeps live net, discount, units, customer and sale type beside checkout without changing amounts", async () => {
    const submit = vi.fn(() => false);
    await render(submit); await ready(); await add(); await type("#pos-disc", "5000");
    expect(q("[data-testid=pos-net]").textContent).toBe("45,000");
    expect(dock().textContent).toContain("After 5,000 IQD discount");
    expect(q("#pos-checkout-context").textContent).toContain("2 units");
    expect(q("#pos-checkout-context").textContent).toContain("Synthetic customer");
    expect(q("#pos-checkout-context").textContent).toContain("Cash");
    expect(q(".words").textContent).toContain("Forty-five thousand Iraqi dinars");
    expect(pay().disabled).toBe(false);
    await click(pay());
    expect(submit).not.toHaveBeenCalled();
    expect(review().textContent).toContain("45,000");
    await click(confirm());
    expect(submit).toHaveBeenCalledTimes(1);
    expect((submit.mock.calls[0] as unknown as [SalesFormData])[0]).toMatchObject({ priceDinar: 45_000, discountAmount: 5_000, items: [{ quantity: 2, priceDinar: 25_000 }] });
  });

  it.each([
    ["en", "ltr", "Net total", "Review before saving"],
    ["ar", "rtl", "المبلغ الصافي", "إتمام البيع"],
    ["ckb", "rtl", "بڕی پاک", "تەواوکردنی فرۆشتن"],
  ] as const)("preserves %s dock text, direction and numeric isolation in dark mode", async (locale, direction, label, action) => {
    state.locale = locale; document.documentElement.classList.add("dark"); await render(); await add();
    expect(q("[data-testid=pos-screen]").getAttribute("dir")).toBe(direction);
    expect(q("[data-testid=pos-screen]").getAttribute("lang")).toBe(locale);
    expect(dock().textContent).toContain(label);
    expect(pay().textContent).toContain(action);
    expect(pay().textContent).toContain("F9");
    expect(q("[data-testid=pos-net]").textContent).toBe("25,000");
    expect(q(".netbox").getAttribute("aria-live")).toBe("polite");
  });

  it.each(["closed", "loading", "error"])("keeps the %s till reason with disabled checkout and blocks F9", async (kind) => {
    state.gate = { data: kind === "closed" ? { state: "closed" } : undefined, isLoading: kind === "loading", isError: kind === "error", refetch: () => Promise.resolve() };
    const submit = vi.fn(() => false); await render(submit); await ready();
    expect(pay().disabled).toBe(true);
    expect(q("#pos-checkout-reason").closest(".pos-checkout-dock")).toBe(dock());
    expect(q("#pos-checkout-reason").textContent?.trim().length).toBeGreaterThan(0);
    await key(q("#pos-cust"), "F9"); expect(submit).not.toHaveBeenCalled(); expect(review()).toBeNull();
  });

  it("explains an empty cart and a later stock conflict without moving or duplicating checkout", async () => {
    const submit = vi.fn(() => false); await render(submit);
    expect(pay().disabled).toBe(true); expect(q("#pos-checkout-reason").textContent).toContain("Add an item");
    await ready(); expect(pay().disabled).toBe(false);
    state.stock = [{ ...ITEM, quantity: 0 }]; await rerender(submit);
    expect(pay().disabled).toBe(true); expect(q("#pos-checkout-reason").textContent).toContain("stock conflict");
    await key(document.body, "F9"); expect(submit).not.toHaveBeenCalled(); expect(rows()).toHaveLength(1);
  });

  it("uses F9 from a focused input only for review and ignores repeat/F9 behind a dialog", async () => {
    const submit = vi.fn(() => false); await render(submit); await ready(); q<HTMLInputElement>("#pos-cust").focus();
    await key(q("#pos-cust"), "F9", true); expect(review()).toBeNull();
    await key(q("#pos-cust"), "F9"); expect(review()).toBeTruthy(); expect(submit).not.toHaveBeenCalled();
    expect(dock().hasAttribute("inert")).toBe(true);
    await key(document.body, "F9"); expect(submit).not.toHaveBeenCalled();
    await click(review().querySelector<HTMLButtonElement>(".dlg-foot > button")!);
    expect(dock().hasAttribute("inert")).toBe(false); expect(rows()).toHaveLength(1);
  });

  it("locks the sole checkout during server confirmation and never duplicates a rapid final submit", async () => {
    let reject!: (reason: unknown) => void;
    const submit = vi.fn(() => new Promise<boolean>((_resolve, fail) => { reject = fail; }));
    await render(submit); await ready(); await click(pay());
    await act(async () => { confirm().click(); confirm().click(); });
    expect(submit).toHaveBeenCalledTimes(1); expect(pay().disabled).toBe(true);
    expect(q("#pos-checkout-reason").textContent).toContain("Wait for server confirmation");
    expect(q(".pos-main").hasAttribute("inert")).toBe(true);
    await key(document.body, "F9"); await click(pay()); expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => reject(Object.assign(new Error("Synthetic stock refusal"), { data: { code: "CONFLICT" } })));
    expect(rows()).toHaveLength(1); expect(q<HTMLInputElement>("#pos-cust").value).toBe("Synthetic customer");
    expect(q("[data-testid=pos-success-dialog]")).toBeNull(); expect(review().textContent).toContain("cart is preserved");
    expect(q("[data-testid=pos-pending-recovery]")).toBeNull();
  });

  it("centres an invalid field below the dock while preserving transfer-reference validation", async () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: scroll });
    try {
      const submit = vi.fn(() => false); await render(submit); await ready(); await type("#pos-pay", "electronic"); await click(pay());
      expect(q("#pos-ref").getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(q("#pos-ref"));
      expect(scroll).toHaveBeenCalledWith({ block: "center", inline: "nearest" });
      expect(q("#pos-checkout-context").textContent).toContain("Electronic payment");
      expect(submit).not.toHaveBeenCalled(); expect(review()).toBeNull();
    } finally { delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView; }
  });

  it("updates dock language without dropping a customer, net or invoice line", async () => {
    await render(); await ready();
    await act(async () => { window.dispatchEvent(new CustomEvent(WORKSPACE_LOCALE_EVENT, { detail: "ar" })); });
    expect(q("[data-testid=pos-screen]").getAttribute("dir")).toBe("rtl");
    expect(dock().textContent).toContain("المبلغ الصافي");
    expect(q("#pos-checkout-context").textContent).toContain("Synthetic customer");
    expect(q("[data-testid=pos-net]").textContent).toBe("25,000"); expect(rows()).toHaveLength(1);
  });

  it("has responsive in-flow sticky CSS, safe areas, dark tokens, no clipping and a 48px CTA", () => {
    const ast = postcss.parse(readFileSync("client/src/styles/pearl-03-pos.css", "utf8"));
    const rules = (selector: string) => {
      const result: postcss.Rule[] = []; ast.walkRules(rule => { if (rule.selector === selector) result.push(rule); }); return result;
    };
    const decls = (rule: postcss.Rule) => Object.fromEntries(rule.nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
    const base = rules(".milon-pos .pos-checkout-dock").find(rule => rule.parent?.type === "root")!;
    expect(decls(base)).toMatchObject({ position: "sticky", "z-index": "35", "grid-template-areas": '"summary pay" "reason reason"', background: "var(--milon-surface, var(--panel))" });
    expect(decls(base)["inset-block-start"]).toContain("safe-area-inset-top");
    expect(decls(base)["overflow"]).toBeUndefined(); expect(decls(base)["max-block-size"]).toBeUndefined();
    const mobile = rules(".milon-pos .pos-checkout-dock").find(rule => rule.parent?.type === "atrule" && (rule.parent as postcss.AtRule).params === "(max-width: 600px)")!;
    expect(decls(mobile)).toMatchObject({ "grid-template-columns": "minmax(0, 1fr)", "grid-template-areas": '"summary" "pay" "reason"' });
    expect(rules(".dark .milon-pos .pos-checkout-dock")).toHaveLength(1);
    const action = rules(".milon-pos .pos-checkout-dock > .bb-pay")[0];
    expect(decls(action)["min-block-size"]).toBe("48px");
    expect(action.nodes.some(node => node.type === "decl" && node.prop === "min-block-size" && node.important)).toBe(true);
    expect(rules(".milon-pos .netbox").map(decls)).toContainEqual(expect.objectContaining({ direction: "ltr", "unicode-bidi": "isolate" }));
    const marginRules: postcss.Rule[] = []; ast.walkRules(rule => { if (rule.selector.includes("[aria-invalid")) marginRules.push(rule); });
    expect(marginRules.some(rule => decls(rule)["scroll-margin-block-start"]?.includes("240px"))).toBe(true);
  });
});
