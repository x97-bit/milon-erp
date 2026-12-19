/*
 * Milon - Sales Data Store
 * Custom hook for managing sales data with database persistence via tRPC
 * Features optimistic updates for instant, responsive UI
 * Multi-tenant: Each user sees only their own sales
 */

import { useMemo, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import { usePermissions } from "@/hooks/usePermissions";
import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import { nanoid } from "nanoid";
import { toast } from "sonner";
import type { SalesRegisterFilters1218, SalesRegisterSummary1218 } from "@shared/salesRegister1218";

export interface SalesPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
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

export function useSalesStore(options?: SalesRegisterFilters1218 & { page?: number; limit?: number; targetId?: string; enabled?: boolean }) {
  const utils = trpc.useUtils();
  const { canView } = usePermissions();
  const queryInput = {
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

  // The API owns the page boundary, total, and active status filter.
  const register = trpc.sales.list.useQuery(queryInput, {enabled: !options?.targetId && options?.enabled !== false});
  const single = trpc.sales.getById?.useQuery?.(options?.targetId || "", {enabled:!!options?.targetId, retry:false, gcTime:0});
  // Only legacy cached detail rows need a separate exchange lookup.
  const needsExchangeEvidence = !!options?.targetId && single?.data?.id === options.targetId &&
    !!single.data.items.some(item => typeof item.exchangedOut !== "boolean");
  const exchangeQuery = trpc.exchanges?.listBySale?.useQuery?.(options?.targetId || "", {enabled:needsExchangeEvidence, retry:false, gcTime:0});
  const targetExchanges = needsExchangeEvidence ? exchangeQuery : undefined;
  const {isLoading, isFetching, isError, error, refetch} = options?.targetId && single ? single : register;
  const salesResponse = register.data;
  
  // Handle both paginated and legacy response formats
  const salesData = useMemo(() => {
    if (needsExchangeEvidence && (!targetExchanges?.data || targetExchanges.isError)) return [];
    if (options?.targetId) return single?.data?.id === options.targetId && single.data.status === "posted" && !single.isError ? [single.data] : [];
    if (!salesResponse) return [];
    // New paginated format returns { items, pagination }
    if ('items' in salesResponse) return (salesResponse as any).items;
    // Legacy format returns array directly
    return salesResponse as any[];
  }, [salesResponse, options?.targetId, single?.data, single?.isError, needsExchangeEvidence, targetExchanges?.data, targetExchanges?.isError]);

  const pagination = useMemo<SalesPagination | null>(() => {
    if (options?.targetId || !salesResponse || !("pagination" in salesResponse)) return null;
    return (salesResponse as { pagination: SalesPagination }).pagination;
  }, [salesResponse, options?.targetId]);

  // No page-derived fallback: missing/failed metadata must not masquerade as a full-register total.
  const summary: SalesRegisterSummary1218 | null = !options?.targetId && !isError && !isFetching && salesResponse && "summary" in salesResponse
    ? salesResponse.summary ?? null
    : null;
  
  // Transform database data to match existing frontend types
  const entries: SalesEntry[] = useMemo(() => {
    if (!salesData || salesData.length === 0) return [];
    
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
        exchangedOut: item.exchangedOut === true || (!!options?.targetId && (targetExchanges?.data || []).some(
          exchange => exchange.saleId === sale.id && exchange.status === "completed" && exchange.originalItemId === item.id
        )),
      }));
      
      const firstItem = items[0];
      
      return {
        id: sale.id,
        invoiceNumber: sale.invoiceNumber,
        sellerName: sale.sellerName,
        customerName: sale.customerName,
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
        // Payment & Sale Type
        saleType: sale.saleType || "cash",
        paymentMethod: sale.paymentMethod || "cash",
        paymentReference: sale.paymentReference || undefined,
        linkedDebtId: sale.linkedDebtId || undefined,
        paidNowDinar: sale.paidNowDinar ?? undefined,
        remainingDinar: sale.remainingDinar ?? undefined,
      };
    });
  }, [salesData, options?.targetId, targetExchanges?.data]);

  // Invalidate rather than synthesizing local rows. A synthesized cache can
  // make a page appear complete even when the server has additional records.
  const createMutation = trpc.sales.create.useMutation({
    onError: (err: any) => {
      toast.error(`فشل في حفظ البيع: ${err?.message || 'خطأ غير معروف'}`);
      console.error('[Sales Create Error]', err);
    },
    onSettled: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.inventory.list.invalidate();
    },
    onSuccess: async () => {
      if (!canView("debts")) return;
      try {
        await utils.debts.invalidate();
      } catch {
        // A saved sale remains successful even if a secondary view refresh fails.
        console.warn("[Sales Create] saved, but debt data could not be refreshed");
      }
    },
  });

  const updateMutation = trpc.sales.update.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
    },
  });

  const updateItemMutation = trpc.sales.updateItem.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
    },
  });

  const deleteMutation = trpc.sales.delete.useMutation({
    onError: (err: any) => {
      toast.error(err?.message || "تعذر إلغاء الفاتورة");
    },
    onSettled: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.inventory.list.invalidate();
    },
  });

  const deleteItemMutation = trpc.sales.deleteItem.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.inventory.list.invalidate();
    },
  });

  const bulkDeleteMutation = trpc.sales.bulkDelete.useMutation({
    onError: (err: any) => {
      toast.error(err?.message || "تعذر إلغاء الفواتير المحددة");
    },
    onSettled: () => {
      utils.sales.list.invalidate();
      void utils.sales?.getById?.invalidate?.();
      void utils.customerView?.invalidate?.();
      void utils.accounting?.statements?.invalidate?.();
      void utils.installments?.invalidate?.();
      void utils.warranties?.invalidate?.();
      utils.inventory.list.invalidate();
    },
  });

  // Calculate totals
  const totalRevenueDinar = useMemo(() => 
    entries.reduce((sum, entry) => sum + entry.priceDinar, 0), 
    [entries]
  );
  
  const totalRevenueUSD = useMemo(() => 
    entries.reduce((sum, entry) => sum + entry.priceUSD, 0), 
    [entries]
  );

  // Actions
    const addEntry = useCallback((data: SalesFormData) => {
    const saleData = buildSalesCreatePayload(data);
    createMutation.mutate(saleData);
    
    // Return optimistic entry for immediate UI feedback
    const items = data.items || [];
    return {
      id: `temp-${nanoid()}`,
      invoiceNumber: `SN${Date.now()}`,
      ...data,
      item: items[0]?.name || items[0]?.model || "",
      color: items[0]?.color || "",
      imei: items[0]?.imei || "",
      priceDinar: items.reduce((sum, item) => sum + (item.priceDinar || 0) * (item.quantity || 1), 0) - (data.discountAmount || 0),
      priceUSD: items.reduce((sum, item) => sum + (item.priceUSD || 0) * (item.quantity || 1), 0),
      createdAt: new Date(),
    };
  }, [createMutation]);

  // Async version that returns server response (for spin wheel eligibility)
  const addEntryAsync = useCallback(async (data: SalesFormData): Promise<{ id: string; invoiceNumber: string; spinEligible: boolean; loyaltyPointsEarned: number; discountEligible?: boolean; discountPoints?: number; activeRaffleTitle?: string | null; customerTotalPoints?: number; totalPriceDinar?: number; paidNowDinar?: number; remainingDinar?: number; linkedDebtId?: string | null } | null> => {
    const saleData = buildSalesCreatePayload(data);
    try {
      const result = await createMutation.mutateAsync(saleData);
      return result;
    } catch {
      return null;
    }
  }, [createMutation]);

  const updateEntry = useCallback((id: string, data: Partial<SalesFormData>) => {
    updateMutation.mutate({
      id,
      sellerName: data.sellerName,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      saleDate: data.saleDate,
      warrantyPeriod: data.warrantyPeriod,
      warrantyDays: data.warrantyDays || 0,
      warrantyNotes: data.warrantyNotes,
    });
  }, [updateMutation]);

  // Awaited companion for forms; the existing void API remains compatible.
  const updateEntryAsync = useCallback(async (id: string, data: Partial<SalesFormData>) => {
    await updateMutation.mutateAsync({
      id,
      sellerName: data.sellerName,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      saleDate: data.saleDate,
      warrantyPeriod: data.warrantyPeriod,
      warrantyDays: data.warrantyDays || 0,
      warrantyNotes: data.warrantyNotes,
    });
  }, [updateMutation]);

  // Descriptive fields only: a posted invoice's price and quantity are fixed
  // (the server rejects them; use a return or exchange instead).
  const updateItem = useCallback(async (saleId: string, itemIndex: number, data: Partial<SaleItem>) => {
    const sale = entries.find(e => e.id === saleId);
    if (!sale || !sale.items || !sale.items[itemIndex]) throw new Error("تعذر العثور على البند في الفاتورة");

    const item = sale.items[itemIndex];
    await updateItemMutation.mutateAsync({
      saleId,
      itemId: item.id || item.imei || "",
      data: {
        name: data.name,
        model: data.model || undefined,
        color: data.color || undefined,
        imei: data.imei || undefined,
        storage: data.storage || undefined,
      },
    });
  }, [entries, updateItemMutation]);

  const deleteEntry = useCallback((id: string, reason: string) => {
    return deleteMutation.mutateAsync({ id, reason }).then(() => undefined);
  }, [deleteMutation]);

  const deleteItem = useCallback((saleId: string, itemIndex: number) => {
    const sale = entries.find(e => e.id === saleId);
    if (!sale || !sale.items || !sale.items[itemIndex]) return;
    
    const item = sale.items[itemIndex];
    deleteItemMutation.mutate({
      saleId,
      itemId: item.id || item.imei || "",
    });
  }, [entries, deleteItemMutation]);

  const bulkDelete = useCallback((ids: string[], reason: string) => {
    return bulkDeleteMutation.mutateAsync({ ids, reason }).then(() => undefined);
  }, [bulkDeleteMutation]);

  const getEntryById = useCallback((id: string) => {
    return entries.find(e => e.id === id);
  }, [entries]);

  const refetchWithExchangeEvidence = useCallback(async () => {
    if (options?.targetId) await targetExchanges?.refetch?.();
    return refetch();
  }, [options?.targetId, targetExchanges?.refetch, refetch]);

  return {
    entries,
    isLoading: isLoading || (!!options?.targetId && !!targetExchanges?.isLoading),
    isFetching: isFetching || (!!options?.targetId && !!targetExchanges?.isFetching),
    isError: isError || (!!options?.targetId && !!targetExchanges?.isError),
    error: error || (options?.targetId ? targetExchanges?.error : null),
    refetch: refetchWithExchangeEvidence,
    pagination,
    summary,
    addEntry,
    addEntryAsync,
    updateEntry,
    updateEntryAsync,
    updateItem,
    deleteEntry,
    deleteItem,
    bulkDelete,
    getEntryById,
    totalRevenueDinar,
    totalRevenueUSD,
  };
}
