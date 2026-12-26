/* @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportDocument } from "@/utils/reportsHubExports";

const mock = vi.hoisted(() => ({
  events: [] as string[], failRender: false, failBuffer: false,
  save: vi.fn(), pdfBlob: vi.fn(() => new Blob(["pdf"])),
}));
vi.mock("@/utils/excelWorkbook", () => ({
  createExcelWorkbook: async () => ({ xlsx: { writeBuffer: async () => {
    mock.events.push("buffer");
    if (mock.failBuffer) throw new Error("synthetic buffer failure");
    return new Uint8Array([1, 2, 3]);
  } } }),
  addWorksheetFromRows: () => ({ getColumn: () => ({}), getRow: () => ({}) }),
  downloadExcelWorkbook: mock.save,
}));
vi.mock("html2canvas", () => ({ default: async () => {
  mock.events.push("canvas");
  if (mock.failRender) throw new Error("synthetic render failure");
  return { width: 794, height: 1123, toDataURL: () => "data:image/jpeg;base64,page" };
} }));
vi.mock("jspdf", () => ({ default: vi.fn(() => ({ output: mock.pdfBlob, getNumberOfPages: () => 1, setPage: vi.fn(), setTextColor: vi.fn(), setFontSize: vi.fn(), text: vi.fn() })) }));
vi.mock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "" }));
vi.mock("@/utils/pdfA4Pages", () => ({ addCanvasAsA4Pages: vi.fn(), measurePageBreakpoints: () => [] }));
import { downloadReportExcel, downloadReportPdf } from "@/utils/reportsHubExports";

const doc: ReportDocument = {
  key: "sales", title: "Synthetic", storeName: "Store", periodLabel: "All", generatedAt: "18/12/2026", metrics: [],
  salesExport1218: { snapshot: "a".repeat(64), rowCount: 1 }, truncated: false,
  tables: [
    { title: "By seller", columns: [{ label: "Seller" }], rows: [] },
    { title: "Top items", columns: [{ label: "Item" }], rows: [] },
    { title: "Invoices", columns: [{ label: "Invoice" }], rows: [["INV-1"]] },
  ],
};
let clicks: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  mock.events = []; mock.failRender = false; mock.failBuffer = false;
  vi.clearAllMocks();
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:synthetic"), revokeObjectURL: vi.fn() });
  clicks = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { mock.events.push("download"); });
  const iframeDocument = document.implementation.createHTMLDocument("synthetic");
  Object.defineProperty(iframeDocument, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
  const append = document.body.appendChild.bind(document.body);
  vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
    if (node instanceof HTMLIFrameElement) Object.defineProperty(node, "contentDocument", { configurable: true, value: iframeDocument });
    return append(node);
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("sales export 1218 real download guards", () => {
  it("never permits direct sales downloads without a fresh verification callback", async () => {
    await expect(downloadReportPdf(doc, "synthetic.pdf")).rejects.toThrow("SALES_EXPORT_VERIFICATION_REQUIRED");
    await expect(downloadReportExcel(doc, "synthetic.xlsx")).rejects.toThrow("SALES_EXPORT_VERIFICATION_REQUIRED");
    expect(clicks).not.toHaveBeenCalled();
    expect(mock.events).toHaveLength(0);
  });
  it("Excel serializes first, then verifies, then downloads: no async serialization gap", async () => {
    await downloadReportExcel(doc, "synthetic.xlsx", async () => { mock.events.push("verify"); });
    expect(mock.events).toEqual(["buffer", "verify", "download"]);
    expect(mock.save).not.toHaveBeenCalled();
    expect(clicks).toHaveBeenCalledTimes(1);
  });
  it("Excel saves NOTHING if final data verification fails after writeBuffer", async () => {
    await expect(downloadReportExcel(doc, "synthetic.xlsx", async () => { mock.events.push("verify"); throw new Error("CONFLICT"); })).rejects.toThrow("CONFLICT");
    expect(mock.events).toEqual(["buffer", "verify"]);
    expect(clicks).not.toHaveBeenCalled();
    expect(mock.save).not.toHaveBeenCalled();
  });
  it("Excel saves NOTHING on serialization failure and does not claim final verification", async () => {
    mock.failBuffer = true;
    const verify = vi.fn();
    await expect(downloadReportExcel(doc, "synthetic.xlsx", verify)).rejects.toThrow("synthetic buffer failure");
    expect(verify).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();
  });
  it("PDF renders first, then verifies, then saves and cleans its iframe", async () => {
    await downloadReportPdf(doc, "synthetic.pdf", async () => { mock.events.push("verify"); });
    expect(mock.events).toEqual(["canvas", "verify", "download"]);
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(document.querySelector("iframe")).toBeNull();
  });
  it("PDF saves NOTHING if the final verification fails and still cleans iframe", async () => {
    await expect(downloadReportPdf(doc, "synthetic.pdf", async () => { mock.events.push("verify"); throw new Error("CONFLICT"); })).rejects.toThrow("CONFLICT");
    expect(mock.events).toEqual(["canvas", "verify"]);
    expect(clicks).not.toHaveBeenCalled();
    expect(mock.pdfBlob).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });
  it("PDF saves NOTHING on render failure and still cleans iframe", async () => {
    mock.failRender = true;
    const verify = vi.fn();
    await expect(downloadReportPdf(doc, "synthetic.pdf", verify)).rejects.toThrow("synthetic render failure");
    expect(verify).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();
    expect(document.querySelector("iframe")).toBeNull();
  });
});
