/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsolidatedAccountingExport } from "./accountingExport";

const exportMocks = vi.hoisted(() => ({ pdf: vi.fn().mockResolvedValue(undefined), excel: vi.fn().mockResolvedValue(undefined) }));
const toastMocks = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), error: vi.fn() }));
const consolidatedInputs = vi.hoisted(() => [] as Array<{ startDate: string; endDate: string }>);

const consolidated: ConsolidatedAccountingExport = {
  generatedAt: "2026-09-06T12:30:00.000Z",
  store: { id: "store-a", name: "متجر ميلون" },
  period: { startDate: "2026-08-06", endDate: "2026-09-06" },
  report: {
    revenue: { phoneSales: 100_000, phoneSalesUSD: 0, accessories: 0, externalMaintenance: 0, returns: 0, total: 100_000 },
    costs: { phonePurchase: 70_000, accessories: 0, externalMaintenance: 0, expenses: 0, total: 70_000 },
    profit: { gross: 30_000, net: 30_000, margin: "30.0" },
    counts: { phoneSales: 1, accessories: 0, externalMaintenance: 0, returns: 0 }, expensesByCategory: [], dailySales: [],
  },
  cashFlow: { inflows: [], outflows: [], totalIn: 100_000, totalOut: 0, netFlow: 100_000, source: "journal" },
  receivables: { debts: { items: [], total: 0 }, installments: { items: [], total: 0 }, delivery: { items: [], total: 0 }, aging: {}, collectionPriority: [], grandTotal: 0 },
  reconciliation: { status: "open", periods: [] },
};

function queryResult(path: string, input?: unknown) {
  const requestedPeriod = input && typeof input === "object" && "startDate" in input && "endDate" in input
    ? input as { startDate: string; endDate: string }
    : consolidated.period;
  return {
    data: undefined,
    error: null,
    isLoading: false,
    refetch: path === "accounting.reports.consolidated"
      ? vi.fn().mockResolvedValue({ data: { ...consolidated, period: requestedPeriod }, error: null })
      : vi.fn().mockResolvedValue({ data: undefined, error: null }),
  };
}

function createTrpcNode(path = ""): any {
  return new Proxy(() => undefined, {
    get(_target, property) {
      const key = String(property);
      if (key === "useQuery") return (input?: unknown) => {
        if (path === "accounting.reports.consolidated" && input && typeof input === "object") consolidatedInputs.push(input as { startDate: string; endDate: string });
        return queryResult(path, input);
      };
      if (key === "useMutation") return () => ({ mutate: vi.fn(), isPending: false });
      if (key === "useUtils") return () => createTrpcNode("utils");
      if (key === "invalidate") return vi.fn().mockResolvedValue(undefined);
      return createTrpcNode(path ? `${path}.${key}` : key);
    },
  });
}

vi.mock("@/lib/trpc", () => ({ trpc: createTrpcNode() }));
vi.mock("@/utils/accountingReportExports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/accountingReportExports")>();
  return { ...actual, downloadConsolidatedAccountingPdf: exportMocks.pdf, downloadConsolidatedAccountingExcel: exportMocks.excel };
});
vi.mock("sonner", () => ({ toast: toastMocks }));

import Accounting from "@/pages/Accounting";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  consolidatedInputs.length = 0;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

async function renderAccounting(width: number, initialExportPeriod: "month" | "custom" = "month") {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(Accounting, { initialExportPeriod })));
}

async function changeInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe.each([390, 1280])("consolidated accounting export actions at %ipx", (width) => {
  it("downloads both formats from the same server response", async () => {
    await renderAccounting(width);
    const buttons = Array.from(container?.querySelectorAll("button") || []);
    const pdfButton = buttons.find((button) => button.textContent?.includes("PDF مجمّع"));
    const excelButton = buttons.find((button) => button.textContent?.includes("Excel مجمّع"));
    expect(pdfButton).toBeDefined();
    expect(excelButton).toBeDefined();
    await act(async () => { pdfButton?.click(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { excelButton?.click(); await Promise.resolve(); await Promise.resolve(); });
    const exportedPdf = exportMocks.pdf.mock.calls[0]?.[0] as ConsolidatedAccountingExport;
    expect(exportedPdf.period).toEqual(consolidatedInputs.at(-1));
    expect(exportMocks.excel).toHaveBeenCalledWith(exportedPdf, expect.any(Function));
    expect(exportMocks.excel.mock.calls[0][1]).not.toThrow();
    expect(toastMocks.success).toHaveBeenCalledTimes(2);
  });

  it("uses the exact custom start and end dates and blocks a reversed range", async () => {
    await renderAccounting(width, "custom");
    const start = container?.querySelector<HTMLInputElement>("#accounting-export-start-date");
    const end = container?.querySelector<HTMLInputElement>("#accounting-export-end-date");
    expect(start).toBeDefined();
    expect(end).toBeDefined();
    await changeInput(start!, "2026-07-01");
    await changeInput(end!, "2026-07-31");
    expect(consolidatedInputs.at(-1)).toEqual({ startDate: "2026-07-01", endDate: "2026-07-31" });
    let pdfButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("PDF مجمّع"));
    await act(async () => { pdfButton?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(exportMocks.pdf).toHaveBeenCalledWith(expect.objectContaining({ period: { startDate: "2026-07-01", endDate: "2026-07-31" } }), expect.any(Function));
    const beforeSave = exportMocks.pdf.mock.calls[0][1];
    expect(beforeSave).not.toThrow();

    exportMocks.pdf.mockClear();
    await changeInput(start!, "2026-08-05");
    expect(beforeSave).toThrow("ACCOUNTING_EXPORT_SCOPE_CHANGED");
    await changeInput(end!, "2026-08-01");
    pdfButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("PDF مجمّع"));
    expect((pdfButton as HTMLButtonElement).disabled).toBe(true);
    expect(container?.textContent).toContain("تاريخ النهاية يجب أن يساوي تاريخ البداية أو يأتي بعده");
    expect(exportMocks.pdf).not.toHaveBeenCalled();
  });
});
