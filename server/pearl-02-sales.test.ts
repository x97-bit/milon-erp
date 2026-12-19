/* @vitest-environment jsdom */
import { containsCode } from "./fixtures/sourceSyntaxContains";
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { SalesTable } from "@/components/SalesTable";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import { generatePDFHTML, InvoiceModal } from "@/components/InvoiceModal";
import { SalesSummaryCards } from "@/components/sales/SalesSummaryCards";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";
import { BRAND_ASSET_URLS } from "@shared/brand";

const exportMocks = vi.hoisted(() => ({ canvas: vi.fn(), qr: vi.fn(), capturedBody: "", capturedSandbox: "" }));
vi.mock("html2canvas", () => ({ default: exportMocks.canvas }));
vi.mock("@/utils/invoiceQRHelper", () => ({ generateInvoiceQR: exportMocks.qr }));
vi.mock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "AAAA" }));

vi.mock("@/lib/trpc", () => ({
  trpc: { settings: { getAll: { useQuery: () => ({ data: undefined }) } } },
}));
vi.mock("@/components/Invoice", () => ({
  Invoice: React.forwardRef(
    (props: { entry: SalesEntry }, ref: React.ForwardedRef<HTMLDivElement>) =>
      React.createElement(
        "div",
        { ref, "data-original-invoice": props.entry.id },
        "original document"
      )
  ),
}));
const entry: SalesEntry = Object.freeze({
  id: "test-sale-a",
  invoiceNumber: "SN0104",
  sellerName: "Test seller",
  customerName: "Test customer",
  customerPhone: "+9647700000000",
  item: "Test phone",
  color: "Silver",
  imei: "356789012345678",
  priceDinar: 1_234_567_890.25,
  priceUSD: 0,
  discountAmount: 20_000,
  profit: 100_000,
  saleDate: "2026-11-21",
  createdAt: new Date("2026-11-21T00:00:00Z"),
  status: "posted",
  items: [
    {
      inventoryId: "test-inventory-1",
      name: "Test phone",
      imei: "356789012345678",
      color: "Silver",
      quantity: 1,
      priceDinar: 650_000,
      priceUSD: 0,
    },
    {
      inventoryId: "test-inventory-2",
      name: "Test accessory",
      quantity: 2,
      priceDinar: 20_000,
      priceUSD: 0,
      status: "returned",
    },
  ],
});
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render(node: React.ReactNode, english = false) {
  window.localStorage.setItem("milon-workspace-locale", english ? "en" : "ar");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement(WorkspaceLocaleProvider, null, node))
  );
}
function button(label: string, within: ParentNode = container!) {
  return Array.from(within.querySelectorAll("button")).find(
    e => e.textContent === label || e.getAttribute("aria-label") === label
  );
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in financial fixtures"); }));
  exportMocks.qr.mockReset().mockResolvedValue("data:image/png;base64,AAAA");
  exportMocks.capturedBody = "";
  exportMocks.capturedSandbox = "";
  exportMocks.canvas.mockReset().mockImplementation(async (body: HTMLElement) => {
    exportMocks.capturedBody = body.textContent ?? "";
    exportMocks.capturedSandbox = document.querySelector("iframe")?.getAttribute("sandbox") ?? "";
    return { toBlob: (callback: BlobCallback) => callback(new Blob(["synthetic invoice"], { type: "image/png" })) };
  });
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  window.localStorage.clear();
  vi.useRealTimers();
  delete (navigator as any).share;
  delete (navigator as any).canShare;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const source = (f: string) => readFileSync(resolve(process.cwd(), f), "utf8");
const hashRange = (file: string, start: string, end: string) => {
  const s = source(file);
  const from = s.indexOf(start);
  const to = s.indexOf(end, from);
  expect(from, `${file}: start of protected range`).toBeGreaterThanOrEqual(0);
  expect(to, `${file}: end of protected range`).toBeGreaterThan(from);
  return createHash("sha256")
    .update(s.slice(from, to))
    .digest("hex");
};
const settings: BusinessSettings = {
  storeNameArabic: "متجر تجريبي", storeNameEnglish: "Synthetic owner", businessName: "Synthetic owner",
  tagline: "", address: "", phone: "", email: "", website: "", logoUrl: "", storeNumber: "",
};
const invoiceDocument = (sale: SalesEntry, identity = settings) =>
  new DOMParser().parseFromString(generatePDFHTML(sale, identity, ""), "text/html");
function summaryValue(document: Document, label: string) {
  const node = Array.from(document.querySelectorAll("span")).find(span => span.textContent === label);
  expect(node, `invoice summary ${label}`).toBeDefined();
  return node!.nextElementSibling!.textContent;
}

describe("Pearl sales presentation and protected contracts", () => {
  // Phase E Batch 4 (UIX-06): generatePDFHTML hash re-pinned after the approved currency-aware
  // price columns/totals (IQD and USD shown separately, never converted). Handlers are unchanged.
  // Partial-sale update (2026-11-25): the only approved deltas are generatePDFHTML partial rows,
  // Home sale-type filter/review option and invoice snapshot fields; print/share handlers are unchanged.
  // Phase E Batch 8 (UIX-01): both hashes re-pinned after the approved escaping change. The generator
  // now escapes every dynamic value, validates logo/QR/font inputs and adds a script-free CSP; the three
  // export frames are created through hardenExportFrame (sandbox without scripts). No layout, money
  // figure or handler flow changed; invoiceHtmlSafetyBatch8.test.ts asserts the safe invariant.
  // X-Milon 3.2: only merchant identity defaults/resolution and platform-default preparation
  // were changed; amount calculations, native print/share flows and owner-image conversion remain.
  // merchantIdentityBoundary + invoiceHtmlSafetyBatch8 provide executable identity/safety coverage.
  // Financial contract refresh: the generator now marks exchanged originals as history and
  // excludes them from positive row amounts and fallback totals/quantity. The behavior tests
  // below passed BEFORE repinning: mixed currencies, stored totals/discount/partial balances,
  // ordinary returns, chained exchanges, identity escaping and isolated print/share flows.
  // Action delta is exclusively useDisplayCopy wrappers: reversing those wrappers reproduces
  // the previous action hash byte-for-byte (asserted below), not merely a similar implementation.
  it("pins reviewed merchant-identity generator/actions and unchanged page calculations and exports", () => {
    expect(
      hashRange(
        "client/src/components/InvoiceModal.tsx",
        "function generatePDFHTML",
        "export function InvoiceModal"
      )
    ).toBe("94ddf51dc7ba7b8bb9f02e7977aeaa6ad02a39d559e8a81415eab8e02a7ecc87");
    expect(
      hashRange(
        "client/src/components/InvoiceModal.tsx",
        "  const handlePrint = async () => {",
        "  return ("
      )
    ).toBe("63a3863cacc4d799bdc9e62955a4b857b34ae97445fa0ebbd85bd369e65809f0");
    const modal = source("client/src/components/InvoiceModal.tsx");
    const actionStart = modal.indexOf("  const handlePrint = async () => {");
    const actionEnd = modal.indexOf("  return (", actionStart);
    const untranslatedActions = modal.slice(actionStart, actionEnd)
      .replace(/uiCopy\(("(?:[^"\\]|\\.)*")\)/g, "$1")
      .replace(/uiCopy`/g, "`");
    expect(createHash("sha256").update(untranslatedActions).digest("hex"))
      .toBe("a6e12a1e5a28a3b40854b865ad0e31d93b8627a2a9e8a4309d4f89a056b82666");
    // Register search/order moved before server pagination (1218). Guard against
    // restoring page-local filtering/sorting or page sums under global labels.
    const registerHome = source("client/src/pages/Home.tsx");
    expect(registerHome).toContain("includeSummary: true");
    expect(registerHome).toContain("search: searchQuery.trim(), saleType: saleTypeFilter");
    expect(registerHome).toContain("sortBy, sortDirection");
    expect(registerHome).not.toContain("entries.filter(");
    expect(registerHome).not.toContain("filteredEntries.reduce(");
    expect(registerHome).not.toContain(".sort((a, b) => new Date(a.saleDate)");
    // The sales-page CSV/PDF export moved to the reports app (/reports?tab=sales);
    // the sales page now only links to it, gated by reportsView + salesView.
    const home = source("client/src/pages/Home.tsx");
    expect(home).not.toMatch(/exportToCSV|exportToPDF|jspdf/);
    expect(home).toContain('href="/reports?tab=sales"');
    expect(home).toContain("permissions.reportsView === true && permissions.salesView === true");
  });
  it("keeps exchanged identity as history without positive money, preserves ordinary returns and stored mixed-currency totals", () => {
    const sale: SalesEntry = {
      ...entry, priceDinar: 230_000, priceUSD: 31.5, subtotalDinar: 250_000, discountAmount: 20_000,
      saleType: "partial", paidNowDinar: 50_000, remainingDinar: 180_000,
      items: [
        { ...entry.items![0], name: "Old <unsafe>", quantity: 1, priceDinar: 100_000, priceUSD: 10.5, status: "returned", exchangedOut: true },
        { ...entry.items![0], name: "Replacement", quantity: 1, priceDinar: 150_000, priceUSD: 21 },
        { ...entry.items![0], name: "Ordinary return", quantity: 1, priceDinar: 100_000, priceUSD: 10.5, status: "returned" },
      ],
    };
    const before = JSON.stringify(sale);
    const document = invoiceDocument(sale);
    const rows = Array.from(document.querySelectorAll("table:has(thead) tbody tr"));
    expect(rows).toHaveLength(3);
    const old = rows.find(row => row.textContent?.includes("Old <unsafe>"))!;
    expect(old.getAttribute("data-exchanged-out")).toBe("true");
    expect(old.textContent).toContain("مستبدل — للتوثيق فقط (ليس بيعاً جديداً)");
    expect(old.textContent).toContain(entry.items![0].imei);
    expect(old.textContent).not.toContain("100,000 IQD");
    expect(old.textContent).not.toContain("$10.50");
    expect(old.querySelectorAll("td")).toHaveLength(8);
    expect(Array.from(old.querySelectorAll("td")).slice(-4).map(cell => cell.textContent)).toEqual(["—", "—", "—", "—"]);
    const replacement = rows.find(row => row.textContent?.includes("Replacement"))!;
    expect(replacement.textContent).toContain("150,000 IQD");
    expect(replacement.textContent).toContain("$21.00");
    const ordinary = rows.find(row => row.textContent?.includes("Ordinary return"))!;
    expect(ordinary.hasAttribute("data-exchanged-out")).toBe(false);
    expect(ordinary.textContent).toContain("100,000 IQD");
    expect(ordinary.textContent).toContain("$10.50");
    expect(summaryValue(document, "المجموع الفرعي")).toBe("250,000 IQD");
    expect(summaryValue(document, "الإجمالي النهائي (IQD)")).toBe("230,000 IQD");
    expect(summaryValue(document, "الإجمالي النهائي (USD)")).toBe("$31.50");
    expect(summaryValue(document, "الدفعة المقدمة عند البيع")).toBe("50,000 IQD");
    expect(summaryValue(document, "صافي المسجل على حساب الدين")).toBe("180,000 IQD");
    expect(summaryValue(document, "إجمالي الكمية")).toBe("2");
    expect(document.body.textContent).toContain("- 20,000 IQD");
    expect(document.querySelector("unsafe")).toBeNull();
    expect(JSON.stringify(sale)).toBe(before);
  });
  it("excludes chained exchanged originals from fallback subtotal, USD and quantity without inventing a discount", () => {
    const sale: SalesEntry = {
      ...entry, priceDinar: 80_000, priceUSD: 0, subtotalDinar: undefined, discountAmount: undefined,
      items: [
        { ...entry.items![0], name: "First old", quantity: 1, priceDinar: 100_000, priceUSD: 8, exchangedOut: true },
        { ...entry.items![0], name: "Second old", quantity: 1, priceDinar: 100_000, priceUSD: 9, exchangedOut: true },
        { ...entry.items![0], name: "Current", quantity: 2, priceDinar: 40_000, priceUSD: 6.25 },
      ],
    };
    const document = invoiceDocument(sale);
    expect(document.querySelectorAll('tr[data-exchanged-out="true"]')).toHaveLength(2);
    expect(document.querySelectorAll("table:has(thead) tbody tr")).toHaveLength(3);
    expect(summaryValue(document, "المجموع الفرعي")).toBe("80,000 IQD");
    expect(summaryValue(document, "الإجمالي النهائي (USD)")).toBe("$12.50");
    expect(summaryValue(document, "إجمالي الكمية")).toBe("2");
    expect(document.body.textContent).not.toContain("الخصم");
    expect(document.body.textContent).not.toContain("$29.50");
  });
  it("preserves merchant-only escaped identity and a script-free export document", () => {
    const sale = { ...entry, customerName: '<script>unsafe()</script>', sellerName: 'Seller & owner' };
    const html = generatePDFHTML(sale, { ...settings, storeNameArabic: '<b>Owner</b>', logoUrl: BRAND_ASSET_URLS[0] }, 'AAAA);}</style><script>bad()</script>', 'javascript:bad()');
    const document = new DOMParser().parseFromString(html, "text/html");
    expect(document.body.textContent).toContain('<script>unsafe()</script>');
    expect(document.body.textContent).toContain('<b>Owner</b>');
    expect(document.body.textContent).toContain('Seller & owner');
    expect(document.querySelectorAll("script,img,b")).toHaveLength(0);
    expect(document.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute("content")).toContain("default-src 'none'");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("bad()");
    const custom = invoiceDocument(sale, { ...settings, logoUrl: "/uploads/synthetic-owner.png" });
    expect(custom.querySelector("img")!.getAttribute("src")).toBe("/uploads/synthetic-owner.png");
    expect(custom.body.textContent).toContain("SYNTHETIC OWNER");
  });
  it("prints through a scriptless isolated frame, preserves stored net and does not mutate or collect funds", async () => {
    vi.useFakeTimers();
    const updatePhone = vi.fn();
    const before = JSON.stringify(entry);
    await render(createElement(InvoiceModal, { entry, isOpen: true, onClose: vi.fn(), onUpdatePhone: updatePhone }), true);
    await act(async () => {
      button("Print / PDF", document)!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    const frame = document.querySelector("iframe")!;
    expect(frame).not.toBeNull();
    const sandbox = frame.getAttribute("sandbox")!.split(" ");
    expect(sandbox).toContain("allow-same-origin");
    expect(sandbox).toContain("allow-modals");
    expect(sandbox).not.toContain("allow-scripts");
    expect(frame.contentDocument!.body.textContent).toContain("1,234,567,890.25 IQD");
    const print = vi.spyOn(frame.contentWindow!, "print").mockImplementation(() => undefined);
    await act(async () => {
      frame.onload!(new Event("load"));
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(print).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(document.querySelector("iframe")).toBeNull();
    expect(exportMocks.qr).toHaveBeenCalledWith(entry, "");
    expect(updatePhone).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(entry)).toBe(before);
  });
  it("shares the isolated invoice image through the native file API without modifying the sale", async () => {
    vi.useFakeTimers();
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: canShare });
    const before = JSON.stringify(entry);
    await render(createElement(InvoiceModal, { entry, isOpen: true, onClose: vi.fn() }), true);
    await act(async () => {
      button("Share", document)!.click();
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(exportMocks.canvas).toHaveBeenCalledTimes(1);
    expect(exportMocks.capturedBody).toContain("1,234,567,890.25 IQD");
    expect(exportMocks.capturedSandbox.split(" ")).toContain("allow-same-origin");
    expect(exportMocks.capturedSandbox.split(" ")).not.toContain("allow-scripts");
    expect(exportMocks.canvas.mock.calls[0][1]).toMatchObject({ scale: 2, useCORS: true, allowTaint: false, backgroundColor: "#ffffff" });
    expect(share).toHaveBeenCalledTimes(1);
    const shared = share.mock.calls[0][0];
    expect(shared.files).toHaveLength(1);
    expect(shared.files[0].name).toBe("invoice-SN0104.png");
    expect(shared.files[0].type).toBe("image/png");
    expect(canShare).toHaveBeenCalledWith({ files: shared.files });
    expect(document.querySelector("iframe")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(entry)).toBe(before);
    delete (navigator as any).share;
    delete (navigator as any).canShare;
  });
  it("blocks exhausted, returned, exchanged and voided returns while preserving the partial item's original callback index", async () => {
    const items = [
      { ...entry.items![0], name: "Exhausted", quantity: 3, returnedQuantity: 3 },
      { ...entry.items![0], name: "Partial", quantity: 3, returnedQuantity: 2 },
      { ...entry.items![0], name: "Exchanged", exchangedOut: true },
      { ...entry.items![0], name: "Returned", status: "returned" as const },
    ];
    const sale = { ...entry, items };
    const callback = vi.fn();
    await render(createElement(InvoiceModal, { entry: sale, isOpen: true, onClose: vi.fn(), showReturnExchange: true, onReturnExchange: callback }), true);
    const controls = Array.from(document.querySelectorAll<HTMLButtonElement>(".pearl-sales-return-options button"));
    expect(controls).toHaveLength(4);
    expect(controls.map(control => control.disabled)).toEqual([true, false, true, true]);
    await act(async () => { controls.forEach(control => control.click()); });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(sale, 1, items[1]);
    await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null,
      createElement(InvoiceModal, { entry: { ...sale, status: "voided" }, isOpen: true, onClose: vi.fn(), showReturnExchange: true, onReturnExchange: callback }))));
    const voidedControls = Array.from(document.querySelectorAll<HTMLButtonElement>(".pearl-sales-return-options button"));
    expect(voidedControls.map(control => control.disabled)).toEqual([true, true, true, true]);
    await act(async () => { voidedControls.forEach(control => control.click()); });
    expect(callback).toHaveBeenCalledTimes(1);
  });
  it("keeps context limited to a visible filtered row and existing grants", () => {
    const home = source("client/src/pages/Home.tsx");
    expect(containsCode(home, "filteredEntries.find((entry) => entry.id === reviewedId) || filteredEntries[0] || null"), "filteredEntries.find((entry) => entry.id === reviewedId) || filteredEntries[0] || null").toBe(true);
    expect(containsCode(home, "onSelectionChange={canDeleteSale ? setSelectedIds : undefined}"), "onSelectionChange={canDeleteSale ? setSelectedIds : undefined}").toBe(true);
    expect(containsCode(home, "permissions.returnsManage && permissions.salesEdit"), "permissions.returnsManage && permissions.salesEdit").toBe(true);
    expect(containsCode(home, 'enabled: registerView === "voided" && !archiveDateInvalid'), 'enabled: registerView === "voided" && !archiveDateInvalid').toBe(true);
    expect(containsCode(home, "useWorkspaceLanguage"), "useWorkspaceLanguage").toBe(true);
    expect(home).not.toMatch(
      /DEMO-|mockEntries|receivedAmount|remainingAmount/
    );
  });
  it("shows invoice review and printing to a viewer without mutation controls on desktop or mobile", async () => {
    const review = vi.fn();
    const print = vi.fn();
    const edit = vi.fn();
    await render(
      createElement(SalesTable, {
        entries: [entry],
        onDelete: vi.fn(async () => undefined),
        onEdit: edit,
        onPrintInvoice: print,
        onReturnExchange: vi.fn(),
        onEditItem: vi.fn(),
        onDeleteItem: vi.fn(),
        isLoading: false,
        canEditSale: false,
        canDeleteSale: false,
        canReturnOrExchange: false,
        onReview: review,
        reviewedId: entry.id,
      }),
      true
    );
    expect(container!.textContent).toContain("1,234,567,890.25 IQD");
    expect(
      container!.querySelectorAll(
        'button[aria-label^="Edit"],button[aria-label^="Void"],button[aria-label^="Return"]'
      )
    ).toHaveLength(0);
    const desktop = container!.querySelector(".pearl-sales-desktop-table")!;
    await act(async () => button("Review", desktop)?.click());
    expect(review).toHaveBeenCalledWith(entry);
    expect(print).not.toHaveBeenCalled();
    await act(async () =>
      button("View and print invoice SN0104", desktop)?.click()
    );
    expect(print).toHaveBeenCalledWith(entry);
    expect(edit).not.toHaveBeenCalled();
    await act(async () =>
      button(
        "Review",
        container!.querySelector(".pearl-sales-mobile-list")!
      )?.click()
    );
    expect(review).toHaveBeenCalledTimes(2);
    expect(print).toHaveBeenCalledTimes(1);
    await act(async () =>
      button(
        "View and print invoice SN0104",
        container!.querySelector(".pearl-sales-mobile-list")!
      )?.click()
    );
    expect(print).toHaveBeenCalledTimes(2);
  });
  it("supports keyboard-addressable item expansion and keeps per-item callback arguments", async () => {
    const itemEdit = vi.fn();
    const itemReturn = vi.fn();
    const select = vi.fn();
    await render(
      createElement(SalesTable, {
        entries: [entry],
        onDelete: vi.fn(async () => undefined),
        onEdit: vi.fn(),
        onEditItem: itemEdit,
        onReturnExchange: itemReturn,
        isLoading: false,
        onSelectionChange: select,
      }),
      true
    );
    const desktop = container!.querySelector(".pearl-sales-desktop-table")!;
    const expand = desktop.querySelector<HTMLButtonElement>(
      "button[aria-expanded]"
    )!;
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    await act(async () => expand.click());
    expect(expand.getAttribute("aria-expanded")).toBe("true");
    expect(
      desktop.querySelector(".pearl-sales-items-table")?.textContent
    ).toContain("Returned");
    await act(async () => button("Edit Test phone", desktop)?.click());
    expect(itemEdit).toHaveBeenCalledWith(entry.id, 0, entry.items![0]);
    await act(async () =>
      button("Return or exchange Test phone", desktop)?.click()
    );
    expect(itemReturn).toHaveBeenCalledWith(entry, 0, entry.items![0]);
    await act(async () =>
      desktop
        .querySelector<HTMLButtonElement>(
          '[aria-label="Select visible page invoices"]'
        )
        ?.click()
    );
    expect(select).toHaveBeenCalledWith([entry.id]);
  });
  it("supports partial grants on phone and keeps complete IMEI, amount and unit quantity", async () => {
    const itemEdit = vi.fn();
    const review = vi.fn();
    await render(
      createElement(MobileSaleCard, {
        entry,
        onDelete: vi.fn(async () => undefined),
        onEdit: vi.fn(),
        onEditItem: itemEdit,
        onDeleteItem: vi.fn(),
        onReturnExchange: vi.fn(),
        isSelected: false,
        canEditSale: true,
        canDeleteSale: false,
        canReturnOrExchange: false,
        onReview: review,
      }),
      true
    );
    await act(async () =>
      container!
        .querySelector<HTMLButtonElement>("button[aria-expanded]")
        ?.click()
    );
    expect(container!.textContent).toContain("356789012345678");
    expect(container!.textContent).toContain("Quantity: 2");
    expect(container!.textContent).toContain("1,234,567,890.25");
    expect(
      container!.querySelectorAll(
        'button[aria-label^="Delete"],button[aria-label^="Void"],button[aria-label^="Return"]'
      )
    ).toHaveLength(0);
    await act(async () => button("Edit Test phone")?.click());
    expect(itemEdit).toHaveBeenCalledWith(entry.id, 0, entry.items![0]);
    await act(async () => button("Review")?.click());
    expect(review).toHaveBeenCalledWith(entry);
  });
  it("retains original invoice component and phone-save callback in a translated context shell", async () => {
    const updatePhone = vi.fn();
    await render(
      createElement(InvoiceModal, {
        entry,
        isOpen: true,
        onClose: vi.fn(),
        onUpdatePhone: updatePhone,
      }),
      true
    );
    const dialog = document.querySelector(".pearl-sales-invoice-dialog")!;
    expect(dialog.getAttribute("dir")).toBe("ltr");
    expect(dialog.textContent).toContain("Stored invoice net");
    expect(dialog.textContent).toContain("1,234,567,890.25 IQD");
    expect(
      dialog
        .querySelector("[data-original-invoice]")
        ?.getAttribute("data-original-invoice")
    ).toBe(entry.id);
    expect(
      dialog.querySelector(".pearl-sales-document-paper")?.getAttribute("dir")
    ).toBe("rtl");
    await act(async () =>
      Array.from(dialog.querySelectorAll("button"))
        .find(e => e.textContent === entry.customerPhone)
        ?.click()
    );
    expect(
      dialog.querySelector('input[aria-label="Customer phone number"]')
    ).not.toBeNull();
    await act(async () => button("Save", dialog)?.click());
    expect(updatePhone).toHaveBeenCalledWith(entry.id, entry.customerPhone);
  });
  it("labels metric scope explicitly and preserves zero and full IQD values", async () => {
    const stats = Object.freeze({
      totalSales: 0,
      totalDinar: entry.priceDinar,
      uniqueCustomers: 0,
      totalDevicesSold: 0,
    });
    await render(
      createElement(SalesSummaryCards, { stats, language: "en" }),
      true
    );
    expect(container!.textContent).toContain("Current page summary only");
    expect(
      Array.from(container!.querySelectorAll(".sales-summary-number")).map(
        e => e.textContent
      )
    ).toEqual(["0", "1,234,567,890.25", "0", "0"]);
    expect(container!.querySelectorAll("button,a")).toHaveLength(0);
  });
  it("provides scoped responsive, logical, focus and safe-area styling without styling the original paper descendants", () => {
    const css = source("client/src/styles/pearl-02-sales.css");
    expect(containsCode(css, "@media screen"), "@media screen").toBe(true);
    expect(containsCode(css, "inset-inline-start"), "inset-inline-start").toBe(true);
    expect(containsCode(css, "padding-inline"), "padding-inline").toBe(true);
    expect(containsCode(css, "safe-area-inset-bottom"), "safe-area-inset-bottom").toBe(true);
    expect(containsCode(css, "prefers-reduced-motion"), "prefers-reduced-motion").toBe(true);
    expect(containsCode(css, ":focus-visible"), ":focus-visible").toBe(true);
    expect(css).not.toMatch(
      /\.pearl-sales-document-paper\s+(?:\*|table|td|th)/
    );
    const table = source("client/src/components/SalesTable.tsx");
    expect(table).not.toContain("truncate");
    expect(source("client/src/components/MobileSaleCard.tsx")).not.toContain(
      "truncate"
    );
  });
});
