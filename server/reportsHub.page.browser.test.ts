/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  grants: new Set<string>(),
  calls: [] as Array<{ path: string; input: unknown; enabled: boolean }>,
  data: {} as Record<string, unknown>,
  errors: new Set<string>(),
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: {},
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    isAdmin: false,
    canView: (page: string) => state.grants.has(page),
    canManage: () => false,
  }),
}));
function node(path: string): any {
  return new Proxy(() => undefined, {
    get(_t, prop) {
      const key = String(prop);
      if (key === "useQuery") return (input: unknown, options?: { enabled?: boolean }) => {
        const enabled = options?.enabled !== false;
        state.calls.push({ path, input, enabled });
        const isError = enabled && state.errors.has(path);
        return { data: enabled && !isError ? state.data[path] : undefined, isError, isLoading: false, isFetching: false, refetch: vi.fn() };
      };
      return node(path ? `${path}.${key}` : key);
    },
  });
}
vi.mock("@/lib/trpc", () => ({ trpc: node("") }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import Reports from "@/pages/Reports";

const sales = {
  range: { startDate: null, endDate: null },
  summary: { salesCount: 1, totalDinar: 250000, totalUSD: 99.5, discountDinar: 0, itemsSold: 1, costDinar: 200000, profitDinar: 50000, marginPercent: 20, returnsCount: 0, refundDinar: 0, refundUSD: 0 },
  bySeller: [{ sellerName: "بائع تجريبي", salesCount: 1, totalDinar: 250000, totalUSD: 99.5, profitDinar: 50000 }],
  topItems: [],
  rows: [],
  truncated: false,
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(path: string) {
  window.history.replaceState({}, "", path);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Reports)));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.grants = new Set();
  state.calls = [];
  state.errors = new Set();
  state.data = { "reports.sales": sales };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});
const enabledPaths = () => [...new Set(state.calls.filter((c) => c.enabled).map((c) => c.path))];
const tabLabels = () => Array.from(container?.querySelectorAll("[data-report-tab]") ?? []).map((el) => el.getAttribute("data-report-tab"));

describe("Reports page (synthetic, mocked tRPC)", () => {
  it("shows only the destinations the user may see and queries only the active one", async () => {
    state.grants = new Set(["reports", "sales", "inventory"]);
    await render("/reports?tab=sales");
    expect(tabLabels()).toEqual(["sales", "stock"]);
    expect(container?.querySelector('[data-report-tab="sales"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(enabledPaths()).toEqual(["reports.sales"]);
    expect(container?.textContent).toContain("250,000 IQD");
    expect(container?.textContent).toContain("بائع تجريبي");
  });
  it("stock tab: type filter is URL-backed, only the stock query carries productType and the sheet is shown", async () => {
    state.grants = new Set(["reports", "sales", "inventory"]);
    const items = Array.from({ length: 250 }, (_, i) => ({ id: `i${i}`, name: `كفر ${i}`, productType: "accessory", color: "", storage: "", imei: "", barcode: "", quantity: 1, reservedQuantity: 0, lowStock: false, currency: "IQD", valueIQD: 1000, valueUSD: 0, inventoryBookValueIQD: 1200, salePriceDinar: 0, itemStatus: "", purchaseDate: "" }));
    state.data["reports.stock"] = {
      range: { startDate: null, endDate: null }, productType: "accessory", asOf: "2026-11-24", slowDays: 60,
      summary: { itemsCount: 250, quantity: 250, valueIQD: 250000, valueUSD: 0, inventoryBookValueIQD: 300000, saleValueIQD: 0, lowStockCount: 0, inMaintenanceCount: 0, slowCount: 0, countsCount: 0, countShortage: 0, countSurplus: 0 },
      byType: [], slowItems: [], counts: [], truncated: false, items, itemsTruncated: false, maintenanceItems: [], maintenanceTruncated: false,
    };
    await render("/reports?tab=stock&period=all&type=accessory");
    expect(state.calls.filter((c) => c.enabled && c.path === "reports.stock").every((c) => (c.input as { productType?: string }).productType === "accessory")).toBe(true);
    const chips = Array.from(container?.querySelectorAll("[data-stock-type]") ?? []).map((el) => [el.getAttribute("data-stock-type"), el.getAttribute("aria-pressed")]);
    expect(chips).toEqual([["all", "false"], ["phone", "false"], ["accessory", "true"], ["spare_part", "false"], ["other", "false"]]);
    expect(container?.textContent).toContain("قائمة الجرد");
    const sheet = container?.querySelector('table[aria-label="قائمة الجرد — كل الأصناف المتاحة الآن"]');
    expect(sheet).not.toBeNull();
    expect(sheet?.querySelectorAll("tbody tr").length).toBe(200);
    expect(sheet?.textContent).toContain("كفر 0");
    expect(sheet?.textContent).toContain("كفر 199");
    expect(sheet?.textContent).not.toContain("كفر 200");
    expect(container?.textContent).toContain("معروض 200 من 250");
    expect(container?.querySelector('[aria-label="ملخص التقرير"]')?.textContent).toContain("300,000 IQD");
    expect(container?.querySelector('[aria-label="ملخص التقرير"]')?.textContent).toContain("250,000 IQD");
    expect(sheet?.textContent).toContain("القيمة الدفترية المرسملة");
    expect(sheet?.textContent).toContain("1,200");
  });
  it("the type filter is not shown on other tabs and sales never receives productType", async () => {
    state.grants = new Set(["reports", "sales", "inventory"]);
    await render("/reports?tab=sales&type=phone");
    expect(container?.querySelector("[data-stock-type]")).toBeNull();
    expect(state.calls.filter((c) => c.enabled && c.path === "reports.sales").every((c) => !("productType" in (c.input as object)))).toBe(true);
  });
  it("falls back to the first allowed destination when the URL asks for a forbidden one", async () => {
    state.grants = new Set(["reports", "sales"]);
    await render("/reports?tab=purchases");
    expect(enabledPaths()).toEqual(["reports.sales"]);
    expect(state.calls.some((c) => c.path === "reports.purchases" && c.enabled)).toBe(false);
    expect(tabLabels()).toEqual(["sales"]);
  });
  it("shows no report and runs no query without the reports grant", async () => {
    state.grants = new Set(["sales", "purchases", "returns", "inventory"]);
    await render("/reports");
    expect(container?.textContent).toContain("لا توجد تقارير متاحة لحسابك");
    expect(enabledPaths()).toEqual([]);
  });
  it("does not query and explains a reversed custom range", async () => {
    state.grants = new Set(["reports", "sales"]);
    await render("/reports?tab=sales&period=custom&from=2026-11-20&to=2026-11-01");
    expect(container?.textContent).toContain("تاريخ البداية بعد تاريخ النهاية");
    expect(enabledPaths()).toEqual([]);
  });
  it("shows an error without partial figures when the active report fails", async () => {
    state.grants = new Set(["reports", "sales"]);
    state.errors.add("reports.sales");
    await render("/reports?tab=sales");
    expect(container?.textContent).toContain("لم تُعرض أرقام جزئية");
    expect(container?.textContent).not.toContain("250,000 IQD");
  });
});
