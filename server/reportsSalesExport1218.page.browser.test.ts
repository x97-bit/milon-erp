/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  requests: [] as any[], screenInputs: [] as any[], downloads: [] as Array<{ format: string; doc: any; filename: string }>,
  failure: "", count: 1205, grants: new Set<string>(), blocked: false,
}));
const summary = (count: number) => ({ salesCount: count, totalDinar: count * 100, totalUSD: count * 1.25, discountDinar: 0, itemsSold: count, costDinar: count * 80, profitDinar: count * 20, marginPercent: 20, returnsCount: 0, refundDinar: 0, refundUSD: 0 });
function rows(count: number, offset: number, take: number) { return Array.from({ length: Math.min(take, Math.max(0, count - offset)) }, (_, n) => ({ id: `id-${count - offset - n}`, invoiceNumber: `INV-${count - offset - n}`, saleDate: "2026-12-10", customerName: "Synthetic", sellerName: "بائع", saleType: "cash", paymentMethod: "cash", itemsCount: 1, totalDinar: 100, totalUSD: 1.25, profitDinar: 20 })); }
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isLoading: false, isError: false, refetch: vi.fn(), canView: (page: string) => state.grants.has(page) }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ client: { reports: { sales: { query: async (input: any) => {
    state.requests.push(input);
    if (state.failure === "page" && input.exportPage.offset > 0) throw new Error("synthetic network failure");
    if (state.failure === "verify" && input.exportPage.verifyOnly) throw new Error("CONFLICT");
    const { offset, verifyOnly } = input.exportPage;
    const nextOffset = !verifyOnly && offset + 500 < state.count ? offset + 500 : null;
    return { range: { startDate: input.startDate ?? null, endDate: input.endDate ?? null }, summary: summary(state.count), bySeller: [], topItems: [], rows: verifyOnly ? [] : rows(state.count, offset, 500), truncated: nextOffset !== null, exportPage: { snapshot: "a".repeat(64), rowCount: state.count, offset, pageSize: 500, nextOffset, verified: Boolean(verifyOnly) } };
  } } } } }),
  reports: {
    sales: { useQuery: (input: any, options: any) => {
      if (options.enabled) state.screenInputs.push(input);
      return { data: options.enabled ? { range: { startDate: input.startDate ?? null, endDate: input.endDate ?? null }, summary: summary(state.count), bySeller: [], topItems: [], rows: rows(state.count, 0, 1000), truncated: state.count > 1000 } : undefined, isError: false, isFetching: false };
    } },
    purchases: { useQuery: () => ({}) }, returns: { useQuery: () => ({}) }, stock: { useQuery: () => ({}) },
  },
} }));
vi.mock("@/utils/reportsHubExports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/reportsHubExports")>();
  async function download(format: string, doc: any, filename: string, beforeDownload?: () => Promise<void>) {
    if (state.failure === "render") throw new Error("synthetic renderer failure");
    if (state.failure === "after-render") state.failure = "verify";
    await beforeDownload?.();
    state.downloads.push({ format, doc, filename });
  }
  return { ...actual, downloadReportPdf: (doc: any, filename: string, beforeDownload: any) => download("pdf", doc, filename, beforeDownload), downloadReportExcel: (doc: any, filename: string, beforeDownload: any) => download("xlsx", doc, filename, beforeDownload) };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import Reports from "@/pages/Reports";
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(path = "/reports?tab=sales&period=custom&from=2026-12-01&to=2026-12-18") {
  window.history.replaceState({}, "", path);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root?.render(createElement(Reports)); });
}
async function click(format: "pdf" | "xlsx") {
  const label = format === "pdf" ? "PDF" : "Excel";
  const button = Array.from(container!.querySelectorAll("button")).find((b) => b.textContent?.trim() === label)!;
  await act(async () => { button.click(); });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.requests = []; state.screenInputs = []; state.downloads = []; state.failure = ""; state.count = 1205; state.grants = new Set(["reports", "sales"]);
  vi.clearAllMocks();
});
afterEach(async () => { await act(async () => root?.unmount()); container?.remove(); vi.unstubAllGlobals(); });

describe("sales export 1218 actual page buttons", () => {
  it.each(["pdf", "xlsx"] as const)("custom accounting link exports ALL 1205 invoices as %s, keeps screen bounded", async (format) => {
    await render();
    expect(state.requests).toHaveLength(0);
    expect(state.screenInputs.at(-1)).toEqual({ startDate: "2026-12-01", endDate: "2026-12-18" });
    expect(container?.querySelectorAll('table[aria-label="الفواتير"] tbody tr').length).toBe(200);
    await click(format);
    expect(state.downloads).toHaveLength(1);
    const { doc, filename } = state.downloads[0];
    expect(doc.tables[2].rows).toHaveLength(1205);
    expect(doc.truncated).toBe(false);
    expect(filename).toBe(`Milon-Report-sales-2026-12-01_2026-12-18.${format}`);
    expect(state.requests.map((r) => r.exportPage.offset)).toEqual([0, 500, 1000, 0, 0]);
    expect(state.requests.every((r) => r.startDate === "2026-12-01" && r.endDate === "2026-12-18")).toBe(true);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(container?.querySelectorAll('table[aria-label="الفواتير"] tbody tr').length).toBe(200);
  });
  it.each(["page", "verify", "render", "after-render"])("%s failure saves no partial file, announces no success and releases the lock", async (failure) => {
    state.failure = failure;
    await render(); await click("pdf");
    expect(state.downloads).toHaveLength(0);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(Array.from(container!.querySelectorAll("button")).filter((b) => ["PDF", "Excel"].includes(b.textContent?.trim() ?? "")).every((b) => !b.disabled)).toBe(true);
    state.failure = "";
    await click("xlsx");
    expect(state.downloads).toHaveLength(1);
    expect(state.downloads[0].format).toBe("xlsx");
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
  it("does not query or export with an invalid incoming custom range", async () => {
    await render("/reports?tab=sales&period=custom&from=2026-12-18&to=2026-12-01");
    expect(state.screenInputs).toHaveLength(0);
    expect(state.requests).toHaveLength(0);
    const button = Array.from(container!.querySelectorAll("button")).find((b) => b.textContent?.trim() === "PDF")!;
    expect(button.disabled).toBe(true);
  });
});
