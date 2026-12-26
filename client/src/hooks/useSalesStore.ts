import { buildSalesCreatePayload, buildSalesUpdatePayload, projectSalesEntries, salesRegisterInput, type SalesRegisterOptions } from "./v5containerSalesModel";
/*
 * Milon - Sales Data Store
 * Custom hook for managing sales data with database persistence via tRPC
 * Features optimistic updates for instant, responsive UI
 * Multi-tenant: Each user sees only their own sales
 */

import { useMemo, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import { createV4EffectsSalesRefresh } from "@/lib/v4effectsSalesRefresh";
import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import { nanoid } from "nanoid";
import { toast } from "sonner";
import type { SalesRegisterSummary1218 } from "@shared/salesRegister1218";
import { useDisplayLocale } from "@/lib/displayCopy";
import { withSalesRequestIdentity, confirmSalesRequestIdentity } from "@/lib/salesRequestIdentity";

export { saleCustomerDisplayName, buildSalesCreatePayload } from "./v5containerSalesModel";

export interface SalesPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export function useSalesStore(options?: SalesRegisterOptions) {
  const utils = trpc.useUtils();
  const displayLocale = useDisplayLocale();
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
    
    return projectSalesEntries(salesData, displayLocale, !!options?.targetId, targetExchanges?.data || []);
  }, [salesData, options?.targetId, targetExchanges?.data, displayLocale]);

  // Invalidate rather than synthesizing local rows. A synthesized cache can
  // make a page appear complete even when the server has additional records.
  // Mark the whole dependent scope stale immediately, but let the shared
  // success subscriber perform the single coalesced active refetch. On an
  // uncertain failure no success event arrives, so reconcile active views here.
  // Never await a secondary read as part of the financial write's result.
  const refreshSaleQueries = createV4EffectsSalesRefresh((input, filters) => utils.invalidate(input, filters));

  const createMutation = trpc.sales.create.useMutation({
    onError: (err: any) => {
      toast.error(`فشل في حفظ البيع: ${err?.message || 'خطأ غير معروف'}`);
      console.error('[Sales Create Error]', err);
    },
    onSettled: (_data, error) => refreshSaleQueries(error ? "active" : "none"),
  });

  const updateMutation = trpc.sales.update.useMutation({
    onSuccess: () => refreshSaleQueries(),
  });

  const updateItemMutation = trpc.sales.updateItem.useMutation({
    onSuccess: () => refreshSaleQueries(),
  });

  const deleteMutation = trpc.sales.delete.useMutation({
    onError: (err: any) => {
      toast.error(err?.message || "تعذر إلغاء الفاتورة");
    },
    onSettled: (_data, error) => refreshSaleQueries(error ? "active" : "none"),
  });

  const deleteItemMutation = trpc.sales.deleteItem.useMutation({
    onSuccess: () => refreshSaleQueries(),
  });

  const bulkDeleteMutation = trpc.sales.bulkDelete.useMutation({
    onError: (err: any) => {
      toast.error(err?.message || "تعذر إلغاء الفواتير المحددة");
    },
    onSettled: (_data, error) => refreshSaleQueries(error ? "active" : "none"),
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
    const saleData = buildSalesCreatePayload(withSalesRequestIdentity(data));
    createMutation.mutate(saleData, { onSuccess: () => confirmSalesRequestIdentity(data, saleData.requestId) });
    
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
  const addEntryAsync = useCallback(async (data: SalesFormData, options?: { throwOnError?: boolean }): Promise<{ id: string; invoiceNumber: string; spinEligible: boolean; loyaltyPointsEarned: number; discountEligible?: boolean; discountPoints?: number; activeRaffleTitle?: string | null; customerTotalPoints?: number; totalPriceDinar?: number; paidNowDinar?: number; remainingDinar?: number; linkedDebtId?: string | null } | null> => {
    const saleData = buildSalesCreatePayload(withSalesRequestIdentity(data));
    try {
      const result = await createMutation.mutateAsync(saleData);
      confirmSalesRequestIdentity(data, saleData.requestId);
      return result;
    } catch (error) {
      if (options?.throwOnError) throw error;
      return null;
    }
  }, [createMutation]);

  const updateEntry = useCallback((id: string, data: Partial<SalesFormData>) => {
    updateMutation.mutate(buildSalesUpdatePayload(id, data));
  }, [updateMutation]);

  // Awaited companion for forms; the existing void API remains compatible.
  const updateEntryAsync = useCallback(async (id: string, data: Partial<SalesFormData>) => {
    await updateMutation.mutateAsync(buildSalesUpdatePayload(id, data));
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
