export type SalesRegisterSortField1218 = "createdAt" | "saleDate" | "invoiceNumber" | "customerName" | "sellerName" | "totalPriceDinar";
export type SalesRegisterSaleType1218 = "all" | "cash" | "credit" | "partial" | "installment" | "delivery";

export interface SalesRegisterFilters1218 {
  search?: string;
  saleType?: SalesRegisterSaleType1218;
  dateFrom?: string;
  dateTo?: string;
  sortBy?: SalesRegisterSortField1218;
  sortDirection?: "asc" | "desc";
  includeSummary?: boolean;
}

/** Recorded invoice value (including exchange adjustments), not cash receipts/net returns/account balances. */
export interface SalesRegisterSummary1218 {
  scope: "matching_invoices";
  amountBasis: "recorded_invoice_value";
  quantityBasis: "remaining_invoice_units";
  customerIdentityBasis: "linked_customer_profile_id";
  totalSales: number;
  totalDinar: number;
  totalUSD: number;
  /** Distinct linked profile IDs in this store's matching invoices, never names/phones. */
  uniqueCustomers: number;
  /** Unprofiled matching invoices with explicit same-store guest evidence. Not a count of people. */
  guestInvoiceCount: number;
  /** Residual unprofiled matching invoices, excluding confirmed guests. Never infer an identity. */
  unlinkedInvoiceCount: number;
  uniqueSellers: number;
  totalDevicesSold: number;
}

/** Old cached/API summaries counted names. Never re-label those figures as profiles. */
export function salesRegisterCustomerMetrics1218(summary?: Partial<SalesRegisterSummary1218> | null) {
  const metric = (key: "uniqueCustomers" | "guestInvoiceCount" | "unlinkedInvoiceCount") => {
    const value = summary?.[key];
    return summary?.customerIdentityBasis === "linked_customer_profile_id" && typeof value === "number" && Number.isFinite(value) && value >= 0
      ? value : null;
  };
  return { uniqueCustomers: metric("uniqueCustomers"), guestInvoiceCount: metric("guestInvoiceCount"), unlinkedInvoiceCount: metric("unlinkedInvoiceCount") };
}

export function normalizeSalesRegisterSearch1218(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  }).trim().toLowerCase();
}
