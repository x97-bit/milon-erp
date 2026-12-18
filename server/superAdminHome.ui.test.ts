/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { TRPCClientError } from "@trpc/client";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { trpc } from "@/lib/trpc";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { publishSessionChange } from "@/lib/sessionEvents";
vi.mock("@/components/renewals/OperatorRenewals", () => ({
  OperatorRenewals: () => null,
}));
const locale = vi.hoisted(() => ({ language: "ar" }));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: locale.language,
    isRtl: locale.language === "ar",
    text: (ar: string, en: string) => (locale.language === "ar" ? ar : en),
  }),
}));
vi.mock("recharts", async () => {
  const r = await import("react");
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    r.createElement("div", null, children);
  return {
    ResponsiveContainer: wrapper,
    AreaChart: wrapper,
    BarChart: wrapper,
    Area: () => null,
    Bar: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
  };
});
import SuperAdminOverview from "@/pages/SuperAdminOverview";
let root: Root, container: HTMLDivElement, queryClient: QueryClient;
type Request = {
  path: string;
  ok: (data: unknown) => void;
  fail: (code?: string) => void;
};
let pending: Request[], calls: string[];
const metrics = (time = "2026-12-09T21:01:00Z") => ({
  totalStores: 100,
  activeStores: 80,
  totalUsers: 300,
  totalSales: 9,
  totalRevenueDinar: 1234,
  totalRevenueUSD: 2,
  activeSubscriptions: 210,
  totalInventory: 100,
  recentSalesWeek: 8,
  lastSuccessAt: time,
});
const trend = (time = "2026-12-09T21:02:00Z") => ({
  dailySales: [
    { date: "2026-12-09", count: 0, totalDinar: 0, totalUSD: 0 },
    { date: "2026-12-10", count: 1, totalDinar: 10, totalUSD: 0 },
  ],
  newStores: [{ date: "2026-12-10", count: 0 }],
  lastSuccessAt: time,
});
const admin = {
  openId: "synthetic-admin",
  role: "admin",
  storeId: "synthetic",
  username: "fixture",
};
async function flush() {
  await act(async () => {
    for (let i = 0; i < 3; i++)
      await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
function request(path: string) {
  const index = pending.findIndex((r) => r.path === path);
  expect(index).toBeGreaterThanOrEqual(0);
  return pending.splice(index, 1)[0];
}
async function complete(path: string, data: unknown) {
  await act(async () => request(path).ok(data));
  await flush();
}
async function click(label: string) {
  const b = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  );
  expect(b).toBeDefined();
  await act(async () => b!.click());
  await flush();
}
async function mount(guarded = false) {
  const client = trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            calls.push(op.path);
            pending.push({
              path: op.path,
              ok(data) {
                observer.next({ result: { data } });
                observer.complete();
              },
              fail(code = "INTERNAL_SERVER_ERROR") {
                observer.error(
                  TRPCClientError.from({
                    error: {
                      code: -32603,
                      message: "Synthetic failure",
                      data: {
                        code,
                        httpStatus: code === "FORBIDDEN" ? 403 : 500,
                      },
                    },
                  }),
                );
              },
            });
            return () => {};
          }),
    ],
  });
  const child = createElement(SuperAdminOverview);
  await act(async () =>
    root.render(
      createElement(
        trpc.Provider,
        { client, queryClient },
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(
            Router,
            { hook: memoryLocation({ path: "/super-admin" }).hook },
            guarded ? createElement(SuperAdminRoute, null, child) : child,
          ),
        ),
      ),
    ),
  );
  await flush();
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("External network forbidden");
    }),
  );
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  locale.language = "ar";
  pending = [];
  calls = [];
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("B4 home actual hooks and identity boundary", () => {
  it("starts both reads immediately and displays chart rows while metrics are still pending", async () => {
    await mount();
    expect(calls).toEqual(["superAdmin.overview", "superAdmin.salesTrend"]);
    await complete("superAdmin.salesTrend", trend());
    expect(container.querySelectorAll("table")).toHaveLength(3);
    expect(container.textContent).toContain("10/12/2026");
    expect(container.querySelector("[data-metric-value]")).toBeNull();
  });
  it("refresh all starts both independently; one failure keeps its own timestamp and last rows", async () => {
    await mount();
    await complete("superAdmin.overview", metrics());
    await complete("superAdmin.salesTrend", trend());
    const disclosure = container.querySelector("details")!;
    disclosure.open = true;
    await click("تحديث الكل");
    expect(calls.slice(-2)).toEqual([
      "superAdmin.overview",
      "superAdmin.salesTrend",
    ]);
    await complete("superAdmin.overview", metrics("2026-12-09T21:03:00Z"));
    expect(container.textContent).toContain("10/12/2026 00:03");
    await act(async () => request("superAdmin.salesTrend").fail());
    await flush();
    expect(container.textContent).toContain("10/12/2026 00:02");
    expect(container.textContent).toContain("لم يتأكد تحديث الرسوم");
    expect(disclosure.open).toBe(true);
    const retry = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "تحديث الكل",
    );
    expect(retry?.disabled).toBe(false);
  });
  it("failed first chart read is unknown, never a zero-filled chart", async () => {
    await mount();
    await complete("superAdmin.overview", metrics());
    await act(async () => request("superAdmin.salesTrend").fail());
    await flush();
    expect(container.textContent).toContain("لا توجد بيانات رسوم مؤكدة");
    expect(container.querySelector("table")).toBeNull();
    await click("إعادة محاولة الرسوم");
    expect(calls.at(-1)).toBe("superAdmin.salesTrend");
  });
  it("metric failure does not remove the successful charts", async () => {
    await mount();
    await complete("superAdmin.salesTrend", trend());
    await act(async () => request("superAdmin.overview").fail());
    await flush();
    expect(container.querySelectorAll("table")).toHaveLength(3);
    expect(container.textContent).toContain("لا تعني هذه الحالة أن القيم صفر");
  });
  it.each(["FORBIDDEN", "UNAUTHORIZED"])(
    "hides both private resources immediately after %s",
    async (code) => {
      await mount();
      await complete("superAdmin.overview", metrics());
      await complete("superAdmin.salesTrend", trend());
      await click("تحديث الكل");
      await act(async () => request("superAdmin.overview").fail(code));
      await flush();
      expect(container.querySelector("table")).toBeNull();
      expect(container.textContent).not.toContain("1,234");
    },
  );
  it("real guard removes cached rows on account re-verification and rejects late responses", async () => {
    await mount(true);
    expect(calls).toEqual(["users.me"]);
    await complete("users.me", admin);
    await complete("superAdmin.overview", metrics());
    await complete("superAdmin.salesTrend", trend());
    await click("تحديث الكل");
    const old = request("superAdmin.overview");
    await act(async () => publishSessionChange());
    await flush();
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).not.toContain("1,234");
    await complete("users.me", { ...admin, role: "user" });
    await act(async () => old.ok(metrics()));
    await flush();
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).not.toContain("1,234");
  });
  it("supports English with explicit independent successful times", async () => {
    locale.language = "en";
    await mount();
    await complete("superAdmin.overview", metrics());
    await complete("superAdmin.salesTrend", trend());
    expect(container.textContent).toContain("Refresh all");
    expect(container.textContent).toContain("Metrics: Last successful read");
    expect(container.textContent).toContain("Charts: Last successful read");
    expect(
      container.querySelector("[data-milon-page]")?.getAttribute("dir"),
    ).toBe("ltr");
  });
});
