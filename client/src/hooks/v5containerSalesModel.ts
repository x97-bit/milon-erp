import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import type { SalesRegisterFilters1218 } from "@shared/salesRegister1218";
type DisplayLocale = "ar" | "en" | "ckb" | null;
export type SalesRegisterOptions = SalesRegisterFilters1218 & { page?: number; limit?: number; targetId?: string; enabled?: boolean };
export type SalesDisplayEntry = SalesEntry & { customerDisplayName: string };
type ExchangeEvidence = { saleId: string; status: string; originalItemId: string };

/** Pure display and command projections; no tRPC, recovery, cache or React dependency. */
/** Translate transaction state, never a customer's entered name. Historical
 * sentinel names remain untouched without explicit guest evidence. */
export function saleCustomerDisplayName(sale: { customerName?: string | null; guest?: boolean; customerProfileId?: string | null }, locale: "ar" | "en" | "ckb" | null = "ar") {
  if (sale.guest === true && !sale.customerProfileId && !sale.customerName?.trim()) {
    return locale === "en" ? "Walk-in guest" : locale === "ckb" ? "کڕیاری میوان" : "زبون نقدي بدون اسم";
  }
  return sale.customerName || "";
}

/**
 * Builds the one server payload used by both optimistic and async sale saves.
 * An existing debt account is meaningful only for credit/partial sales; omitting it
 * elsewhere avoids accidental linkage after a sale-type change.
 */
export function buildSalesCreatePayload(data: SalesFormData) {
  return {
    guest: data.guest,
    requestId: data.requestId,
    customerBalanceVersion: data.customerBalanceVersion,
    sellerName: data.sellerName,
    customerName: data.customerName,
    customerPhone: data.customerPhone,
    customerProfileId: data.customerProfileId,
    saleDate: data.saleDate,
    warrantyPeriod: data.warrantyPeriod,
    warrantyDays: data.warrantyDays || 0,
    warrantyNotes: data.warrantyNotes,
    subtotalDinar: data.subtotalDinar,
    discountType: data.discountType,
    discountValue: data.discountValue,
    discountAmount: data.discountAmount,
    paymentMethod: data.paymentMethod || "cash",
    saleType: data.saleType || "cash",
    existingDebtId: !data.customerProfileId && (data.saleType === "credit" || data.saleType === "partial") ? data.existingDebtId : undefined,
    paidNow: data.saleType === "partial" ? data.paidNow : undefined,
    installmentMonths: data.installmentMonths,
    installmentDownPayment: data.installmentDownPayment,
    deliveryCompanyId: data.deliveryCompanyId,
    deliveryFee: data.deliveryFee,
    paymentReference: data.paymentReference,
    ...(data.bank ? {bank:data.bank} : {}),
    items: (data.items || []).map(item => ({
      inventoryId: item.inventoryId,
      productType: item.productType || ("phone" as const),
      name: item.name || item.model || "",
      model: item.model || undefined,
      color: item.color || undefined,
      imei: item.imei || undefined,
      storage: item.storage || undefined,
      quantity: item.quantity || 1,
      ...(data.requestId && item.expectedCatalogPriceDinar != null ? {expectedCatalogPriceDinar:item.expectedCatalogPriceDinar} : {}),
      priceDinar: item.priceDinar || 0,
      priceUSD: item.priceUSD || 0,
    })),
  };
}

export function salesRegisterInput(options?: SalesRegisterOptions) {
  return {
    page: options?.page || 1,
    limit: options?.limit || 50,
    // The active register never mixes immutable voided source invoices in.
    status: "posted" as const,
    ...(options?.search !== undefined ? { search: options.search } : {}),
    ...(options?.saleType !== undefined ? { saleType: options.saleType } : {}),
    ...(options?.dateFrom ? { dateFrom: options.dateFrom } : {}),
    ...(options?.dateTo ? { dateTo: options.dateTo } : {}),
    ...(options?.sortBy ? { sortBy: options.sortBy } : {}),
    ...(options?.sortDirection ? { sortDirection: options.sortDirection } : {}),
    ...(options?.includeSummary !== undefined ? { includeSummary: options.includeSummary } : {}),
  };

}

export function projectSalesEntries(salesData: any[], displayLocale: DisplayLocale, targeted = false, exchanges: ExchangeEvidence[] = []): SalesDisplayEntry[] {
    return salesData.map((sale: any) => {
      const items: SaleItem[] = sale.items.map((item: any) => ({
        id: item.id,
        inventoryId: item.inventoryId || "",
        productType: (item.productType as any) || "phone",
        name: item.name || item.model || "",
        model: item.model,
        color: item.color,
        imei: item.imei,
        storage: item.storage,
        quantity: item.quantity ?? 1,
        returnedQuantity: item.returnedQuantity ?? 0,
        priceDinar: item.priceDinar || 0,
        priceUSD: Number(item.priceUSD) || 0,
        status: item.status || "sold",
        exchangedOut: item.exchangedOut === true || (targeted && exchanges.some(
          exchange => exchange.saleId === sale.id && exchange.status === "completed" && exchange.originalItemId === item.id
        )),
      }));

      const firstItem = items[0];

      return {
        id: sale.id,
        invoiceNumber: sale.invoiceNumber,
        sellerName: sale.sellerName,
        customerName: sale.customerName,
        customerDisplayName: saleCustomerDisplayName(sale, displayLocale),
        customerPhone: sale.customerPhone || undefined,
        customerProfileId: sale.customerProfileId || undefined,
        guest: sale.guest === true,
        saleDate: sale.saleDate,
        item: items.length === 1 ? (firstItem?.name || firstItem?.model || "") : `${items.length} items`,
        color: items.length === 1 ? (firstItem?.color || "") : "Multiple",
        imei: items.length === 1 ? (firstItem?.imei || "") : items.map(i => i.imei).filter(Boolean).join(", "),
        priceDinar: sale.totalPriceDinar || 0,
        priceUSD: sale.totalPriceUSD || 0,
        warrantyPeriod: (sale.warrantyDays && sale.warrantyDays > 0) ? "custom" : "none",
        warrantyDays: sale.warrantyDays || 0,
        warrantyNotes: sale.warrantyNotes || undefined,
        items,
        createdAt: sale.createdAt,
        totalCost: (sale as any).totalCost || 0,
        profit: (sale as any).profit || 0,
        // Discount info
        subtotalDinar: (sale as any).subtotalDinar || undefined,
        discountType: (sale as any).discountType || undefined,
        discountValue: (sale as any).discountValue || undefined,
        discountAmount: (sale as any).discountAmount || undefined,
        // Creation defaults are not proof of payment on a historical invoice.
        status: sale.status ?? undefined,
        saleType: sale.saleType || undefined,
        paymentMethod: sale.paymentMethod || undefined,
        paymentReference: sale.paymentReference || undefined,
        linkedDebtId: sale.linkedDebtId || undefined,
        paidNowDinar: sale.paidNowDinar ?? undefined,
        remainingDinar: sale.remainingDinar ?? undefined,
      };
    });
}

export function buildSalesUpdatePayload(id: string, data: Partial<SalesFormData>) {
  return {
      id,
      sellerName: data.sellerName,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      saleDate: data.saleDate,
      warrantyPeriod: data.warrantyPeriod,
      warrantyDays: data.warrantyDays || 0,
      warrantyNotes: data.warrantyNotes,
  };
}
