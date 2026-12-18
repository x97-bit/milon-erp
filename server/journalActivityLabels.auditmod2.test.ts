/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journalActivityCopy1218 } from "../client/src/lib/journalActivityCopy1218";
import { journalActivityExportRows1218 } from "../client/src/utils/journalActivityExport1218";

const state = vi.hoisted(() => ({
  locale: "en" as "ar" | "en" | "ckb",
  permissions: {} as Record<string, unknown>,
  permissionLoading: false,
  permissionError: false,
  query: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, isPlaceholderData: false, refetch: vi.fn() },
  inputs: [] as Record<string, unknown>[],
  addRows: vi.fn(),
  createWorkbook: vi.fn(),
  download: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: state.locale,
  language: state.locale === "en" ? "en" : "ar",
  text: (ar: string, en: string) => state.locale === "en" ? en : ar,
}) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: state.permissions, isLoading: state.permissionLoading, isError: state.permissionError, refetch: vi.fn() }) } },
  cashRegister: { journal: { useQuery: (input: Record<string, unknown>) => { state.inputs.push(input); return state.query; } } },
} }));
vi.mock("@/utils/excelWorkbook", () => ({ createExcelWorkbook: state.createWorkbook, addWorksheetFromRows: state.addRows, downloadExcelWorkbook: state.download }));
vi.mock("sonner", () => ({ toast: { success: state.success, info: state.info, error: vi.fn() } }));
import Journal from "@/pages/Journal";

const entries = [
  { id: "synthetic-opening", sequenceNumber: 3, entryDate: "2026-12-18", entryType: "inventory_opening", description: "Synthetic non-cash opening", relatedParty: null, referenceType: "inventory_manual_batch", referenceId: "synthetic-batch", debitAmountIQD: 0, creditAmountIQD: 950000, debitAmountUSD: "0", creditAmountUSD: "20.25", createdAt: "2026-12-18T08:00:00Z" },
  { id: "synthetic-reversal", sequenceNumber: 2, entryDate: "2026-12-18", entryType: "supplier_payment_reversal", description: "Synthetic reversal", relatedParty: "Opaque party =SUM(A1)", referenceType: "supplier_payment", referenceId: "synthetic-payment", debitAmountIQD: 125000, creditAmountIQD: 0, debitAmountUSD: "9.12", creditAmountUSD: null, createdAt: "2026-12-18T07:00:00Z" },
];
const totals = { count: 17, debitIQD: 625000, creditIQD: 1450000, debitUSD: 19.12, creditUSD: 50.25 };
const ledger = { entries, totals, hasMore: true, entryTypes: entries.map(entry => entry.entryType) };
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(Journal)));
}
const tillLink = () => container!.querySelector<HTMLAnchorElement>('a[href="/cash-register"]');
const exportButton = () => [...container!.querySelectorAll<HTMLButtonElement>("button")].find(button => /Export displayed|تصدير المعروض/.test(button.textContent ?? ""))!;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-employee");
  sessionStorage.setItem("authRole", "employee");
  state.locale = "en";
  state.permissions = { journalView: true };
  state.permissionLoading = false;
  state.permissionError = false;
  state.inputs = [];
  state.query = { data: ledger, isLoading: false, isFetching: false, isError: false, isPlaceholderData: false, refetch: vi.fn() };
  state.createWorkbook.mockResolvedValue({ synthetic: true });
  state.download.mockResolvedValue(undefined);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  document.body.innerHTML = "";
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("journal recorded activity labels — isolated synthetic data", () => {
  it.each(["ar", "en", "ckb"] as const)("labels summaries, desktop, mobile, details and tooltips as activity in %s without changing amounts", async locale => {
    state.locale = locale;
    const copy = journalActivityCopy1218(locale);
    await render();
    const body = container!.textContent!;
    for (const label of [copy.totalDebit, copy.totalCredit, copy.net, copy.debit, copy.credit, copy.explanation, copy.subtitle, copy.periodTotal]) expect(body).toContain(label);
    expect(body).toContain("625,000 IQD");
    expect(body).toContain("1,450,000 IQD");
    expect(body).toContain("-825,000 IQD");
    expect(body).toContain("-$31.13");
    expect(body).not.toMatch(/Debit means cash inflow|credit means cash outflow|المدين حركة داخلة إلى الصندوق|إجمالي المدين \(داخل\)|إجمالي الدائن \(خارج\)/);
    for (const [index, help] of [[5, copy.debitHelp], [6, copy.creditHelp]] as const) {
      const header = container!.querySelectorAll("thead th")[index];
      expect(header.getAttribute("title")).toBe(help);
      expect(header.getAttribute("aria-describedby")).toBe("journal-activity-help");
    }
    for (const help of [copy.debitHelp, copy.creditHelp, copy.netHelp]) expect([...container!.querySelectorAll("[title]")].some(node => node.getAttribute("title") === help)).toBe(true);
    const before = structuredClone(state.inputs.at(-1));
    const opener = container!.querySelector<HTMLButtonElement>('tbody button')!;
    await act(async () => opener.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(copy.debit);
    expect(dialog.textContent).toContain(copy.credit);
    expect(dialog.textContent).toContain(copy.explanation);
    expect([...dialog.querySelectorAll("dt")].some(node => node.title === copy.debitHelp)).toBe(true);
    expect(dialog.textContent).toContain("950,000 IQD");
    expect(dialog.textContent).toContain("$20.25");
    expect(state.inputs.at(-1)).toEqual(before);
    expect(state.inputs[0].limit).toBe(100);
  });

  it.each([
    ["journal-only", { journalView: true }, false],
    ["accounting viewer", { journalView: true, accountingView: true }, true],
    ["blind till operator", { journalView: true, cashRegisterOperate: true }, true],
    ["accounting manager without view", { journalView: true, accountingManage: true }, false],
    ["reports reader", { journalView: true, reportsView: true }, false],
  ] as const)("only offers the permitted till screen to %s", async (_role, permissions, allowed) => {
    state.permissions = permissions;
    await render();
    expect(Boolean(tillLink())).toBe(allowed);
    if (allowed) {
      expect(tillLink()!.title).toBe(journalActivityCopy1218("en").tillHelp);
      expect(tillLink()!.textContent).toBe("Open cash register");
      expect(tillLink()!.getAttribute("aria-describedby")).toBe("journal-activity-help");
    }
    // No till balance/status query exists in the mock: rendering must not fetch either.
    expect(state.inputs.at(-1)).toMatchObject({ limit: 100, search: undefined, entryType: undefined });
  });

  it.each(["loading", "error"] as const)("fails closed for a permission %s even with cached grants", async status => {
    state.permissions = { journalView: true, accountingView: true };
    state.permissionLoading = status === "loading";
    state.permissionError = status === "error";
    await render();
    expect(tillLink()).toBeNull();
  });

  it.each(["admin", "store_admin", "root"])("keeps authorized %s till access", async role => {
    sessionStorage.setItem("authRole", role);
    state.permissionError = true;
    await render();
    expect(tillLink()).not.toBeNull();
  });

  it("removes the link when its permission is revoked without changing financial queries", async () => {
    state.permissions = { journalView: true, accountingView: true };
    await render();
    expect(tillLink()).not.toBeNull();
    const input = structuredClone(state.inputs.at(-1));
    state.permissions = { journalView: true };
    await act(async () => root!.render(createElement(Journal)));
    expect(tillLink()).toBeNull();
    expect(state.inputs.at(-1)).toEqual(input);
  });

  it.each(["ar", "en", "ckb"] as const)("exports %s activity labels, partial-scope disclosure and original server amounts", async locale => {
    state.locale = locale;
    const copy = journalActivityCopy1218(locale);
    await render();
    const before = structuredClone(state.inputs.at(-1));
    await act(async () => exportButton().click());
    expect(state.addRows).toHaveBeenCalledOnce();
    const [workbook, sheetName, rows, widths] = state.addRows.mock.calls[0];
    expect(workbook).toEqual({ synthetic: true });
    expect(sheetName).toBe(copy.journal);
    expect(rows[0]).toEqual([copy.journal, copy.explanation]);
    expect(rows[1][2]).toBe(copy.exportScope);
    expect(rows[2]).toEqual([copy.periodCount, 17, copy.displayedCount, 2]);
    expect(rows[3]).toEqual([copy.currencyHelp]);
    expect(rows[4].slice(6)).toEqual([`${copy.debit} IQD`, `${copy.credit} IQD`, `${copy.debit} USD`, `${copy.credit} USD`]);
    expect(rows[5].slice(6)).toEqual([0, 950000, 0, 20.25]);
    expect(rows[6].slice(6)).toEqual([125000, 0, 9.12, 0]);
    expect(rows[6][4]).toBe("Opaque party =SUM(A1)");
    expect(rows.at(-1)).toEqual([copy.periodTotal, "", "", "", "", "", 625000, 1450000, 19.12, 50.25]);
    expect(widths).toEqual([11, 13, 18, 48, 22, 18, 16, 16, 13, 13]);
    expect(state.inputs.at(-1)).toEqual(before);
    expect(state.download).toHaveBeenCalledOnce();
    expect(state.info).toHaveBeenCalledOnce();
    expect(state.success).not.toHaveBeenCalled();
    if (locale === "en") {
      expect(rows[5][2]).toBe("Inventory opening balance");
      expect(rows[6][2]).toBe("Reversal: Supplier payment");
    }
  });

  it("handles null amounts and absent totals without mutating or inventing cash values", () => {
    const entry = { ...entries[0], relatedParty: null, referenceType: null, referenceId: null, debitAmountIQD: null, creditAmountIQD: null, debitAmountUSD: null, creditAmountUSD: null };
    const before = structuredClone(entry);
    const copy = journalActivityCopy1218("ar");
    const rows = journalActivityExportRows1218({ entries: [Object.freeze(entry)], totals: undefined, periodLabel: "synthetic period", copy, label: value => value ?? "—" });
    expect(entry).toEqual(before);
    expect(rows[5].slice(4)).toEqual(["", "", 0, 0, 0, 0]);
    expect(rows.at(-1)).toEqual([copy.periodTotal, "", "", "", "", "", 0, 0, 0, 0]);
    expect(rows[2]).toEqual([copy.periodCount, 1, copy.displayedCount, 1]);
  });

  it.each(["loading", "refreshing", "error"] as const)("retains disclosure but hides unconfirmed figures and disables export during %s", async status => {
    state.query.isLoading = status === "loading";
    state.query.isFetching = status === "refreshing";
    state.query.isError = status === "error";
    await render();
    expect(container!.textContent).toContain(journalActivityCopy1218("en").explanation);
    expect(container!.textContent).not.toContain("625,000 IQD");
    expect(exportButton().disabled).toBe(true);
    expect(state.addRows).not.toHaveBeenCalled();
  });
});
