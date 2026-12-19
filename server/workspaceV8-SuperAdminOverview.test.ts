/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const state = vi.hoisted(() => ({
  language: "ar" as "ar" | "en",
  queries: {} as Record<string, any>,
  requests: {} as Record<string, ReturnType<typeof vi.fn>>,
  inputs: {} as Record<string, unknown>,
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("@/lib/trpc", async () => {
  const react = await import("react");
  const query = (key: string) => ({
    useQuery: (input: unknown) => {
      state.inputs[key] = input;
      const [, update] = react.useReducer((value: number) => value + 1, 0);
      const current = state.queries[key];
      return {
        ...current,
        refetch: async () => {
          current.isFetching = true;
          update();
          try {
            const data = await state.requests[key]();
            if (data !== undefined) current.data = data;
            current.error = null;
          } catch (error) {
            current.error = error;
          } finally {
            current.isFetching = false;
            update();
          }
          return { data: current.data, error: current.error };
        },
      };
    },
  });
  return {
    trpc: {
      superAdmin: {
        overview: query("overview"),
        salesTrend: query("salesTrend"),
      },
    },
  };
});
vi.mock("recharts", async () => {
  const react = await import("react");
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    react.createElement("div", null, children);
  const empty = () => null;
  return {
    ResponsiveContainer: wrapper,
    AreaChart: wrapper,
    BarChart: wrapper,
    Area: empty,
    Bar: empty,
    XAxis: empty,
    YAxis: empty,
    CartesianGrid: empty,
    Tooltip: empty,
  };
});
import SuperAdminOverview from "@/pages/SuperAdminOverview";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function render() {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(SuperAdminOverview)));
}
function button(label: string) {
  const result = Array.from(container!.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === label,
  );
  if (!result) throw new Error(`Missing button: ${label}`);
  return result;
}
async function click(label: string) {
  await act(async () => button(label).click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.inputs = {};
  state.requests = {
    overview: vi.fn().mockResolvedValue(undefined),
    salesTrend: vi.fn().mockResolvedValue(undefined),
  };
  const ready = (data: unknown) => ({
    data,
    error: null,
    isLoading: false,
    isFetching: false,
  });
  state.queries = {
    overview: ready({
      totalStores: 3,
      activeStores: 2,
      totalUsers: 7,
      totalSales: 81,
      activeSubscriptions: 1,
      totalInventory: 94,
      recentSalesWeek: 8,
      totalRevenueDinar: 1234567,
      totalRevenueUSD: 25.5,
    }),
    salesTrend: ready({
      dailySales: [
        { date: "2026-11-20", count: 7, totalDinar: -1200.5, totalUSD: 25.5 },
      ],
      newStores: [{ date: "2026-11-20", count: 2 }],
    }),
  };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("workspace v8 SuperAdminOverview focused presentation", () => {
  it("refreshes both resources, keeps the last metric reading on rejection and retains chart disclosure", async () => {
    const request = deferred<unknown>();
    state.requests.overview.mockImplementation(() => request.promise);
    await render();
    const trendTables = Array.from(container!.querySelectorAll("details"));
    trendTables[0].open = true;
    await click("تحديث الكل");
    expect(state.requests.overview).toHaveBeenCalledTimes(1);
    expect(state.requests.overview).toHaveBeenCalledWith();
    expect(state.requests.salesTrend).toHaveBeenCalledTimes(1);
    expect(button("جارٍ تحديث الكل…").disabled).toBe(true);
    expect(container!.textContent).toContain("1,234,567 IQD");
    expect(container!.textContent).toContain("آخر قراءة ناجحة");
    expect(trendTables[0].open).toBe(true);
    await act(async () => request.reject(new Error("رفض قراءة اصطناعي")));
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(
      "لم يتأكد التحديث",
    );
    expect(container!.textContent).toContain("1,234,567 IQD");
    expect(container!.textContent).not.toContain("تم التحديث");
    expect(button("تحديث الكل").disabled).toBe(false);
    expect(trendTables[0].open).toBe(true);
    expect(state.inputs.overview).toBeUndefined();
    expect(state.inputs.salesTrend).toBeUndefined();
  });

  it("keeps chart data and its native disclosure open on a rejected chart retry", async () => {
    state.queries.salesTrend.error = new Error("تعذر التحديث");
    const request = deferred<unknown>();
    state.requests.salesTrend.mockImplementation(() => request.promise);
    await render();
    const disclosure = container!.querySelector("details")!;
    disclosure.open = true;
    await click("إعادة محاولة الرسوم");
    expect(button("جارٍ تحميل الرسوم…").disabled).toBe(true);
    expect(disclosure.open).toBe(true);
    expect(state.requests.salesTrend).toHaveBeenCalledTimes(1);
    expect(state.requests.salesTrend).toHaveBeenCalledWith();
    expect(state.requests.overview).not.toHaveBeenCalled();
    await act(async () => request.reject(new Error("رفض قراءة اصطناعي")));
    expect(container!.textContent).toContain("لم يتأكد تحديث الرسوم");
    expect(container!.textContent).toContain("-1,200.5 IQD");
    expect(container!.textContent).not.toContain("تم التحديث");
    expect(disclosure.open).toBe(true);
  });

  it("distinguishes an initial read failure from a real zero and retries only the metric query", async () => {
    state.queries.overview.data = undefined;
    state.queries.overview.error = new Error("offline");
    await render();
    expect(
      container!.querySelector('[data-milon-page="SuperAdminOverview"]'),
    ).not.toBeNull();
    expect(container!.textContent).toContain("لا تعني هذه الحالة أن القيم صفر");
    expect(container!.querySelector("[data-metric-value]")).toBeNull();
    await click("إعادة محاولة المؤشرات");
    expect(state.requests.overview).toHaveBeenCalledTimes(1);
    expect(state.requests.overview).toHaveBeenCalledWith();
    expect(state.requests.salesTrend).not.toHaveBeenCalled();
  });

  it("exposes the exact chart rows with full dates and separate currencies using table semantics", async () => {
    await render();
    const tables = Array.from(container!.querySelectorAll("table"));
    expect(tables).toHaveLength(3);
    expect(tables[1].querySelectorAll("thead th[scope=col]")).toHaveLength(3);
    expect(tables[1].querySelectorAll("tbody tr")).toHaveLength(1);
    expect(
      Array.from(tables[1].querySelectorAll("tbody th, tbody td")).map(
        (cell) => cell.textContent,
      ),
    ).toEqual(["20/11/2026", "-1,200.5 IQD", "$25.5 USD"]);
    expect(
      container!.querySelectorAll('[role="region"][tabindex="0"]'),
    ).toHaveLength(3);
    expect(
      tables.every(
        (table) =>
          table.querySelector("caption") &&
          table.querySelector('th[scope="row"]'),
      ),
    ).toBe(true);
  });

  it("uses the existing locale for the page, actions, captions and status and preserves the computations", async () => {
    state.language = "en";
    await render();
    const page = container!.querySelector(
      '[data-milon-page="SuperAdminOverview"]',
    )!;
    expect(page.getAttribute("lang")).toBe("en");
    expect(page.getAttribute("dir")).toBe("ltr");
    expect(button("Refresh all")).toBeTruthy();
    expect(page.textContent).toContain("IQD: left axis · USD: right axis");
    expect(page.textContent).toContain("27");
    expect(page.textContent).toContain("33%");
    expect(page.querySelector("caption")?.textContent).toContain(
      "Last 30 days",
    );
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "client/src/pages/SuperAdminOverview.tsx"),
      "utf8",
    );
    expect(source).toContain(
      "trpc.superAdmin.overview.useQuery(undefined, { retry: false })",
    );
    expect(source).toMatch(/trpc\.superAdmin\.salesTrend\.useQuery\(undefined,\s*\{\s*retry: false,?\s*\}\)/);
    expect(source).toContain("Math.round(totalSales / totalStores)");
    expect(source).toContain("Math.round(totalUsers / totalStores)");
    expect(source).not.toContain("useMutation");
    expect(source).not.toContain("localStorage");
    expect(source).not.toContain("useTheme");
  });
});
