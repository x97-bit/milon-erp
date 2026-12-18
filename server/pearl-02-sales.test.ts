import { containsCode } from "./fixtures/sourceSyntaxContains";
/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { SalesTable } from "@/components/SalesTable";
import { MobileSaleCard } from "@/components/MobileSaleCard";
import { InvoiceModal } from "@/components/InvoiceModal";
import { SalesSummaryCards } from "@/components/sales/SalesSummaryCards";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import type { SalesEntry } from "@/types/sales";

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
  vi.unstubAllGlobals();
});

const source = (f: string) => readFileSync(resolve(process.cwd(), f), "utf8");
const hashRange = (file: string, start: string, end: string) => {
  const s = source(file);
  return createHash("sha256")
    .update(s.slice(s.indexOf(start), s.indexOf(end, s.indexOf(start))))
    .digest("hex");
};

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
  it("pins reviewed merchant-identity generator/actions and unchanged page calculations and exports", () => {
    expect(
      hashRange(
        "client/src/components/InvoiceModal.tsx",
        "function generatePDFHTML",
        "export function InvoiceModal"
      )
    ).toBe("72ca0d4f1232d0e4645637c442213a574055c5eb58cb0ebcca022b3aa5598e6c");
    expect(
      hashRange(
        "client/src/components/InvoiceModal.tsx",
        "  const handlePrint = async () => {",
        "  return ("
      )
    ).toBe("a6e12a1e5a28a3b40854b865ad0e31d93b8627a2a9e8a4309d4f89a056b82666");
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
