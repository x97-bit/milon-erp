/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ rows: [] as any[], load: vi.fn(), create: vi.fn(), download: vi.fn(), worksheet: vi.fn(), success: vi.fn(), error: vi.fn(), sheets: true }));
vi.mock("@/utils/excelWorkbook", () => ({
  createExcelWorkbook: async () => { state.create(); return { xlsx: { load: state.load }, worksheets: state.sheets ? [{}] : [] }; },
  worksheetToObjectRows: () => state.rows, addWorksheetFromRows: state.worksheet, downloadExcelWorkbook: state.download,
}));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (value: string | TemplateStringsArray, ...args: unknown[]) => typeof value === "string" ? value : value.reduce((out, part, i) => out + part + (args[i] ?? ""), "") }));
import { useV4containerInventoryImport } from "@/hooks/v4containerInventoryImport";
let root: Root, host: HTMLDivElement, api: ReturnType<typeof useV4containerInventoryImport>;
const input = { canManageInventory: true, suppliers: [{ id: "supplier-a", name: "Supplier A", createdAt: "2026-12-24" }], addItems: vi.fn() };
function Probe() { api = useV4containerInventoryImport(input); return null; }
async function render() { await act(async () => root.render(React.createElement(Probe))); }
function upload() { const target = { files: [{ arrayBuffer: async () => new ArrayBuffer(4) }], value: "synthetic.xlsx" }; return { target } as any; }
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); state.rows = []; state.sheets = true;
  for (const fn of [state.load, state.create, state.download, state.worksheet, state.success, state.error, input.addItems]) fn.mockReset();
  input.addItems.mockResolvedValue([]); input.canManageInventory = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("XM-14-03 inventory import parsing, submission and recovery", () => {
  it("parses English/lowercase/Arabic aliases, preserves invalid row details and never writes during preview", async () => {
    state.rows = [{ Model: "Phone A", Color: "Blue", IMEI: 123, Supplier: "SUPPLIER A" }, { الموديل: "Phone B", اللون: "Red", الرقم_التسلسلي: "wrong-alias" }, { model: "Phone C", color: "Green", imei: "456", notes: "original note" }];
    await render(); const event = upload(); await act(async () => api.handleExcelImport(event));
    expect(event.target.value).toBe(""); expect(api.showImportModal).toBe(true); expect(input.addItems).not.toHaveBeenCalled();
    expect(api.importData).toMatchObject([{ rowNumber: 2, imei: "123", isValid: true }, { rowNumber: 3, isValid: false, error: "IMEI required" }, { rowNumber: 4, imei: "456", notes: "original note", isValid: true }]);
    await act(async () => api.handleConfirmImport());
    expect(input.addItems).toHaveBeenCalledTimes(1); expect(input.addItems.mock.calls[0][0]).toEqual([
      { name: "Phone A", productType: "phone", model: "Phone A", color: "Blue", imei: "123", storage: "", supplierId: "supplier-a", supplierName: "SUPPLIER A", notes: "" },
      { name: "Phone C", productType: "phone", model: "Phone C", color: "Green", imei: "456", storage: "", supplierId: undefined, supplierName: "", notes: "original note" },
    ]); expect(api.showImportModal).toBe(false); expect(api.importData).toEqual([]);
  });
  it("blocks same-turn duplicate confirmations and retains every preview row and error on rejection for explicit retry", async () => {
    state.rows = [{ Model: "Phone A", Color: "Blue", IMEI: "original-imei" }]; await render(); await act(async () => api.handleExcelImport(upload()));
    const before = structuredClone(api.importData); let reject!: (error: Error) => void;
    input.addItems.mockImplementationOnce(() => new Promise((_yes, no) => { reject = no; }));
    let first!: Promise<void>; await act(async () => { first = api.handleConfirmImport(); });
    await act(async () => api.handleConfirmImport()); expect(input.addItems).toHaveBeenCalledTimes(1); expect(api.isImporting).toBe(true);
    await act(async () => { reject(new Error("synthetic batch rolled back")); await first; });
    expect(api.showImportModal).toBe(true); expect(api.importData).toEqual(before); expect(api.importError).toBe("synthetic batch rolled back"); expect(api.isImporting).toBe(false);
    await act(async () => api.handleConfirmImport()); expect(input.addItems).toHaveBeenCalledTimes(2); expect(api.importData).toEqual([]); expect(api.showImportModal).toBe(false);
  });
  it("does not parse or confirm under denied grants, and rejects an entirely invalid preview", async () => {
    input.canManageInventory = false; await render(); await act(async () => api.handleExcelImport(upload())); await act(async () => api.handleConfirmImport());
    expect(state.create).not.toHaveBeenCalled(); expect(input.addItems).not.toHaveBeenCalled();
    input.canManageInventory = true; state.rows = [{}]; await render(); await act(async () => api.handleExcelImport(upload())); await act(async () => api.handleConfirmImport());
    expect(input.addItems).not.toHaveBeenCalled(); expect(api.importData[0].error).toBe("Model required"); expect(api.showImportModal).toBe(true);
  });
  it.each(["missing-sheet", "parse-error"])("keeps explicit %s error distinct from a valid empty inventory and resets the file input", async reason => {
    if (reason === "missing-sheet") state.sheets = false; else state.load.mockRejectedValue(new Error("bad workbook"));
    await render(); const event = upload(); await act(async () => api.handleExcelImport(event));
    expect(api.importError).toBe("Failed to parse Excel file. Please check the format."); expect(api.showImportModal).toBe(false); expect(event.target.value).toBe(""); expect(input.addItems).not.toHaveBeenCalled();
  });
  it("downloads the unchanged six-column template without writing inventory", async () => {
    await render(); await act(async () => api.downloadTemplate());
    expect(state.worksheet.mock.calls[0][1]).toBe("Inventory"); expect(state.worksheet.mock.calls[0][2][0]).toEqual(["Model", "Color", "IMEI", "Storage", "Supplier", "Notes"]);
    expect(state.download).toHaveBeenCalledWith(expect.anything(), "inventory_template.xlsx"); expect(input.addItems).not.toHaveBeenCalled();
  });
});
