/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchStockWindow } from "@/components/sales/pos/posLogic";

const h = vi.hoisted(() => ({ renders: 0, maxDomPages: 0, failAt: 0, abortAt: 0,
  controller: undefined as AbortController | undefined, downloads: 0, imageFailure: false,
  canvases: [] as Array<{ width: number; height: number }>, pdfPages: 0 }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (parts: TemplateStringsArray, ...values: unknown[]) => parts.reduce((all, part, index) => all + part + (values[index] ?? ""), "") }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, language: "en", locale: "en" }) }));
vi.mock("@/components/sales/pos/PosPresentation", () => ({ usePosPresentation: () => ({
  productTypeLabel: (type: string) => type,
  searchWindow: (rows: any[], query: string, offset: number, limit: number, type: string) => searchStockWindow(rows, query, { phone: "Phone", accessory: "Accessory" }, offset, limit, type),
}) }));
vi.mock("@/components/sales/pos/PosDialog", () => ({ PosDialog: ({ open, children, footer }: any) => open ? React.createElement("div", null, children, footer) : null }));
vi.mock("@/components/sales/pos/PosThumb", () => ({ PosThumb: () => React.createElement("span", null, "photo") }));
vi.mock("@/components/sales/pos/posIcons", () => ({ PosIcon: () => React.createElement("span") }));
vi.mock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "" }));
vi.mock("html2canvas", () => ({ default: async (page: HTMLElement) => {
  h.renders++;
  h.maxDomPages = Math.max(h.maxDomPages, page.ownerDocument.querySelectorAll(".page").length);
  if (h.failAt === h.renders) throw new Error("synthetic page failure");
  const canvas = { width: 794, height: 1123, toDataURL: () => "data:image/jpeg;base64,AA" };
  h.canvases.push(canvas);
  if (h.abortAt === h.renders) h.controller?.abort();
  return canvas;
} }));
vi.mock("jspdf", () => ({ default: class {
  addPage() { h.pdfPages++; }
  getNumberOfPages() { return h.pdfPages + 1; }
  setPage(n: number) { expect(n).toBeGreaterThan(0); expect(n).toBeLessThanOrEqual(h.pdfPages + 1); }
  setTextColor() {}
  setFontSize() {}
  text(label: string) { expect(label.endsWith(`/${h.pdfPages + 1}`)).toBe(true); }
  addImage() { if (h.imageFailure) throw new Error("synthetic add image failure"); }
  output() { return new Blob(["synthetic pdf"]); }
} }));
import { PosProductPicker } from "@/components/sales/pos/PosProductPicker";
import { downloadReportPdf, type ReportDocument } from "@/utils/reportsHubExports";
import { addCanvasAsA4Pages } from "@/utils/pdfA4Pages";
let root: Root | undefined, container: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(h, { renders: 0, maxDomPages: 0, failAt: 0, abortAt: 0, controller: undefined, downloads: 0, imageFailure: false, canvases: [], pdfPages: 0 });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { h.downloads++; });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:test") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const stock = (id: string) => ({ id, name: `Phone ${id}`, productType: "phone", quantity: 1, reservedQuantity: 0, salePriceDinar: 1000 });
async function mount(props: any) {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root?.render(React.createElement(PosProductPicker, props)));
}
function button(text: string) {
  return Array.from(container!.querySelectorAll("button")).find(node => node.textContent?.includes(text))!;
}
describe("XM-15-01 bounded picker DOM without losing the cart", () => {
  it("renders at most 50 of 100000 rows, retains selected quantities between pages and adds the correct paged row", async () => {
    const rows = Array.from({ length: 100_000 }, (_, index) => stock(String(index)));
    const selected = new Map([["0", 1], ["50", 1]]), add = vi.fn(() => true);
    await mount({ open: true, onOpenChange: vi.fn(), rows, selectedQuantities: selected, onAdd: add, renderStock: () => null });
    expect(container!.querySelectorAll("[data-picker-row]")).toHaveLength(50);
    expect(container!.querySelector('[data-picker-row="0"]')?.className).toBe("out");
    await act(async () => button("Next").click());
    expect(container!.querySelectorAll("[data-picker-row]")).toHaveLength(50);
    expect(container!.querySelector('[data-picker-row="50"]')?.className).toBe("out");
    await act(async () => container!.querySelector('[data-picker-row="51"]')!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(add.mock.calls[0][0].id).toBe("51");
    await act(async () => button("Previous").click());
    expect(container!.querySelector('[data-picker-row="0"]')?.className).toBe("out");
    expect(selected.size).toBe(2);
  });
  it("uses bounded server rows without local refiltering, pages through callbacks and blocks stale results", async () => {
    const next = vi.fn(), change = vi.fn(), add = vi.fn(() => true);
    const props = { open: true, onOpenChange: vi.fn(), rows: Array.from({ length: 50 }, (_, i) => stock(String(i))),
      selectedQuantities: new Map(), onAdd: add, renderStock: () => null,
      serverSearch: { query: "", productType: "all", page: 0, onChange: change, onNext: next, onPrevious: vi.fn(), hasNext: true, hasPrevious: false } };
    await mount(props);
    await act(async () => button("Next").click()); expect(next).toHaveBeenCalledTimes(1);
    await act(async () => root?.render(React.createElement(PosProductPicker, { ...props,
      serverSearch: { ...props.serverSearch, query: "old" } })));
    expect(button("Add to invoice").disabled).toBe(true);
    await act(async () => button("Add to invoice").click()); expect(add).not.toHaveBeenCalled();
    await act(async () => new Promise(resolve => setTimeout(resolve, 210)));
    expect(change).toHaveBeenCalledWith("", "all");
  });
});
function doc(count = 100): ReportDocument {
  return { key: "sales", title: "عربي", storeName: "متجر", generatedAt: "2026-12-24", periodLabel: "2026-12", metrics: [],
    salesExport1218: { rowCount: count, snapshot: "a".repeat(64) }, tables: [
      { title: "أ", columns: [], rows: [] }, { title: "ب", columns: [], rows: [] },
      { title: "صفوف", columns: [{ label: "نص" }], rows: Array.from({ length: count }, (_, i) => [`نص عربي ${i}`]) }] };
}
const fast = { yieldToUi: async () => {} };
const clean = () => {
  expect(document.querySelectorAll("iframe,[data-report-pdf-progress]")).toHaveLength(0);
  expect(h.canvases.every(canvas => canvas.width === 0 && canvas.height === 0)).toBe(true);
};
describe("XM-15-04 PDF browser-adapter cleanup and no-file-on-failure (jsdom, mocked rasterizer)", () => {
  it("has one DOM page at a time, releases canvases, reports progress and verifies immediately before one download", async () => {
    const progress: number[] = [], verify = vi.fn(async () => { expect(h.renders).toBeGreaterThan(1); expect(h.downloads).toBe(0); });
    await downloadReportPdf(doc(), "test.pdf", verify, { ...fast, onProgress: value => progress.push(value.completed) });
    expect(h.maxDomPages).toBe(1); expect(progress.at(-1)).toBe(h.renders);
    expect(verify).toHaveBeenCalledTimes(1); expect(h.downloads).toBe(1); clean();
  });
  it("never downloads if a page fails and removes iframe/progress", async () => {
    h.failAt = 2; const verify = vi.fn();
    await expect(downloadReportPdf(doc(), "test.pdf", verify, fast)).rejects.toThrow("synthetic page failure");
    expect(h.downloads).toBe(0); expect(verify).not.toHaveBeenCalled(); clean();
  });
  it("cancels during rasterization and releases its canvas without a file", async () => {
    h.controller = new AbortController(); h.abortAt = 1;
    await expect(downloadReportPdf(doc(), "test.pdf", vi.fn(), { ...fast, signal: h.controller.signal })).rejects.toThrow("CANCELLED");
    expect(h.renders).toBe(1); expect(h.downloads).toBe(0); clean();
  });
  it("handles visible cancel button and late source changes without a file", async () => {
    await expect(downloadReportPdf(doc(), "test.pdf", async () => { throw new Error("SALES_EXPORT_CHANGED"); }, fast)).rejects.toThrow("CHANGED");
    expect(h.downloads).toBe(0); clean();
    await expect(downloadReportPdf(doc(), "test.pdf", vi.fn(), { yieldToUi: async () => {
      document.querySelector<HTMLButtonElement>("[data-report-pdf-progress] button")?.click();
    } })).rejects.toThrow("CANCELLED");
    expect(h.downloads).toBe(0); clean();
  });
  it("cleans full canvas if PDF insertion fails and refuses incomplete or unverified exports", async () => {
    h.imageFailure = true;
    await expect(downloadReportPdf(doc(), "test.pdf", vi.fn(), fast)).rejects.toThrow("add image failure"); clean();
    await expect(downloadReportPdf(doc(), "test.pdf")).rejects.toThrow("VERIFICATION_REQUIRED");
    await expect(downloadReportPdf({ ...doc(), truncated: true }, "test.pdf", vi.fn(), fast)).rejects.toThrow("INCOMPLETE");
    expect(h.downloads).toBe(0); clean();
  });
  it("releases overflow slice canvas even when PDF insertion throws", () => {
    const part = { width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {}, fillStyle: "" }), toDataURL: () => "data" };
    const canvas = { width: 794, height: 3000 } as HTMLCanvasElement;
    const pdf = { addPage: vi.fn(), addImage: () => { throw new Error("PDF failed"); } };
    expect(() => addCanvasAsA4Pages(pdf, canvas, { startOnNewPage: false, createCanvas: () => part as any })).toThrow("PDF failed");
    expect(part.width).toBe(0); expect(part.height).toBe(0);
  });
});
