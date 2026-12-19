/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  language: "en" as "ar" | "en",
  query: {
    data: undefined as unknown,
    isLoading: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  },
  inputs: [] as Record<string, unknown>[],
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  createWorkbook: vi.fn(),
  addRows: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    direction: state.language === "ar" ? "rtl" : "ltr",
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => ({ data: { journalView: true }, isLoading: false, isError: false, refetch: vi.fn() }) } },
    cashRegister: {
      journal: {
        useQuery: (input: Record<string, unknown>) => {
          state.inputs.push(input);
          return state.query;
        },
      },
    },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, info: state.info, error: state.error },
}));
vi.mock("@/utils/excelWorkbook", () => ({
  createExcelWorkbook: state.createWorkbook,
  addWorksheetFromRows: state.addRows,
  downloadExcelWorkbook: state.download,
}));

import Journal from "@/pages/Journal";

const ledger = {
  entries: [
    {
      id: "synthetic-journal-1",
      sequenceNumber: 1,
      entryDate: "2026-11-21",
      entryType: "sale",
      description: "Synthetic transaction",
      relatedParty: "Synthetic party",
      referenceType: "sale",
      referenceId: "synthetic-reference",
      debitAmountIQD: 1255000,
      creditAmountIQD: 0,
      debitAmountUSD: "400",
      creditAmountUSD: "0",
      createdAt: "2026-11-21T08:00:00Z",
    },
  ],
  hasMore: false,
  totals: {
    count: 1,
    debitIQD: 1255000,
    creditIQD: 0,
    debitUSD: 400,
    creditUSD: 0,
  },
  entryTypes: ["sale"],
};
let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Journal)));
}
function exportButton() {
  return [...container!.querySelectorAll<HTMLButtonElement>("button")].find(
    button =>
      button.textContent?.includes("Export displayed") ||
      button.textContent?.includes("Exporting") ||
      button.textContent?.includes("تصدير المعروض")
  )!;
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "en";
  state.inputs.length = 0;
  state.query = {
    data: ledger,
    isLoading: false,
    isFetching: false,
    isError: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  };
  state.createWorkbook.mockResolvedValue({ syntheticWorkbook: true });
  state.download.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("Workspace v8 Journal presentation and awaited export", () => {
  it("discloses partial rows and full-filter totals before download without changing the query or workbook layout", async () => {
    state.query.data = {
      ...ledger,
      hasMore: true,
      totals: { ...ledger.totals, count: 123 },
    };
    await render();
    const hint = container!.querySelector("#journal-export-status")!;
    expect(hint.textContent).toContain("displayed entries: 1 of 123");
    expect(hint.textContent).toContain(
      "totals cover the entire selected period and filters"
    );
    expect(exportButton().getAttribute("aria-describedby")).toBe(
      "journal-export-status"
    );
    const queryBeforeExport = { ...state.inputs.at(-1) };
    await act(async () => exportButton().click());
    expect(state.inputs.at(-1)).toEqual(queryBeforeExport);
    expect(queryBeforeExport.limit).toBe(100);
    const rows = state.addRows.mock.calls[0][2];
    expect(rows[2]).toEqual(["Entry count in period", 123, "Exported entry count", 1]);
    expect(rows[4]).toEqual([
      "Entry number",
      "Date",
      "Type",
      "Description",
      "Party",
      "Reference",
      "Recorded debit activity IQD",
      "Recorded credit activity IQD",
      "Recorded debit activity USD",
      "Recorded credit activity USD",
    ]);
    expect(rows[5]).toEqual([
      1,
      "2026-11-21",
      "Sale",
      "Synthetic transaction",
      "Synthetic party",
      "Sales invoice · synthetic-reference",
      1255000,
      0,
      400,
      0,
    ]);
    expect(rows.at(-1)).toEqual([
      "Recorded activity total for period",
      "",
      "",
      "",
      "",
      "",
      1255000,
      0,
      400,
      0,
    ]);
    expect(state.info).toHaveBeenCalledWith(
      "Exported 1 of 123 entries. Load more to export the rest of the period."
    );
    expect(state.success).not.toHaveBeenCalled();
  });

  it("waits for download and a rejected export never announces success or clears the displayed context", async () => {
    const pending = deferred();
    state.download.mockReturnValue(pending.promise);
    await render();
    const before = { ...state.inputs.at(-1) };
    await act(async () => exportButton().click());
    expect(exportButton().disabled).toBe(true);
    expect(exportButton().getAttribute("aria-busy")).toBe("true");
    expect(state.success).not.toHaveBeenCalled();
    expect(state.info).not.toHaveBeenCalled();
    await act(async () =>
      pending.reject(new Error("Synthetic download rejected"))
    );
    expect(state.error).toHaveBeenCalledWith(
      "Unable to export the file. Please try again."
    );
    expect(state.success).not.toHaveBeenCalled();
    expect(state.info).not.toHaveBeenCalled();
    expect(exportButton().disabled).toBe(false);
    expect(container!.textContent).toContain("Synthetic transaction");
    expect(container!.textContent).toContain("1,255,000 IQD");
    expect(state.inputs.at(-1)).toEqual(before);
    expect(state.download).toHaveBeenCalledTimes(1);
  });

  it("announces confirmed success in the existing selected language only after download resolves", async () => {
    state.language = "ar";
    const pending = deferred();
    state.download.mockReturnValue(pending.promise);
    await render();
    await act(async () => exportButton().click());
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    expect(state.success).toHaveBeenCalledWith("تم تصدير دفتر اليومية");
    expect(state.error).not.toHaveBeenCalled();
  });

  it("uses narrow-period guidance at the existing 500-entry limit without changing the query contract", async () => {
    state.query.data = {
      ...ledger,
      hasMore: true,
      totals: { ...ledger.totals, count: 600 },
    };
    await render();
    for (let i = 0; i < 4; i++) {
      const more = [
        ...container!.querySelectorAll<HTMLButtonElement>("button"),
      ].find(button => button.textContent === "Load more entries")!;
      await act(async () => more.click());
    }
    expect(state.inputs.at(-1)?.limit).toBe(500);
    expect(
      container!.querySelector("#journal-export-status")!.textContent
    ).toContain("narrow the period to export the rest");
    expect(
      [...container!.querySelectorAll("button")].some(
        button => button.textContent === "Load more entries"
      )
    ).toBe(false);
    await act(async () => exportButton().click());
    expect(state.info).toHaveBeenCalledWith(
      "Exported 1 of 600 entries. The 500-entry display limit was reached; narrow the period to export the rest."
    );
    expect(state.inputs.at(-1)?.limit).toBe(500);
  });

  it("links the original invalid date-range state to both inputs without changing min/max or hiding controls", async () => {
    await render();
    const from = container!.querySelector<HTMLInputElement>("#journal-from")!;
    const to = container!.querySelector<HTMLInputElement>("#journal-to")!;
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      setValue.call(from, "2099-12-31");
      from.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(from.getAttribute("aria-invalid")).toBe("true");
    expect(to.getAttribute("aria-invalid")).toBe("true");
    expect(from.getAttribute("aria-describedby")).toBe("journal-range-error");
    expect(to.getAttribute("aria-describedby")).toBe("journal-range-error");
    expect(container!.querySelector("#journal-range-error")?.textContent).toBe(
      "The start date must precede the end date."
    );
    expect(from.max).toBe(to.value);
    expect(to.min).toBe(from.value);
    expect(exportButton().disabled).toBe(true);
    expect(container!.textContent).not.toContain("1,255,000 IQD");
  });

  it("keeps the query controls and order during refresh and hides cached figures", async () => {
    await render();
    const fields = [
      ...container!.querySelectorAll("input, button[role='combobox']"),
    ].map(field => field.id);
    expect(fields).toEqual([
      "journal-search",
      "journal-entry-type",
      "journal-from",
      "journal-to",
    ]);
    for (const id of fields)
      expect(container!.querySelector(`label[for='${id}']`)).not.toBeNull();
    state.query = { ...state.query, isFetching: true };
    await act(async () => root!.render(createElement(Journal)));
    expect(container!.textContent).toContain("Refreshing entries");
    expect(container!.textContent).not.toContain("1,255,000 IQD");
    expect(container!.querySelector("#journal-search")).not.toBeNull();
    expect(exportButton().disabled).toBe(true);
    expect(
      container!.querySelector('[data-milon-page="Journal"]')
    ).not.toBeNull();
  });
});
