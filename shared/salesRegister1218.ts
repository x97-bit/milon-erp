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
  totalSales: number;
  totalDinar: number;
  totalUSD: number;
  uniqueCustomers: number;
  uniqueSellers: number;
  totalDevicesSold: number;
}

export function normalizeSalesRegisterSearch1218(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  }).trim().toLowerCase();
}
