import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { SalesEntry } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";

// Isolate the cloud query and dialog portal; render the real invoice and modal.
vi.mock("@/lib/trpc", () => ({
  trpc: { settings: { getAll: { useQuery: () => ({ data: undefined }) } } },
}));
vi.mock("@/components/ui/dialog", () => {
  const wrap = (tag: string) => ({ children }: { children: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    Dialog: wrap("div"), DialogContent: wrap("section"), DialogHeader: wrap("header"),
    DialogTitle: wrap("h2"), DialogDescription: wrap("p"),
  };
});
vi.mock("@/components/InvoiceQRCode", () => ({
  InvoiceQRCode: ({ data }: { data: { invoiceNumber: string } }) =>
    React.createElement("span", { "data-invoice-qr-number": data.invoiceNumber }),
  generateQRDataURL: vi.fn(async () => ""),
}));

import { generateInvoiceQR } from "@/utils/invoiceQRHelper";
import { generateQRDataURL } from "@/components/InvoiceQRCode";
import { Invoice } from "@/components/Invoice";
import { InvoiceModal, generatePDFHTML } from "@/components/InvoiceModal";
import { formatInvoiceNumber } from "@/lib/invoiceNumber";
import { escapeHtml, EXPORT_DOCUMENT_CSP } from "@/utils/htmlSafety";

// The test runner transpiles this repository's TSX with the classic JSX runtime.
vi.stubGlobal("React", React);
afterAll(() => vi.unstubAllGlobals());

const settings: BusinessSettings = {
  storeNameArabic: "متجر الاختبار", storeNameEnglish: "Test store", businessName: "",
  tagline: "", address: "", phone: "", email: "", website: "", logoUrl: "", storeNumber: "",
};
function sale(invoiceNumber: string | number | null | undefined): SalesEntry {
  return {
    id: "synthetic-invoice", invoiceNumber, sellerName: "بائع", customerName: "عميل",
    item: "منتج", color: "", imei: "", priceDinar: 125000, priceUSD: 25,
    items: [{ inventoryId: "synthetic-item", name: "منتج", priceDinar: 125000, priceUSD: 25, quantity: 1 }],
    saleDate: "2026-12-18", createdAt: new Date("2026-12-18T00:00:00Z"),
  } as SalesEntry;
}
const cases: [string | number | null | undefined, string][] = [
  [7, "SN0007"], ["7", "SN0007"], ["0012", "SN0012"], ["123456", "SN123456"],
  [0, "SN0000"], ["0", "SN0000"], [undefined, "SN0001"], [null, "SN0001"], ["", "SN0001"],
  ["SN0007", "SN0007"], ["SN2026-000007", "SN2026-000007"],
  ["SE0007", "SE0007"], ["SE-2026-000007", "SE-2026-000007"],
  ["550e8400-e29b-41d4-a716-446655440000", "550e8400-e29b-41d4-a716-446655440000"],
  ["custom-42", "custom-42"], ["A1", "A1"],
];

describe("review18 #9 — stored invoice identity", () => {
  it.each(cases)("formats %s once, consistently across preview and print", (input, expected) => {
    expect(formatInvoiceNumber(input)).toBe(expected);
    expect(formatInvoiceNumber(formatInvoiceNumber(input))).toBe(expected);
    const entry = sale(input);
    const before = JSON.stringify(entry);
    const preview = renderToStaticMarkup(React.createElement(Invoice, { entry, businessSettings: settings }));
    const modal = renderToStaticMarkup(React.createElement(InvoiceModal, { entry, isOpen: true, onClose: () => {} }));
    const printed = generatePDFHTML(entry, settings, "");
    expect(preview).toContain(`>${expected}</td>`);
    expect(preview).toContain(`data-invoice-qr-number="${expected}"`);
    expect(modal).toContain(`<bdi dir="ltr">${expected}</bdi>`);
    expect(modal).toContain(`>${expected}</td>`);
    expect(printed).toContain(`>${expected}</td>`);
    expect(JSON.stringify(entry)).toBe(before);
  });

  it("preserves arbitrary identifiers while keeping React and print escaping and CSP", () => {
    const input = 'ID<script>alert(1)</script>&"';
    const entry = sale(input);
    const printed = generatePDFHTML(entry, settings, "");
    const preview = renderToStaticMarkup(React.createElement(Invoice, { entry, businessSettings: settings }));
    expect(formatInvoiceNumber(input)).toBe(input);
    expect(printed).toContain(`>${escapeHtml(input)}</td>`);
    expect(preview).toContain("ID&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;");
    expect(printed).not.toContain("<script>");
    expect(preview).not.toContain("<script>");
    expect(printed).toContain(EXPORT_DOCUMENT_CSP);
    expect(printed).toContain("125,000 IQD");
    expect(printed).toContain("$25.00");
  });
});

it.each(["SN10001", "SE10002"])("exports the same QR number %s and counts only active items", async invoiceNumber => {
  const entry = sale(invoiceNumber);
  entry.items = [{ quantity: 1, exchangedOut: true }, { quantity: 2, exchangedOut: false }] as SalesEntry["items"];
  await generateInvoiceQR(entry, "Test store");
  expect(generateQRDataURL).toHaveBeenLastCalledWith(expect.objectContaining({
    invoiceNumber, itemsCount: 2, totalAmount: entry.priceDinar,
  }));
});
