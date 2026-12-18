/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  language: "ar" as "ar" | "en",
  query: {} as Record<string, any>,
  inputs: [] as { input: unknown; options: unknown }[],
  refetch: vi.fn(),
  request: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => state.language === "ar" ? ar : en,
  }),
}));
vi.mock("@/lib/trpc", async () => {
  const react = await import("react");
  return { trpc: { superAdmin: { backupMonitoring: { useQuery: (input: unknown, options: unknown) => {
    state.inputs.push({ input, options });
    const [, redraw] = react.useReducer((value: number) => value + 1, 0);
    return {
      ...state.query,
      refetch: () => {
        state.refetch();
        state.query.isFetching = true;
        redraw();
        return state.request().then(
          (data: unknown) => {
            state.query = { ...state.query, data, error: null, isFetching: false, dataUpdatedAt: Date.parse("2026-11-21T10:00:00Z") };
            redraw();
            return { data };
          },
          (error: Error) => {
            state.query = { ...state.query, error, isFetching: false };
            redraw();
            return { error };
          },
        );
      },
    };
  } } } } };
});
import SuperAdminBackups from "@/pages/SuperAdminBackups";

let root: Root | undefined;
let container: HTMLDivElement;
function fixture() {
  const latest = {
    id: 1,
    createdAt: "2026-11-20T09:00:00Z",
    integrityCheckedAt: null,
    retentionUntil: "2026-12-20T09:00:00Z",
    tableCount: 3,
    totalRows: 1234,
    sizeBytes: 2048,
    status: "succeeded",
    restoreDrillStatus: "failed",
    restoreDrillSummary: "SYNTHETIC-VERIFICATION-SUMMARY",
  };
  return { latest, lastAttempt: latest, lastSuccess: latest, lastRestoreDrill: latest,
    backup: { status: "current" }, restoreDrill: { status: "failed" }, policy: { retentionDays: 30 }, runs: [latest] };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root?.render(createElement(SuperAdminBackups)));
}
function refreshButton() {
  return container.querySelector<HTMLButtonElement>("button")!;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NETWORK FORBIDDEN"); }));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.inputs = [];
  state.refetch.mockReset();
  window.location.hash = "";
  state.request.mockReset();
  state.query = { data: fixture(), isLoading: false, isFetching: false, error: null, dataUpdatedAt: Date.parse("2026-11-21T09:00:00Z") };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Workspace v8 SuperAdminBackups focused presentation", () => {
  it("distinguishes an unchecked backup from no backup and records only existing integrity evidence", async () => {
    await render();
    const integrityPanel = [...container.querySelectorAll("section")].find(panel => panel.querySelector("h2")?.textContent === "فحص السلامة")!;
    expect(integrityPanel.textContent).toContain("لم يُسجّل فحص السلامة بعد");
    expect(integrityPanel.querySelector(".milon-v8-status--success")).toBeNull();
    expect(integrityPanel.querySelector("svg.lucide-shield-check")).toBeNull();
    expect(container.textContent).toContain("وجود نسخة لا يعني اكتمال فحص السلامة");
    state.query.data.latest.integrityCheckedAt = "2026-11-20T10:00:00Z";
    await render();
    expect(integrityPanel.querySelector(".milon-v8-status--success")?.textContent).toBe("فحص مسجّل");
    state.query.data = { ...fixture(), latest: null, lastSuccess: null, lastAttempt: null, lastRestoreDrill: null, runs: [] };
    await render();
    expect(integrityPanel.textContent).toContain("بانتظار أول نسخة");
    expect(container.querySelector('td[colspan="6"]')?.textContent).toContain("بعد أول تشغيل مجدول");
  });

  it("keeps backup success distinct from restore failure and exposes six named table columns", async () => {
    await render();
    const region = container.querySelector('[role="region"][aria-label="سجل آخر النسخ"]')!;
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.getAttribute("aria-describedby")).toBe("backup-log-scroll-hint");
    expect(region.querySelector("caption")?.textContent).toContain("نتيجتان منفصلتان");
    expect(region.querySelectorAll('th[scope="col"]')).toHaveLength(6);
    const cells = region.querySelectorAll("tbody tr:first-child td");
    expect(cells).toHaveLength(6);
    expect(cells[1].querySelector(".milon-v8-status--success")?.textContent).toBe("ناجحة");
    expect(cells[5].querySelector(".milon-v8-status--danger")?.textContent).toBe("فشل التحقق");
    expect(cells[4].querySelector("bdi")?.textContent).toBe("1,234");
    expect(container.querySelector('[data-milon-page="SuperAdminBackups"]')).not.toBeNull();
  });

  it("awaits refresh and does not expose cached details as current after a rejected read; input and options stay unchanged", async () => {
    const request = deferred<ReturnType<typeof fixture>>();
    state.request.mockReturnValue(request.promise);
    await render();
    await act(async () => refreshButton().click());
    expect(state.refetch).toHaveBeenCalledTimes(1);
    expect(state.refetch).toHaveBeenCalledWith();
    expect(refreshButton().disabled).toBe(true);
    expect(refreshButton().getAttribute("aria-busy")).toBe("true");
    expect(refreshButton().textContent).toContain("جارٍ تحديث الحالة");
    expect(container.textContent).toContain("لم تكتمل القراءة الجديدة بعد");
    expect(container.textContent).toContain("SYNTHETIC-VERIFICATION-SUMMARY");
    await act(async () => refreshButton().click());
    expect(state.refetch).toHaveBeenCalledTimes(1);
    await act(async () => request.reject(new Error("SYNTHETIC-READ-REJECTION")));
    expect(refreshButton().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("تعذر تحميل سجل النسخ");
    expect(container.textContent).toContain("خطأ القراءة لا يثبت فشل النسخة أو الاستعادة");
    expect(container.textContent).not.toContain("SYNTHETIC-VERIFICATION-SUMMARY");
    expect(container.querySelector("table")).toBeNull();
    expect(state.inputs.every(call => call.input === undefined && JSON.stringify(call.options) === JSON.stringify({ refetchOnWindowFocus: false }))).toBe(true);
  });

  it("changes last successful read time only after the mocked refresh resolves", async () => {
    const request = deferred<ReturnType<typeof fixture>>();
    state.request.mockReturnValue(request.promise);
    await render();
    const initialTime = container.querySelector('[role="status"] bdi')?.textContent;
    await act(async () => refreshButton().click());
    expect(container.querySelector('[role="status"] bdi')?.textContent).toBe(initialTime);
    await act(async () => request.resolve(fixture()));
    expect(refreshButton().disabled).toBe(false);
    expect(container.querySelector('[role="status"] bdi')?.textContent).not.toBe(initialTime);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("uses the existing English locale and isolates technical values without translating server content", async () => {
    state.language = "en";
    await render();
    const page = container.querySelector('[data-milon-page="SuperAdminBackups"]')!;
    expect(page.getAttribute("lang")).toBe("en");
    expect(page.getAttribute("dir")).toBe("ltr");
    expect(refreshButton().textContent).toContain("Refresh status");
    expect(container.textContent).toContain("No integrity check recorded yet");
    expect(container.textContent).toContain("2.00 KB");
    expect(container.textContent).toContain("SYNTHETIC-VERIFICATION-SUMMARY");
    // Dates are now LTR-isolated too, so the encryption label is no longer the first LTR bdi on the page.
    const ltrValues = Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map(node => node.textContent);
    expect(ltrValues).toContain("AES-256-GCM");
    expect(ltrValues.filter(value => /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(value ?? "")).length).toBeGreaterThan(0);
  });

  it("announces initial loading and hides decorative skeletons", async () => {
    state.query = { data: undefined, isLoading: true, isFetching: true, error: null, dataUpdatedAt: 0 };
    await render();
    const loading = container.querySelector('[role="status"][aria-busy="true"]')!;
    expect(loading.getAttribute("aria-label")).toBe("جارٍ تحميل حالة النسخ الاحتياطية");
    expect(loading.querySelector('[aria-hidden="true"]')?.querySelectorAll("section")).toHaveLength(3);
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).not.toContain("آخر قراءة ناجحة للمراقبة");
  });
  it("uses the server stale assessment even when the browser clock and raw passed status disagree", async () => {
    state.query.data.backup.status = "stale";
    state.query.data.restoreDrill.status = "stale";
    state.query.data.lastRestoreDrill.restoreDrillStatus = "passed";
    await render();
    expect(container.textContent).toContain("آخر نجاح متقادم حسب الخادم");
    const drillPanel = [...container.querySelectorAll("section")].find(panel => panel.querySelector("h2")?.textContent === "حالة تمرين الاستعادة")!;
    expect(drillPanel.textContent).toContain("اختبار الاستعادة متقادم");
    expect(drillPanel.querySelector(".milon-v8-status--success")).toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("shows failed attempt separately from older successful backup and reaches the last recent row", async () => {
    const success = fixture().latest;
    const failed = { ...success, id: 2, status: "failed", createdAt: "2026-11-21T09:00:00Z", failureSummary: "REDACTED-FAILURE" };
    state.query.data = { ...fixture(), lastAttempt: failed, runs: [failed, ...Array.from({ length: 29 }, (_, i) => ({ ...success, id: i + 3 }))] };
    await render();
    expect(container.textContent).toContain("المحاولة الأخيرة فاشلة");
    expect(container.textContent).toContain("آخر نسخة ناجحة");
    expect(container.textContent).toContain("REDACTED-FAILURE");
    expect(container.querySelectorAll("tbody tr")).toHaveLength(30);
    expect(container.querySelector("tbody tr:last-child")?.textContent).toContain("1,234");
    expect(container.querySelector("tbody tr:first-child td:nth-child(3)")?.textContent).toBe("—");
    expect(container.textContent).toContain("النجاح التاريخي ليس ضماناً حالياً");
  });
  it("focuses the B3 restore-drill deep link only after records become readable", async () => {
    window.location.hash = "#restore-drill";
    state.query = { data: undefined, isLoading: true, isFetching: true, error: null, dataUpdatedAt: 0 };
    await render();
    expect(container.querySelector("#restore-drill")).toBeNull();
    state.query = { data: fixture(), isLoading: false, isFetching: false, error: null, dataUpdatedAt: 1 };
    await render();
    const target = container.querySelector("#restore-drill")!;
    expect(target.getAttribute("tabindex")).toBe("-1");
    expect(target.getAttribute("aria-label")).toBe("حالة تمرين الاستعادة");
    expect(document.activeElement).toBe(target);
    expect(container.querySelectorAll("button")).toHaveLength(1);
  });
});
