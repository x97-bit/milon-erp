/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { observable } from "@trpc/server/observable";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SuperAdminMonitoring, { formatUptime } from "@/pages/SuperAdminMonitoring";
import { SuperAdminRoute } from "@/components/SuperAdminRoute";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { trpc } from "@/lib/trpc";
import { ADMIN_SESSION_FAILURE_EVENT, publishSessionChange, type AdminSessionFailure } from "@/lib/sessionEvents";

const endpoint = "/api/example/a-very-long-endpoint-name/that-must-remain-readable-without-a-hover-tooltip";
const metrics = {
  cache: { mode: "local-only", localSize: 12, maxLocalSize: 100, hits: 70, misses: 30, sets: 15, invalidations: 2, evictions: 0, hitRate: 70, totalRequests: 100, uptimeMs: 3600000, uptimeHours: 1 },
  system: { totalRequests: 321, totalErrors: 0, errorRate: 0, avgRequestsPerMinute: 5, currentMinuteRequests: 3, uptimeMs: 3600000, uptimeHours: 1, startTime: 0 },
  endpoints: { [endpoint]: { requestCount: 18, sampleCount: 18, sampleStartedAt: 1000, sampleEndedAt: 2000, avgDuration: 250, maxDuration: 610, minDuration: 40 } },
  memory: { rss: 10485760, heapTotal: 5242880, heapUsed: 2097152, external: 1000, arrayBuffers: 500 },
  uptime: 3600,
  reading: { collectedAt: 2000, endpointSample: { kind: "last-completed-requests", maxPerEndpoint: 100, maxEndpointSeries: 250, inactiveSeriesTtlMs: 3600000, periodCountsAvailable: false } },
};
const ok = () => ({ ok: true, status: 200, json: async () => metrics }) as Response;
const refused = (status: number) => ({ ok: false, status, json: vi.fn() }) as unknown as Response;
const authFailures = [
  [401, "unauthenticated", "يرجى تسجيل الدخول مجدداً"],
  [403, "restricted", "غير مصرح بالوصول"],
  [404, "unavailable", "تعذر التحقق من الجلسة"],
] as const;
let root: Root;
let container: HTMLDivElement;
let queryClient: QueryClient | undefined;
let failures: AdminSessionFailure[];
let onFailure: (event: Event) => void;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function render(language: "ar" | "en" = "ar") {
  localStorage.setItem("milon-workspace-locale", language);
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(SuperAdminMonitoring))));
}
function button(label: string) {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === label);
  expect(found).toBeDefined();
  return found!;
}
function expectMetricsRequests(fetchMock: ReturnType<typeof vi.fn>, count: number) {
  expect(fetchMock).toHaveBeenCalledTimes(count);
  for (const args of fetchMock.mock.calls) {
    // Exact options, not a partial matcher: credentials, cache isolation and a live abort signal are required.
    expect(args).toEqual(["/api/system/metrics", {
      credentials: "include", cache: "no-store", signal: expect.any(AbortSignal),
    }]);
    expect((args[1] as RequestInit).signal!.aborted).toBe(false);
  }
}
function expectNoMetrics() {
  expect(container.querySelectorAll(".workspace-metric")).toHaveLength(0);
  expect(container.querySelector("[data-metric-value]")).toBeNull();
  expect(container.querySelector('[role="region"]')).toBeNull();
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
  expect(container.textContent).not.toContain(endpoint);
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request in monitoring tests"); }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  sessionStorage.clear(); localStorage.clear();
  failures = [];
  onFailure = event => failures.push((event as CustomEvent<AdminSessionFailure>).detail);
  window.addEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient?.clear(); queryClient = undefined;
  window.removeEventListener(ADMIN_SESSION_FAILURE_EVENT, onFailure);
  sessionStorage.clear(); localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Workspace v8 SuperAdminMonitoring reading presentation", () => {
  it("awaits the initial response without fabricated zero metrics, then shows a rejected request distinctly", async () => {
    const request = deferred<Response>();
    const fetchMock = vi.fn(() => request.promise);
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expectNoMetrics();
    expect(button("Refreshing…").disabled).toBe(true);
    expectMetricsRequests(fetchMock, 1);
    await act(async () => request.reject(new Error("synthetic connection rejection")));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect");
    expectNoMetrics();
    expect(container.textContent).toContain("No successful reading");
    expect(button("Refresh now").disabled).toBe(false);
    expect(failures).toEqual([]);
  });

  it.each(["connection", "503"] as const)("retains the last successful values and timestamp on a transient %s refresh failure without duplicate requests", async failure => {
    const request = deferred<Response>();
    const fetchMock = vi.fn().mockResolvedValueOnce(ok()).mockImplementationOnce(() => request.promise);
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    const subtitle = container.querySelector(".counter-page-subtitle")!.textContent;
    expect(subtitle).toContain("Last successful reading");
    expect(container.querySelectorAll(".workspace-metric")).toHaveLength(6);
    await act(async () => button("Refresh now").click());
    expect(button("Refreshing…").disabled).toBe(true);
    expect(container.textContent).toContain("Updating the reading…");
    await act(async () => button("Refreshing…").click());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (failure === "connection") request.reject(new Error("synthetic rejection"));
      else request.resolve(refused(503));
    });
    expect(container.querySelector(".counter-page-subtitle")!.textContent).toBe(subtitle);
    expect(container.querySelectorAll(".workspace-metric")).toHaveLength(6);
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("321");
    expect(container.textContent).toContain(endpoint);
    expect(container.textContent).toContain("not a current reading");
    expect(container.textContent).toContain("Error rate in the last reading: Low");
    expect(container.textContent).not.toContain("System health: Healthy");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("last successful update");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(failure === "connection" ? "Could not connect" : "status 503");
    expect(button("Refresh now").disabled).toBe(false);
    expectMetricsRequests(fetchMock, 2);
    expect(fetchMock.mock.calls[0][1].signal).not.toBe(fetchMock.mock.calls[1][1].signal);
    expect(failures).toEqual([]);
  });

  it.each(authFailures)("clears previously loaded metrics on HTTP %i even without a mounted boundary and notifies %s", async (status, failure) => {
    const response = refused(status);
    const fetchMock = vi.fn().mockResolvedValueOnce(ok()).mockResolvedValueOnce(response);
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    expect(container.querySelectorAll(".workspace-metric")).toHaveLength(6);
    expect(container.textContent).toContain(endpoint);
    await act(async () => button("Refresh now").click());
    expectNoMetrics();
    expect(failures).toEqual([failure]);
    expect(response.json).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(status === 404
      ? "Could not verify the admin session or metrics availability" : `status ${status}`);
    expect(container.querySelector('[role="alert"]')?.textContent).not.toContain("last successful update");
    expect(container.textContent).not.toContain("not a current reading");
    expect(container.textContent).toContain("Error rate in the last reading: Unknown");
    expect(button("Refresh now").disabled).toBe(false);
    expectMetricsRequests(fetchMock, 2);
  });

  it.each(authFailures)("unmounts real guarded metrics on HTTP %i and presents the %s boundary rather than retrying automatically", async (status, failure, title) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(ok()).mockResolvedValueOnce(refused(status));
    vi.stubGlobal("fetch", fetchMock);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const identityCalls: string[] = [];
    // Real tRPC client and QueryClient; only the terminal transport is synthetic and cannot use the network.
    const client = trpc.createClient({ links: [() => ({ op }) => observable(observer => {
      identityCalls.push(op.path);
      if (op.path !== "users.me") throw new Error(`Unexpected synthetic procedure: ${op.path}`);
      observer.next({ result: { data: {
        openId: "fixture-admin", role: "admin", storeId: "fixture-admin", username: "fixture.admin",
        displayName: "Synthetic Admin", storeName: null, logoUrl: null,
      } } });
      observer.complete();
      return () => {};
    })] });
    const location = memoryLocation({ path: "/super-admin/monitoring", record: true });
    localStorage.setItem("milon-workspace-locale", "en");
    localStorage.setItem("rememberMe", "true");
    localStorage.setItem("authOpenId", "another-tabs-remembered-account");
    await act(async () => root.render(createElement(trpc.Provider, { client, queryClient },
      createElement(QueryClientProvider, { client: queryClient },
        createElement(Router, { hook: location.hook },
          createElement(SuperAdminRoute, null,
            createElement(WorkspaceLocaleProvider, null, createElement(SuperAdminMonitoring))))))));
    expect(container.querySelectorAll(".workspace-metric")).toHaveLength(6);
    expect(sessionStorage.getItem("authRole")).toBe("admin");
    queryClient.setQueryData(["private-admin-reading"], metrics);
    await act(async () => button("Refresh now").click());
    expect(failures).toEqual([failure]);
    expect(container.querySelector('[data-milon-page="SuperAdminMonitoring"]')).toBeNull();
    expectNoMetrics();
    expect(container.querySelector("#admin-session-title")?.textContent).toBe(title);
    expect(container.querySelector('a[href="/login?switchAccount=1"]')).not.toBeNull();
    expect(container.querySelector('a[href="/dashboard"]') !== null).toBe(status === 403);
    expect(location.history).toEqual(["/super-admin/monitoring"]);
    expect(sessionStorage.getItem("authOpenId")).toBeNull();
    expect(sessionStorage.getItem("authRole")).toBeNull();
    expect(localStorage.getItem("rememberMe")).toBe("true");
    expect(localStorage.getItem("authOpenId")).toBe("another-tabs-remembered-account");
    expect(queryClient.getQueryData(["private-admin-reading"])).toBeUndefined();
    expect(identityCalls).toEqual(["users.me"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
  });

  it("aborts an in-flight request when unmounted and ignores its late authorization failure", async () => {
    const request = deferred<Response>();
    const fetchMock = vi.fn(() => request.promise);
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    expectMetricsRequests(fetchMock, 1);
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    await act(async () => root.render(null));
    expect(signal.aborted).toBe(true);
    await act(async () => request.resolve(refused(403)));
    expect(failures).toEqual([]);
    expect(container.textContent).toBe("");
  });

  it.each(["success", "authorization failure"] as const)("ignores an old session's late %s after an account handoff", async outcome => {
    const request = deferred<Response>();
    const fetchMock = vi.fn(() => request.promise);
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    await act(async () => publishSessionChange());
    await act(async () => request.resolve(outcome === "success" ? ok() : refused(401)));
    expectNoMetrics();
    expect(container.querySelector(".counter-page-subtitle")?.textContent).not.toContain("Last successful reading");
    expect(failures).toEqual([]);
    expectMetricsRequests(fetchMock, 1);
  });

  it("explains paused polling and only resumes the original five-second request cadence", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal("fetch", fetchMock);
    await render();
    await act(async () => button("إيقاف التحديث التلقائي").click());
    expect(button("تشغيل التحديث التلقائي").getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector("#monitoring-refresh-description")!.textContent).toContain("متوقف");
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => button("تشغيل التحديث التلقائي").click());
    await act(async () => vi.advanceTimersByTimeAsync(4999));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expectMetricsRequests(fetchMock, 2);
  });

  it("localizes the page using the existing context and exposes full endpoint text plus distinct fixed references", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(ok()));
    await render("en");
    const page = container.querySelector('[data-milon-page="SuperAdminMonitoring"]')!;
    expect(page.getAttribute("lang")).toBe("en");
    expect(page.getAttribute("dir")).toBe("ltr");
    const region = container.querySelector('[role="region"]')!;
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.getAttribute("aria-describedby")).toBe("monitoring-table-hint");
    expect(region.querySelector("caption")?.textContent).toContain("last successful reading");
    expect(region.querySelectorAll('th[scope="col"]')).toHaveLength(6);
    const endpointNode = [...region.querySelectorAll("bdi")].find(node => node.textContent === endpoint)!;
    expect(endpointNode.className).not.toContain("truncate");
    expect(endpointNode.className).toContain("[overflow-wrap:anywhere]");
    expect(endpointNode.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Fixed reference limits");
    expect(container.textContent).toContain("not returned by metrics");
    expect(container.textContent).toContain("Watch");
    expect(formatUptime(3600)).toBe("1 س 0 د");
    expect(formatUptime(3600, "en")).toBe("1 h 0 m");
  });

  it.each(["fetch", "json"] as const)("times out a hung %s read, preserves last values, ignores late response and successfully retries", async stage => {
    vi.useFakeTimers();
    const pending = deferred<any>();
    const recovered = { ...metrics, system: { ...metrics.system, totalRequests: 654 } };
    const fetchMock = vi.fn().mockResolvedValueOnce(ok());
    if (stage === "fetch") fetchMock.mockImplementationOnce(() => pending.promise);
    else fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: () => pending.promise });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => recovered });
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    const timestamp = container.querySelector(".counter-page-subtitle")!.textContent;
    await act(async () => button("Pause auto-refresh").click());
    await act(async () => button("Refresh now").click());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(7999));
    expect(button("Refreshing…").disabled).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("timed out after 8 seconds");
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("321");
    expect(container.querySelector(".counter-page-subtitle")!.textContent).toBe(timestamp);
    expect(button("Retry").disabled).toBe(false);
    await act(async () => button("Retry").click());
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("654");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await act(async () => pending.resolve(stage === "fetch" ? refused(403) : metrics));
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("654");
    expect(failures).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("releases initial loading and retry when the first read never returns", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    await render("ar");
    await act(async () => vi.advanceTimersByTimeAsync(8000));
    expectNoMetrics();
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("8 ثوانٍ");
    expect(button("إعادة المحاولة").disabled).toBe(false);
  });

  it("polling does not overlap a hung read and remains usable after timeout", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(ok());
    vi.stubGlobal("fetch", fetchMock);
    await render("en");
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(button("Retry").disabled).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("321");
  });

  it.each(["missing", "bad count", "invalid time"] as const)("preserves last successful reading on %s response", async fault => {
    const broken = fault === "missing" ? {} : { ...metrics, endpoints: { [endpoint]: { ...metrics.endpoints[endpoint], ...(fault === "bad count" ? { sampleCount: 150 } : { sampleStartedAt: 3000 }) } } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(ok()).mockResolvedValueOnce({ ok: true, status: 200, json: async () => broken }));
    await render("en");
    const timestamp = container.querySelector(".counter-page-subtitle")!.textContent;
    await act(async () => button("Refresh now").click());
    expect(container.querySelector('[data-metric-value]')!.textContent).toBe("321");
    expect(container.querySelector(".counter-page-subtitle")!.textContent).toBe(timestamp);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Invalid metrics response");
    expect(button("Retry").disabled).toBe(false);
  });

  it.each(["ar", "en"] as const)("labels sample and time bounds in %s and exposes all 250 rows without ranking by count", async language => {
    const endpoints = Object.fromEntries(Array.from({ length: 250 }, (_, index) => [`GET /api/fixture/series-${String(index).padStart(3, "0")}`, { ...metrics.endpoints[endpoint], requestCount: index === 249 ? 100 : 1, sampleCount: index === 249 ? 100 : 1 }]));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ...metrics, endpoints }) }));
    await render(language);
    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(250);
    expect(rows[0].textContent).toContain("series-000");
    expect(rows[249].textContent).toContain("series-249");
    expect(container.textContent).toContain(language === "en" ? "last 100 completed requests" : "آخر 100 طلب مكتمل");
    expect(container.textContent).toContain(language === "en" ? "no usage ranking" : "دون ترتيب استخدام");
    expect(rows[0].textContent).toContain("01/01/1970");
    expect(rows[0].textContent).toContain(language === "en" ? "Baghdad" : "بغداد");
  });
});
