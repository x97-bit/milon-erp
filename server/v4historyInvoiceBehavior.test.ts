/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Invoice } from "@/components/Invoice";
import { InvoiceModal, generatePDFHTML } from "@/components/InvoiceModal";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";

const dependencies = vi.hoisted(() => ({
  qrCanvas: vi.fn(), qrExport: vi.fn(),
  cloudSettings: { storeNameArabic: "متجر التاريخ", storeNameEnglish: "History owner", storePhone: "000000000", storeAddress: "عنوان محفوظ", storeLogoUrl: "", storeNumber: "H-4" },
}));
vi.mock("qrcode", () => ({ default: { toCanvas: dependencies.qrCanvas } }));
vi.mock("@/utils/invoiceQRHelper", () => ({ generateInvoiceQR: dependencies.qrExport }));
vi.mock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "AAAA" }));
vi.mock("@/lib/trpc", () => ({ trpc: { settings: { getAll: { useQuery: () => ({ data: dependencies.cloudSettings }) } } } }));

const identity: BusinessSettings = {
  storeNameArabic: "متجر التاريخ", storeNameEnglish: "History owner", businessName: "History owner",
  tagline: "", address: "عنوان محفوظ", phone: "000000000", email: "", website: "", logoUrl: "", storeNumber: "H-4",
};
const sale: SalesEntry = {
  id: "v4history-sale", invoiceNumber: "SN0401", sellerName: "Historical seller", customerName: "عميل <b>تاريخي</b> & Name",
  customerPhone: "000000001", item: "Current device", imei: "356789012345601", color: "Silver",
  priceDinar: 230000, priceUSD: 31.5, subtotalDinar: 250000, discountAmount: 20000,
  saleType: "partial", paymentMethod: "cash", paidNowDinar: 50000, remainingDinar: 180000,
  profit: 10000, saleDate: "2026-11-21", createdAt: new Date("2026-11-21T00:00:00Z"), status: "posted",
  warrantyPeriod: "custom", warrantyDays: 30, warrantyNotes: "Warranty <script>unsafe()</script> & original",
  items: [
    { inventoryId: "old-device", name: "Old device", imei: "356789012345600", quantity: 1, priceDinar: 100000, priceUSD: 10.5, exchangedOut: true, status: "returned" },
    { inventoryId: "current-device", name: "Current device", imei: "356789012345601", quantity: 1, priceDinar: 150000, priceUSD: 21 },
    { inventoryId: "ordinary-return", name: "Ordinary return", quantity: 1, priceDinar: 100000, priceUSD: 10.5, status: "returned" },
  ],
};
let root: Root, container: HTMLDivElement;
async function render(node: React.ReactNode, locale = "ar") {
  localStorage.setItem("milon-workspace-locale", locale);
  await act(async () => root.render(h(WorkspaceLocaleProvider, null, node)));
}
function pdf(entry: SalesEntry) {
  return new DOMParser().parseFromString(generatePDFHTML(entry, identity, ""), "text/html");
}
function summary(document: Document, label: string) {
  const key = Array.from(document.querySelectorAll("span")).find(node => node.textContent === label)!;
  expect(key, label).toBeTruthy();
  return key.nextElementSibling!.textContent;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No services in historical invoice regression"); }));
  dependencies.qrCanvas.mockReset().mockResolvedValue(undefined);
  dependencies.qrExport.mockReset().mockResolvedValue("data:image/png;base64,AAAA");
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); localStorage.clear();
  expect(fetch).not.toHaveBeenCalled();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("V4 historical invoice data and actual customer copy", () => {
  it("keeps the actual preview, QR source and exported historical invoice intact through exchange and ordinary return rows", async () => {
    const before = JSON.stringify(sale);
    await render(h(Invoice, { entry: sale, businessSettings: identity }));
    const paper = container.firstElementChild!;
    expect(paper.getAttribute("dir")).toBe("rtl");
    for (const value of [sale.invoiceNumber, sale.customerName, sale.sellerName, sale.customerPhone!, identity.storeNameArabic, sale.warrantyNotes!, "356789012345600", "356789012345601"])
      expect(paper.textContent).toContain(value);
    expect(paper.querySelector("script,b")).toBeNull();
    const rows = Array.from(paper.querySelectorAll("table:has(thead) tbody tr"));
    expect(rows).toHaveLength(3);
    const old = rows.find(row => row.textContent!.includes("Old device"))!;
    expect(Array.from(old.querySelectorAll("td")).slice(-2).map(cell => cell.textContent)).toEqual(["—", "—"]);
    expect(old.textContent).toContain("356789012345600"); expect(old.textContent).toContain("مستبدل");
    expect(rows.find(row => row.textContent!.includes("Ordinary return"))!.textContent).toContain("100,000 IQD");
    expect(paper.textContent).toContain("230,000 IQD");
    expect(paper.textContent).toContain("50,000 IQD"); expect(paper.textContent).toContain("180,000 IQD");
    expect(dependencies.qrCanvas).toHaveBeenCalledTimes(1);
    expect(dependencies.qrCanvas.mock.calls[0][1]).toContain("TOTAL: 230,000 IQD");
    expect(dependencies.qrCanvas.mock.calls[0][1]).toContain("ITEMS: 2");
    expect(dependencies.qrCanvas.mock.calls[0][1]).toContain(`CUSTOMER: ${sale.customerName}`);
    const doc = pdf(sale);
    expect(summary(doc, "إجمالي الكمية")).toBe("2");
    expect(summary(doc, "المجموع الفرعي")).toBe("250,000 IQD");
    expect(summary(doc, "الإجمالي النهائي (IQD)")).toBe("230,000 IQD");
    expect(summary(doc, "الإجمالي النهائي (USD)")).toBe("$31.50");
    expect(summary(doc, "الدفعة المقدمة عند البيع")).toBe("50,000 IQD");
    expect(summary(doc, "صافي المسجل على حساب الدين")).toBe("180,000 IQD");
    expect(doc.body.textContent).toContain(sale.warrantyNotes!); expect(doc.querySelector("script,b")).toBeNull();
    expect(JSON.stringify(sale)).toBe(before);
  });
  it("renders the real original customer copy in the modal and prints the same merchant, invoice, warranty and amounts without callbacks", async () => {
    vi.useFakeTimers();
    const before = JSON.stringify(sale), onClose = vi.fn(), onUpdatePhone = vi.fn(), onReturnExchange = vi.fn();
    await render(h(InvoiceModal, { entry: sale, isOpen: true, onClose, onUpdatePhone, onReturnExchange }), "en");
    const paper = document.querySelector(".pearl-sales-document-paper")!;
    expect(paper.querySelector("table:has(thead) tbody")!.children).toHaveLength(3);
    expect(paper.textContent).toContain(sale.customerName); expect(paper.textContent).toContain(identity.storeNameArabic);
    expect(paper.textContent).toContain("230,000 IQD"); expect(paper.textContent).toContain(sale.warrantyNotes!);
    const printButton = Array.from(document.querySelectorAll("button")).find(node => node.textContent === "Print / PDF")!;
    expect(printButton).toBeTruthy();
    await act(async () => { printButton.click(); await vi.advanceTimersByTimeAsync(0); });
    const frame = document.querySelector("iframe")!;
    expect(frame).toBeTruthy();
    for (const value of [sale.invoiceNumber, sale.customerName, identity.storeNameArabic, sale.warrantyNotes!, "230,000 IQD", "$31.50", "50,000 IQD", "180,000 IQD"])
      expect(frame.contentDocument!.body.textContent).toContain(value);
    expect(frame.contentDocument!.querySelector("script")).toBeNull();
    const sandbox = frame.getAttribute("sandbox")!.split(" ");
    expect(sandbox).toContain("allow-same-origin"); expect(sandbox).toContain("allow-modals"); expect(sandbox).not.toContain("allow-scripts");
    const print = vi.spyOn(frame.contentWindow!, "print").mockImplementation(() => undefined);
    await act(async () => { frame.onload!(new Event("load")); await vi.advanceTimersByTimeAsync(1500); });
    expect(print).toHaveBeenCalledTimes(1); expect(document.querySelector("iframe")).toBeNull();
    expect(dependencies.qrExport).toHaveBeenCalledWith(sale, identity.storeNameArabic);
    expect(onClose).not.toHaveBeenCalled(); expect(onUpdatePhone).not.toHaveBeenCalled(); expect(onReturnExchange).not.toHaveBeenCalled();
    expect(JSON.stringify(sale)).toBe(before);
  });
  it("retains a voided invoice as historical documentation, never an active receipt or current debt", async () => {
    const voided: SalesEntry = { ...sale, status: "voided" }, before = JSON.stringify(voided);
    await render(h(Invoice, { entry: voided, businessSettings: identity }));
    const payment = container.querySelector("[data-sale-payment-summary]")!;
    expect(payment.textContent).toContain("فاتورة ملغاة — ليس قبضاً قائماً");
    expect(payment.textContent).not.toContain("50,000 IQD"); expect(payment.textContent).not.toContain("180,000 IQD");
    expect(container.textContent).toContain("230,000 IQD");
    expect(Array.from(payment.querySelectorAll("bdi")).map(node => node.textContent)).toEqual(["—", "—"]);
    const doc = pdf(voided);
    expect(doc.querySelector("[data-sale-payment-summary]")!.textContent).toContain("فاتورة ملغاة");
    expect(summary(doc, "الدفعة المقدمة عند البيع")).toBe("—");
    expect(summary(doc, "صافي المسجل على حساب الدين")).toBe("—");
    expect(summary(doc, "الإجمالي النهائي (IQD)")).toBe("230,000 IQD");
    expect(JSON.stringify(voided)).toBe(before);
  });
});
