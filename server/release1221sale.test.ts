/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SalesEntry } from "@/types/sales";

const state = vi.hoisted(() => ({ locale: "en" as "ar" | "en" | "ckb", entries: [] as any[] }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: state.locale, language: state.locale === "en" ? "en" : "ar", isRtl: state.locale !== "en", text: (ar: string, en: string) => state.locale === "en" ? en : ar }) }));
vi.mock("@/hooks/useMobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, isLoading: false, permissions: {} }) }));
vi.mock("@/hooks/useSalesStore", async (importOriginal) => ({ ...await importOriginal<typeof import("@/hooks/useSalesStore")>(), useSalesStore: () => ({ entries: state.entries, isLoading: false, isFetching: false, isError: false, summary: null, pagination: null, refetch: vi.fn(), deleteEntry: vi.fn(), deleteItem: vi.fn(), bulkDelete: vi.fn() }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  loyalty: { wheel: { spin: { useMutation: () => ({ mutateAsync: vi.fn() }) } } },
  sales: { voidArchive: { useQuery: () => ({ data: { items: [], facets: { reasons: [] } }, isFetching: false, isLoading: false, isError: false }) } },
  settings: { getAll: { useQuery: () => ({ data: undefined }) } },
} }));
vi.mock("framer-motion", () => ({ useReducedMotion: () => true, motion: { div: ({ initial: _i, animate: _a, exit: _e, transition: _t, children, ...props }: any) => React.createElement("div", props, children) } }));
vi.mock("wouter", () => ({ Link: ({ href, children, ...props }: any) => React.createElement("a", { href, ...props }, children) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("@/components/ModalPortal", () => ({ ModalPortal: () => null }));
vi.mock("@/components/SalesForm", () => ({ SalesForm: () => null }));
vi.mock("@/components/EditSalesForm", () => ({ EditSalesForm: () => null }));
vi.mock("@/components/ItemEditModal", () => ({ ItemEditModal: () => null }));
vi.mock("@/components/SpinWheelModal", () => ({ SpinWheelModal: () => null }));
vi.mock("@/components/PostSaleNotification", () => ({ PostSaleNotification: () => null }));
vi.mock("@/components/ReturnExchangeModal", () => ({ ReturnExchangeModal: () => null }));
vi.mock("@/components/VoidedSalesArchive", () => ({ VoidedSalesArchive: () => null }));
vi.mock("@/components/InvoiceQRCode", () => ({ InvoiceQRCode: () => null }));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) => open ? React.createElement("div", null, children) : null,
  DialogContent: ({ children, showCloseButton: _c, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children }: any) => React.createElement("header", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
}));
import { DisplayLocaleContext } from "@/lib/displayCopy";
import Home from "@/pages/Home";
import { Invoice } from "@/components/Invoice";
import { InvoiceModal, generatePDFHTML } from "@/components/InvoiceModal";
import { SalesTable } from "@/components/SalesTable";
import { salePaymentDisplay1221 } from "@/components/sales/SalePaymentDisplay1221";

const sale = (patch: Partial<SalesEntry> = {}): SalesEntry => ({ id: "synthetic-invoice", invoiceNumber: "SN-TEST", sellerName: "Synthetic seller", customerName: "Synthetic customer", item: "Synthetic item", color: "", imei: "", saleDate: "2026-12-21", createdAt: new Date("2026-12-21T10:00:00Z"), priceDinar: 100000, priceUSD: 0, saleType: "credit", paymentMethod: "cash", status: "posted", ...patch });
let root: Root, host: HTMLDivElement;
async function render(node: React.ReactElement) { await act(async () => root.render(React.createElement(DisplayLocaleContext.Provider, { value: state.locale }, node))); }
const field = (scope: ParentNode, label: string) => Array.from(scope.querySelectorAll("dt")).find(dt => dt.textContent === label)?.nextElementSibling?.textContent;
beforeEach(() => { vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); state.locale = "en"; state.entries = []; host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("release1221 sale receipt display only", () => {
  it.each(["credit", "delivery"] as const)("Home does not turn a saved cash method on %s into a receipt", async saleType => {
    state.entries = [sale({ saleType })];
    await render(React.createElement(Home, { targetId: "synthetic-invoice" }));
    const review = host.querySelector(".pearl-sales-review")!;
    expect(review.querySelector(".pearl-sales-review-tags")?.textContent).toContain("No payment at sale");
    expect(review.querySelector(".pearl-sales-review-tags")?.textContent).toContain("Recorded method, not receipt evidence: Cash");
    expect(review.querySelector(".pearl-sales-review-tags")?.textContent).not.toContain("Cash payment");
    expect(field(review, "Payment at sale")).toBe("0 IQD");
    if (saleType === "credit") expect(field(review, "Net invoice debt charge")).toBe("Unavailable");
    else expect(review.textContent).toContain("Delivery company collections are separate");
  });

  it.each(["cash", "electronic"] as const)("Home preserves full %s semantics separately from sale type", async paymentMethod => {
    state.entries = [sale({ saleType: "cash", paymentMethod })];
    await render(React.createElement(Home, { targetId: "synthetic-invoice" }));
    const review = host.querySelector(".pearl-sales-review")!;
    expect(review.querySelector(".pearl-sales-review-tags")?.textContent).toContain(paymentMethod === "cash" ? "Full cash payment" : "Full electronic payment");
    expect(review.textContent).toContain("Fully paid sale");
    expect(field(review, "Payment at sale")).toBe("100,000 IQD");
    expect(field(review, "Net invoice debt charge")).toBeUndefined();
  });

  it("Home uses the original partial receipt and invoice-linked AR adjustment, not later account collections", async () => {
    state.entries = [{ ...sale({ saleType: "partial", paymentMethod: "electronic", paidNowDinar: 30000, remainingDinar: 0 }), accountPaidAmount: 999999, accountRemainingAmount: 40000 }];
    await render(React.createElement(Home, { targetId: "synthetic-invoice" }));
    const review = host.querySelector(".pearl-sales-review")!;
    expect(review.textContent).toContain("Upfront electronic payment");
    expect(field(review, "Original upfront payment")).toBe("30,000 IQD");
    expect(field(review, "Net invoice debt charge")).toBe("0 IQD");
    expect(review.textContent).toContain("not the account’s current balance after collections");
    expect(review.textContent).not.toContain("999,999");
  });

  it.each(["partial", "installment"] as const)("Home marks missing %s receipt evidence unavailable rather than claiming cash payment or zero", async saleType => {
    state.entries = [sale({ saleType })];
    await render(React.createElement(Home, { targetId: "synthetic-invoice" }));
    const review = host.querySelector(".pearl-sales-review")!;
    expect(review.textContent).toContain("Payment at sale unavailable");
    expect(field(review, saleType === "partial" ? "Original upfront payment" : "Payment at sale")).toBe("Unavailable");
    expect(review.textContent).not.toContain("Full cash payment");
    expect(review.textContent).not.toContain("Upfront cash payment");
  });

  it.each([0, 20000])("Home shows an evidenced installment upfront amount %s without calling the entire invoice paid", async paidNowDinar => {
    state.entries = [sale({ saleType: "installment", paymentMethod: "electronic", paidNowDinar })];
    await render(React.createElement(Home, { targetId: "synthetic-invoice" }));
    const review = host.querySelector(".pearl-sales-review")!;
    expect(field(review, "Payment at sale")).toBe(`${paidNowDinar.toLocaleString("en-US")} IQD`);
    expect(review.textContent).toContain(paidNowDinar === 0 ? "No payment at sale" : "Upfront electronic payment");
    expect(review.textContent).not.toContain("Full electronic payment");
    expect(field(review, "Net invoice debt charge")).toBeUndefined();
    expect(review.textContent).toContain("installment statement");
  });

  it.each(["cash", "electronic"] as const)("customer preview and print preserve a full %s receipt", async paymentMethod => {
    const entry = sale({ saleType: "cash", paymentMethod });
    await render(React.createElement(Invoice, { entry, businessSettings: {} as any }));
    expect(host.querySelector("[data-sale-payment-summary]")?.textContent).toContain(paymentMethod === "cash" ? "Full cash payment" : "Full electronic payment");
    const printed = new DOMParser().parseFromString(generatePDFHTML(entry, {} as any, ""), "text/html");
    expect(printed.body.textContent).toContain(paymentMethod === "cash" ? "دفع نقدي كامل" : "دفع إلكتروني كامل");
    expect(printed.body.textContent).toContain("100,000 IQD");
    expect(printed.body.textContent).not.toContain("صافي المسجل على حساب الدين");
  });

  it.each(["cash", "electronic"] as const)("desktop and mobile register show identical partial %s receipt and AR without changing invoice amount", async paymentMethod => {
    const entry = sale({ saleType: "partial", paymentMethod, paidNowDinar: 30000, remainingDinar: 70000 });
    await render(React.createElement(SalesTable, { entries: [entry], isLoading: false, onDelete: vi.fn(), onEdit: vi.fn(), canDeleteSale: false, canEditSale: false, canReturnOrExchange: false }));
    for (const selector of [".pearl-sales-mobile-card", ".pearl-sales-desktop-table tbody tr"]) {
      const scope = host.querySelector(selector)!;
      expect(scope.textContent).toContain("100,000");
      expect(scope.querySelector("[data-sale-payment-tags]")?.textContent).toContain(paymentMethod === "cash" ? "Upfront cash payment" : "Upfront electronic payment");
      expect(field(scope, "Original upfront payment")).toBe("30,000 IQD");
      expect(field(scope, "Net invoice debt charge")).toBe("70,000 IQD");
    }
  });

  it("InvoiceModal context, customer preview and Arabic print all retain a zero invoice AR charge", async () => {
    const entry = sale({ saleType: "partial", paymentMethod: "electronic", paidNowDinar: 30000, remainingDinar: 0 });
    const before = JSON.stringify(entry);
    await render(React.createElement(InvoiceModal, { entry, isOpen: true, onClose: vi.fn() }));
    const context = host.querySelector(".pearl-sales-invoice-context")!;
    expect(context.textContent).toContain("Upfront electronic payment");
    expect(field(context, "Net invoice debt charge")).toBe("0 IQD");
    const preview = host.querySelector(".pearl-sales-document-paper [data-sale-payment-summary]")!;
    expect(preview.textContent).toContain("Upfront electronic payment");
    expect(preview.textContent).toContain("0 IQD");
    const doc = new DOMParser().parseFromString(generatePDFHTML(entry, {} as any, ""), "text/html");
    expect(doc.body.textContent).toContain("دفعة مقدمة إلكترونية");
    expect(doc.body.textContent).toContain("صافي المسجل على حساب الدين");
    expect(doc.body.textContent).toContain("0 IQD");
    expect(doc.body.textContent).toContain("ليس رصيد الحساب الحالي بعد التحصيل");
    expect(JSON.stringify(entry)).toBe(before);
  });

  it.each(["credit", "delivery", "installment", "partial"] as const)("customer preview and print never call %s a full cash receipt", async saleType => {
    const entry = sale({ saleType });
    await render(React.createElement(Invoice, { entry, businessSettings: {} as any }));
    const scope = host.querySelector("[data-sale-payment-summary]")!;
    expect(scope.textContent).not.toContain("Full cash payment");
    expect(scope.textContent).toContain(saleType === "credit" || saleType === "delivery" ? "No payment at sale" : "Payment at sale unavailable");
    const doc = new DOMParser().parseFromString(generatePDFHTML(entry, {} as any, ""), "text/html");
    expect(doc.body.textContent).not.toContain("دفع نقدي كامل");
    expect(doc.body.textContent).toContain(saleType === "credit" || saleType === "delivery" ? "لا دفعة عند البيع" : "المقبوض عند البيع غير متاح");
  });

  it.each([
    ["ar", "لا دفعة عند البيع", "نقدي"],
    ["en", "No payment at sale", "Cash"],
    ["ckb", "هیچ پارەیەک لە فرۆشتندا وەرنەگیراوە", "نەخت"],
  ] as const)("new receipt copy is scoped and localized for %s across Home and register", async (locale, label, method) => {
    state.locale = locale; state.entries = [sale()];
    await render(React.createElement(Home));
    for (const selector of [".pearl-sales-review-tags", ".pearl-sales-mobile-card [data-sale-payment-tags]", ".pearl-sales-desktop-table [data-sale-payment-tags]"]) {
      const scope = host.querySelector(selector)!;
      expect(scope.textContent).toContain(label); expect(scope.textContent).toContain(method);
    }
    expect(host.querySelector(".pearl-sales-review bdi[dir=ltr]")).toBeTruthy();
  });

  it("keeps IQD and USD full electronic receipts separate without conversion or fake zero IQD", async () => {
    const entry = sale({ saleType: "cash", paymentMethod: "electronic", priceDinar: 0, priceUSD: 120.49 });
    await render(React.createElement(Invoice, { entry, businessSettings: {} as any }));
    const scope = host.querySelector("[data-sale-payment-summary]")!;
    expect(scope.textContent).toContain("Full electronic payment");
    expect(scope.textContent).toContain("$120.49");
    expect(scope.textContent).not.toContain("0 IQD");
    expect(salePaymentDisplay1221({ ...entry, priceDinar: 100000 }).paidText).toBe("100,000 IQD / $120.49");
  });

  it("never invents an unknown receipt method, invalid money or an active receipt for a void", () => {
    expect(salePaymentDisplay1221(sale({ saleType: "cash", paymentMethod: undefined })).paymentLabel).toBe("دفع كامل — الطريقة غير متاحة");
    expect(salePaymentDisplay1221(sale({ saleType: "partial", paidNowDinar: NaN, remainingDinar: Infinity }), "en")).toMatchObject({ paymentLabel: "Payment at sale unavailable", paidText: "Unavailable", debtText: "Unavailable" });
    expect(salePaymentDisplay1221(sale({ saleType: "cash", status: "voided" }), "en")).toMatchObject({ paymentLabel: "Voided invoice — not an active receipt", paidText: "—" });
  });
});
