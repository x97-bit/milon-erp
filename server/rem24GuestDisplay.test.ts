/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SalesTable } from "@/components/SalesTable";
import { InvoiceModal, generatePDFHTML } from "@/components/InvoiceModal";
import { saleCustomerDisplayName } from "@/hooks/useSalesStore";
import { WorkspaceLocaleProvider, useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { escapeHtml } from "@/utils/htmlSafety";
import type { SalesEntry } from "@/types/sales";
import type { BusinessSettings } from "@/hooks/useBusinessSettings";

vi.mock("@/lib/trpc", () => ({ trpc: { settings: { getAll: { useQuery: () => ({ data: undefined }) } } } }));
vi.mock("@/components/InvoiceQRCode", () => ({ InvoiceQRCode: ({ data }: any) => createElement("output", { "data-qr-customer": true }, JSON.stringify(data)) }));
vi.mock("@/utils/invoiceQRHelper", () => ({ generateInvoiceQR: vi.fn(async () => undefined) }));
vi.mock("@/utils/cairoFont", () => ({ CAIRO_FONT_BASE64: "" }));

const labels = [
  ["ar", "زبون نقدي بدون اسم"],
  ["en", "Walk-in guest"],
  ["ckb", "کڕیاری میوان"],
] as const;
type Locale = typeof labels[number][0];
const settings = {} as BusinessSettings;
function sale(fields: Partial<SalesEntry> = {}): SalesEntry {
  return {
    id: "synthetic-guest-sale", invoiceNumber: "SN24", sellerName: "Synthetic seller",
    customerName: "", guest: true, saleDate: "2026-12-24", createdAt: new Date("2026-12-24T08:00:00Z"),
    item: "Synthetic charger", color: "", imei: "", priceDinar: 25000, priceUSD: 0,
    status: "posted", saleType: "cash", paymentMethod: "cash", profit: 0,
    items: [{ id: "line-1", inventoryId: "stock-1", name: "Synthetic charger", priceDinar: 25000, priceUSD: 0, quantity: 1 }],
    ...fields,
  };
}
let root: Root;
let host: HTMLDivElement;
let setLocale: (locale: Locale) => Promise<void>;
function LanguageControl() {
  setLocale = useWorkspaceLanguage().setLocale;
  return null;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { localStorage.clear(); window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null })); });
  await act(async () => root.unmount());
  host.remove(); document.querySelectorAll("iframe").forEach(frame => frame.remove());
  vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear();
});
async function render(entry: SalesEntry, locale: Locale = "ar", callbacks: Record<string, any> = {}) {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null,
    createElement(LanguageControl),
    createElement(SalesTable, { entries: [entry], isLoading: false, onDelete: vi.fn(async () => undefined), onEdit: vi.fn(),
      canEditSale: false, canDeleteSale: false, canReturnOrExchange: false, ...callbacks }),
    createElement(InvoiceModal, { entry, isOpen: true, onClose: vi.fn() }),
  )));
  await act(async () => { await setLocale(locale); });
}
function expectNames(expected: string) {
  expect(host.querySelector(".pearl-sales-desktop-table tbody tr td:nth-child(3)")?.textContent).toBe(expected);
  expect(host.querySelector(".pearl-sales-mobile-parties dd")?.textContent).toBe(expected);
  expect(document.querySelector(".pearl-sales-invoice-context h3")?.textContent).toBe(expected);
  const preview = document.querySelector(".pearl-sales-document-paper");
  const customerCell = Array.from(preview?.querySelectorAll("td") ?? []).find(cell => cell.textContent === expected);
  expect(customerCell, "customer copy preview").toBeDefined();
}

describe("XM-11-06 explicit unnamed guest presentation only", () => {
  it.each(labels)("uses the same %s label in desktop/mobile/detail/preview/export and leaves the snapshot intact", async (locale, label) => {
    const entry = Object.freeze(sale()); const before = JSON.stringify(entry);
    await render(entry, locale);
    expectNames(label);
    expect(generatePDFHTML(entry, settings, "", undefined, false, locale)).toContain(escapeHtml(label));
    expect(JSON.stringify(entry)).toBe(before);
    expect(document.querySelector("[data-qr-customer]")?.textContent).toContain('"customerName":""');
    expect(document.querySelector(".pearl-sales-invoice-context")?.textContent).toContain("25,000 IQD");
    expect(document.documentElement.dir).toBe(locale === "en" ? "ltr" : "rtl");
  });

  it("updates the same live list and open detail after language switches without relabeling business data", async () => {
    const entry = sale(); await render(entry);
    for (const [locale, label] of [...labels, labels[0]]) {
      await act(async () => { await setLocale(locale); }); expectNames(label);
      expect(entry.customerName).toBe("");
    }
  });

  it.each(["", "  \t", null, undefined])("requires an explicit guest flag even for empty name %j", name => {
    for (const [locale, label] of labels) {
      expect(saleCustomerDisplayName({ guest: true, customerName: name }, locale)).toBe(label);
      expect(saleCustomerDisplayName({ customerName: name }, locale)).toBe(name || "");
      expect(saleCustomerDisplayName({ guest: false, customerName: name }, locale)).toBe(name || "");
      expect(saleCustomerDisplayName({ guest: true, customerProfileId: "saved-customer", customerName: name }, locale)).toBe(name || "");
    }
  });

  it.each(["Walk-in guest", "زبون نقدي بدون اسم", "کڕیاری میوان", "Guest", "أحمد & علي", "  Alice  "])("preserves actual or historical literal name %j in all surfaces", async name => {
    const entry = sale({ customerName: name }); await render(entry, "ckb"); expectNames(name);
    for (const [locale] of labels) {
      expect(saleCustomerDisplayName(entry, locale)).toBe(name);
      expect(generatePDFHTML(entry, settings, "", undefined, false, locale)).toContain(escapeHtml(name));
    }
    expect(entry.customerName).toBe(name);
  });

  it.each([
    { guest: false }, { guest: undefined }, { guest: true, customerProfileId: "saved-customer" },
  ])("does not infer guest from an absent name, cash method or contradictory registered identity: %j", async fields => {
    const entry = sale(fields); await render(entry, "en");
    expect(host.querySelector(".pearl-sales-desktop-table tbody tr td:nth-child(3)")?.textContent).toBe("");
    expect(document.querySelector(".pearl-sales-invoice-context h3")?.textContent).toBe("");
    for (const [, label] of labels) expect(generatePDFHTML(entry, settings, "")).not.toContain(label);
  });

  it("preserves permission gates and passes the original unchanged entry to authorized review/print callbacks", async () => {
    const entry = sale(); const onReview = vi.fn(); const onPrintInvoice = vi.fn(); const onEdit = vi.fn(); const onDelete = vi.fn();
    await render(entry, "en", { onReview, onPrintInvoice, onEdit, onDelete });
    const actions = Array.from(host.querySelectorAll<HTMLButtonElement>("button"));
    expect(actions.some(button => /Edit invoice|Void invoice|Return or exchange/.test(button.ariaLabel || ""))).toBe(false);
    const print = actions.find(button => button.ariaLabel === "View and print invoice SN24")!;
    const review = actions.find(button => button.textContent?.trim() === "Review")!;
    await act(async () => { print.click(); review.click(); });
    expect(onPrintInvoice).toHaveBeenCalledWith(entry); expect(onPrintInvoice.mock.calls[0][0]).toBe(entry);
    expect(onReview).toHaveBeenCalledWith(entry); expect(onEdit).not.toHaveBeenCalled(); expect(onDelete).not.toHaveBeenCalled();
    expect(entry.customerName).toBe(""); expect(entry.customerProfileId).toBeUndefined();
  });

  it("keeps the legacy export signature Arabic and escapes entered names instead of translating them", () => {
    expect(generatePDFHTML(sale(), settings, "")).toContain(labels[0][1]);
    const name = '<img src=x onerror="bad()"> & Buyer';
    const html = generatePDFHTML(sale({ customerName: name }), settings, "", undefined, false, "ckb");
    expect(html).toContain(escapeHtml(name)); expect(html).not.toContain(name);
    expect(html).toContain("25,000 IQD");
  });

  it.each(labels)("the actual print/PDF action uses the current %s guest label", async (locale, label) => {
    await render(sale(), locale);
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>(".pearl-sales-invoice-actions button")).find(button => button.querySelector("svg.lucide-printer"))!;
    expect(button).toBeDefined(); await act(async () => { button.click(); });
    await act(async () => { await vi.waitFor(() => expect(document.querySelector("iframe")?.contentDocument?.body?.textContent).toContain(label)); });
    const frame = document.querySelector("iframe")!;
    expect(frame.contentDocument?.body.textContent).toContain("25,000 IQD");
    frame.onload = null;
  });
});
