/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MigrateData from "@/pages/MigrateData";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

const mocks = vi.hoisted(() => ({
  supplier: vi.fn(),
  inventory: vi.fn(),
  sale: vi.fn(),
  invalidations: { sales: vi.fn(), inventory: vi.fn(), suppliers: vi.fn() },
  success: vi.fn(),
  error: vi.fn(),
  exact: vi.fn(), receipt: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      client: {inventory:{findAvailableExact:{query:mocks.exact}},sales:{receiptStatus:{query:mocks.receipt}}},
      sales: { list: { invalidate: mocks.invalidations.sales } },
      inventory: { list: { invalidate: mocks.invalidations.inventory } },
      suppliers: { list: { invalidate: mocks.invalidations.suppliers } },
    }),
    sales: { create: { useMutation: () => ({ mutateAsync: mocks.sale }) } },
    inventory: { create: { useMutation: () => ({ mutateAsync: mocks.inventory }) } },
    suppliers: { create: { useMutation: () => ({ mutateAsync: mocks.supplier }) } },
  },
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

const supplier = { name: "Synthetic supplier", phone: "00000000000", email: "demo@example.invalid", address: "Synthetic address", notes: "Synthetic only" };
const item = { model: "Synthetic phone", color: "Silver", imei: "000000000000001", storage: "128GB", purchasePriceDinar: 100000, purchasePriceUSD: 0, notes: "Synthetic only" };
const sale = { sellerName: "Synthetic seller", customerName: "Synthetic customer", customerPhone: "00000000000", saleDate: "2026-11-21", warrantyPeriod: "20days", warrantyNotes: "Synthetic only", items: [{ model: "Synthetic phone", color: "Silver", imei: "000000000000001", storage: "128GB", priceDinar: 120000, priceUSD: 0 }] };
let root: Root | undefined;
let container: HTMLDivElement | undefined;
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function seed() {
  localStorage.setItem("milon-suppliers", JSON.stringify([supplier]));
  localStorage.setItem("milon-inventory", JSON.stringify([item]));
  localStorage.setItem("milon-sales", JSON.stringify([sale]));
}
async function render(language: "ar" | "en" = "ar") {
  localStorage.setItem("milon-workspace-locale", language);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, createElement(MigrateData))));
}
function button(label: string) {
  const result = [...container!.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label);
  expect(result, `Button: ${label}`).toBeDefined();
  return result!;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
const scan = "فحص البيانات المحلية";
const start = "بدء النقل";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", "synthetic-user");
  mocks.supplier.mockResolvedValue(undefined);
  mocks.inventory.mockResolvedValue(undefined);
  mocks.sale.mockResolvedValue(undefined);
  mocks.exact.mockResolvedValue({id:"migrated-stock"}); mocks.receipt.mockResolvedValue({state:"unknown"});
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Workspace v8 MigrateData bounded UI state", () => {
  it("retries an unknown saved operation with its exact identity without inspecting changed stock",async()=>{
    const payload={...sale,requestId:crypto.randomUUID(),items:[{...sale.items[0],inventoryId:"old-stock",productType:"phone",name:"Synthetic phone",quantity:1}]};
    localStorage.setItem("milon-sales",JSON.stringify([{...sale,requestId:payload.requestId,xmMigration:{scope:":synthetic-user",payload}}]));
    await render();await click(scan);await click(start);
    expect(mocks.receipt).toHaveBeenCalledWith(payload);expect(mocks.sale).toHaveBeenCalledWith(payload);expect(mocks.exact).not.toHaveBeenCalled();
  });
  it("refuses to send a saved operation owned by a different actor or store",async()=>{
    localStorage.setItem("milon-sales",JSON.stringify([{...sale,requestId:crypto.randomUUID(),xmMigration:{scope:"other-store:other-user",payload:sale}}]));
    await render();await click(scan);await click(start);
    expect(mocks.sale).not.toHaveBeenCalled();expect(mocks.receipt).not.toHaveBeenCalled();expect(button("انتهت المحاولة مع أخطاء").disabled).toBe(true);
  });
  it("does not submit a financial sale when persisting its identity fails",async()=>{
    localStorage.setItem("milon-sales",JSON.stringify([sale]));await render();await click(scan);
    const original=Storage.prototype.setItem;vi.spyOn(Storage.prototype,"setItem").mockImplementation(function(key,value){if(key==="milon-sales")throw Error("quota");return original.call(this,key,value)});
    await click(start);expect(mocks.sale).not.toHaveBeenCalled();expect(mocks.exact).not.toHaveBeenCalled();expect(button("انتهت المحاولة مع أخطاء").disabled).toBe(true);
  });
  it("reconciles a persisted committed migration after reopening without resending or resolving sold stock",async()=>{
    const payload={...sale,requestId:crypto.randomUUID(),items:[{...sale.items[0],inventoryId:"sold-stock",productType:"phone",name:"Synthetic phone",quantity:1}]};
    localStorage.setItem("milon-sales",JSON.stringify([{...sale,requestId:payload.requestId,xmMigration:{scope:":synthetic-user",payload}}]));
    mocks.receipt.mockResolvedValue({state:"committed",result:{id:"committed"}});
    await render();await click(scan);await click(start);
    expect(mocks.receipt).toHaveBeenCalledWith(payload);expect(mocks.sale).not.toHaveBeenCalled();expect(mocks.exact).not.toHaveBeenCalled();
    expect(button("تم النقل بنجاح").disabled).toBe(true);
  });
  it("awaits each group, freezes the scanned snapshot, and keeps all three payloads unchanged", async () => {
    seed();
    const supplierRequest = deferred();
    const inventoryRequest = deferred();
    const saleRequest = deferred();
    mocks.supplier.mockReturnValue(supplierRequest.promise);
    mocks.inventory.mockReturnValue(inventoryRequest.promise);
    mocks.sale.mockReturnValue(saleRequest.promise);
    await render();
    await click(scan);
    mocks.success.mockClear();
    await click(start);
    expect(mocks.supplier).toHaveBeenCalledOnce();
    expect(mocks.supplier).toHaveBeenCalledWith(supplier);
    expect(mocks.inventory).not.toHaveBeenCalled();
    expect(mocks.sale).not.toHaveBeenCalled();
    expect(button(scan).disabled).toBe(true);
    expect(button("جارٍ النقل…").disabled).toBe(true);
    expect(container!.querySelector("ol")?.getAttribute("aria-busy")).toBe("true");
    expect(container!.querySelector('[role="status"]')?.textContent).toContain("الموردون");
    expect(mocks.success).not.toHaveBeenCalled();
    // A changed browser value cannot replace the in-flight scan.
    localStorage.setItem("milon-suppliers", "[]");
    await click(scan);
    expect(container!.querySelector("dl")?.textContent).toContain("الموردون1");
    await act(async () => supplierRequest.resolve());
    expect(mocks.inventory).toHaveBeenCalledOnce();
    expect(mocks.inventory).toHaveBeenCalledWith({ name: item.model, productType: "phone", ...item });
    expect(mocks.sale).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="status"]')?.textContent).toContain("المخزون");
    await act(async () => inventoryRequest.resolve());
    expect(mocks.sale).toHaveBeenCalledOnce();
    const saved = JSON.parse(localStorage.getItem("milon-sales")!)[0];
    expect(saved.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved.xmMigration.scope).toBe(":synthetic-user");
    expect(mocks.sale).toHaveBeenCalledWith({ ...sale, requestId:saved.requestId, items:[{...sale.items[0],inventoryId:"migrated-stock",productType:"phone",name:"Synthetic phone",quantity:1}] });
    expect(saved.xmMigration.payload).toEqual(mocks.sale.mock.calls[0][0]);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="status"]')?.textContent).toContain("المبيعات");
    await act(async () => saleRequest.resolve());
    expect(mocks.success).toHaveBeenCalledOnce();
    expect(mocks.success).toHaveBeenCalledWith("تم نقل البيانات بنجاح!");
    expect(button("تم النقل بنجاح").disabled).toBe(true);
    expect(container!.querySelector("ol")?.getAttribute("aria-busy")).toBe("false");
    for (const invalidate of Object.values(mocks.invalidations)) expect(invalidate).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem("milon-sales")!)[0].xmMigration.payload).toEqual(mocks.sale.mock.calls[0][0]);
    expect(localStorage.getItem("milon-inventory")).toBe(JSON.stringify([item]));
  });

  it("never reports total success after a rejected group and cannot blindly replay saved records", async () => {
    seed();
    mocks.supplier.mockRejectedValue(new Error("Synthetic rejection"));
    await render();
    await click(scan);
    mocks.success.mockClear();
    await click(start);
    expect(mocks.inventory).toHaveBeenCalledOnce();
    expect(mocks.sale).toHaveBeenCalledOnce();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith("انتهت محاولة النقل مع أخطاء. راجع حالة المجموعات.");
    expect(container!.textContent).toContain("قد تكون بعض سجلات المجموعة المتعثرة قد حُفظت");
    expect(container!.textContent).not.toContain("جميع بياناتك الآن محفوظة بشكل آمن في قاعدة البيانات.");
    expect(button("انتهت المحاولة مع أخطاء").disabled).toBe(true);
    expect(button(scan).disabled).toBe(true);
    await click("انتهت المحاولة مع أخطاء");
    await click(scan);
    expect(mocks.supplier).toHaveBeenCalledOnce();
    expect(mocks.inventory).toHaveBeenCalledOnce();
    expect(mocks.sale).toHaveBeenCalledOnce();
    expect(container!.querySelector('[role="status"]')?.textContent).toContain("مع أخطاء");
  });

  it("does not start a transfer or show completed stages for an empty scan", async () => {
    await render();
    await click(scan);
    expect(container!.textContent).toContain("لا توجد بيانات محلية قابلة للنقل");
    expect(button(start).disabled).toBe(true);
    expect(button(scan).disabled).toBe(false);
    expect([...container!.querySelectorAll("ol li")].every(row => row.textContent?.includes("لا توجد سجلات"))).toBe(true);
    await click(start);
    expect(mocks.supplier).not.toHaveBeenCalled();
    expect(mocks.inventory).not.toHaveBeenCalled();
    expect(mocks.sale).not.toHaveBeenCalled();
    expect(container!.textContent).not.toContain("تم نقل البيانات بنجاح!");
  });

  it("labels a failed rescan next to its retained previous counts and prevents transfer until a successful scan", async () => {
    seed();
    await render();
    await click(scan);
    localStorage.setItem("milon-sales", "{broken");
    await click(scan);
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain("الأعداد السابقة");
    expect(container!.querySelector("dl")?.textContent).toContain("المبيعات1");
    expect(button(start).disabled).toBe(true);
    expect(mocks.sale).not.toHaveBeenCalled();
    localStorage.setItem("milon-sales", JSON.stringify([sale]));
    await click(scan);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(button(start).disabled).toBe(false);
  });

  it("marks a zero-record group as empty even when the non-empty group completes", async () => {
    localStorage.setItem("milon-sales", JSON.stringify([sale]));
    await render();
    await click(scan);
    await click(start);
    expect(mocks.supplier).not.toHaveBeenCalled();
    expect(mocks.inventory).not.toHaveBeenCalled();
    expect(mocks.sale).toHaveBeenCalledOnce();
    const rows = [...container!.querySelectorAll("ol li")];
    expect(rows[0].textContent).toContain("لا توجد سجلات");
    expect(rows[1].textContent).toContain("لا توجد سجلات");
    expect(rows[2].textContent).toContain("مكتمل");
  });

  it("localizes English controls, summary, states and notices while preserving the Arabic protected assurance", async () => {
    seed();
    await render("en");
    expect(container!.querySelector('[data-milon-page="MigrateData"]')?.getAttribute("dir")).toBe("ltr");
    await click("Scan local data");
    expect([...container!.querySelectorAll("dt")].map(node => node.textContent)).toEqual(["Suppliers", "Inventory", "Sales"]);
    await click("Start transfer");
    expect(button("Transfer completed").disabled).toBe(true);
    expect(mocks.success).toHaveBeenLastCalledWith("Data transferred successfully!");
    expect(container!.textContent).toContain("The following notice is available in Arabic.");
    const assurance = container!.querySelector('p[lang="ar"][dir="rtl"]');
    expect(assurance?.textContent).toBe("جميع بياناتك الآن محفوظة بشكل آمن في قاعدة البيانات.");
    expect(container!.querySelector('a[href="/dashboard"]')).not.toBeNull();
  });

  it("retains the unauthenticated access gate and marks its root without sending any mutation", async () => {
    sessionStorage.clear();
    await render("en");
    expect(container!.textContent).toContain("Sign-in required");
    expect(container!.querySelector('[data-milon-page="MigrateData"]')).not.toBeNull();
    expect(container!.querySelector('a[href="/login"]')).not.toBeNull();
    expect(mocks.supplier).not.toHaveBeenCalled();
    expect(mocks.inventory).not.toHaveBeenCalled();
    expect(mocks.sale).not.toHaveBeenCalled();
  });
});
