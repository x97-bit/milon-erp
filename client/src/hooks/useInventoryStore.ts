/**
 * Milon - Inventory Store Hook
 * Database persistence via tRPC with optimistic updates for instant UI
 * Multi-tenant: Each user sees only their own inventory
 * Supports all product types: phone, accessory, spare_part, other
 * Now supports server-side pagination
 */

import { useCallback, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { InventoryItem, NewInventoryItem } from "@/types/inventory";

export function useInventoryStore(options?: {
  page?: number;
  limit?: number;
  search?: string;
  productType?: string;
  status?: string;
  hideZero?: boolean;
}) {
  const utils = trpc.useUtils();
  
  // Fetch inventory from database with pagination
  const queryInput = options ? {
    page: options.page || 1,
    limit: options.limit || 50,
    search: options.search || undefined,
    productType: options.productType || undefined,
    status: options.status || undefined,
    hideZero: options.hideZero,
  } : undefined;
  const summaryInput = options ? {
    search: options.search || undefined,
    productType: options.productType || undefined,
    status: options.status || undefined,
    hideZero: options.hideZero,
  } : undefined;

  const { data: inventoryResponse, isLoading, isFetching: listRefreshing, isError: listError, refetch: refetchList } = trpc.inventory.list.useQuery(queryInput);
  const { data: summary, isLoading: isSummaryLoading, isFetching: summaryRefreshing, isError: summaryError, refetch: refetchSummary } = trpc.inventory.summary.useQuery(summaryInput);
  
  // Support both paginated and legacy response formats
  const inventoryData = inventoryResponse ? ('items' in inventoryResponse ? inventoryResponse.items : inventoryResponse) : null;
  const pagination = inventoryResponse && 'pagination' in inventoryResponse ? inventoryResponse.pagination : null;

  // Transform database data to match frontend types
  const inventory: InventoryItem[] = useMemo(() => {
    if (!inventoryData) return [];
    
    return (inventoryData as any[]).map((item) => ({
      id: item.id,
      productType: (item.productType as any) || "phone",
      name: item.name || item.model || "",
      model: item.model || undefined,
      color: item.color || undefined,
      imei: item.imei || undefined,
      storage: item.storage || undefined,
      quantity: item.quantity ?? 1,
      reservedQuantity: item.reservedQuantity ?? 0,
      minQuantity: item.minQuantity ?? 0,
      supplierId: item.supplierId || undefined,
      purchasePriceDinar: item.purchasePriceDinar || 0,
      purchasePriceUSD: Number(item.purchasePriceUSD) || 0,
      salePriceDinar: item.salePriceDinar || 0,
      salePriceUSD: item.salePriceUSD || 0,
      totalCostDinar: item.totalCostDinar || 0,
      barcode: item.barcode || undefined,
      category: item.category || undefined,
      status: item.status === "sold" ? "sold" as const : item.status === "reserved" ? "reserved" as const : "in_stock" as const,
      itemStatus: item.itemStatus || undefined,
      saleId: item.saleId || undefined,
      imageUrl: item.imageUrl || undefined,
      notes: item.notes || undefined,
      purchaseDate: item.purchaseDate || undefined,
      createdAt: item.createdAt?.toISOString() || new Date().toISOString(),
    }));
  }, [inventoryData]);

  // Mutations invalidate the page and the server-authoritative filtered summary together.
  const invalidateInventory = () => Promise.all([
    utils.inventory.list.invalidate(),
    utils.inventory.summary.invalidate(),
  ]);
  const createMutation = trpc.inventory.create.useMutation({
    onSuccess: invalidateInventory,
  });
  
  const createBulkMutation = trpc.inventory.createBulk.useMutation({
    onSuccess: invalidateInventory,
  });
  
  const updateMutation = trpc.inventory.update.useMutation({
    onSettled: invalidateInventory,
  });
  
  const updateWithSyncMutation = trpc.inventory.updateWithSync.useMutation({
    onSettled: () => {
      invalidateInventory();
      utils.sales.list.invalidate();
    },
  });
  
  const deleteMutation = trpc.inventory.delete.useMutation({ retry: false });

  const toCreateInput = useCallback((data: NewInventoryItem) => ({
    productType: data.productType || "phone",
    name: data.name || data.model || "",
    model: data.model,
    color: data.color,
    imei: data.imei,
    storage: data.storage,
    quantity: data.quantity ?? 1,
    minQuantity: data.minQuantity ?? 0,
    supplierId: data.supplierId,
    purchasePriceDinar: data.purchasePriceDinar,
    purchasePriceUSD: data.purchasePriceUSD,
    salePriceDinar: data.salePriceDinar || 0,
    salePriceUSD: data.salePriceUSD || 0,
    barcode: data.barcode,
    category: data.category,
    imageUrl: data.imageUrl,
    notes: data.notes,
  }), []);

  // Callers must await these promises before they announce success or clear user input.
  const addItem = useCallback((data: NewInventoryItem) =>
    createMutation.mutateAsync(toCreateInput(data)),
  [createMutation, toCreateInput]);

  const addItems = useCallback((items: NewInventoryItem[]) =>
    createBulkMutation.mutateAsync({ items: items.map(toCreateInput) }),
  [createBulkMutation, toCreateInput]);

  // Edits resolve only after the server accepts them, so the page can keep the
  // form open and show the real reason on failure. Stock quantity is never sent:
  // it changes only through a documented stock count or purchase.
  const updateItem = useCallback((id: string, data: Partial<InventoryItem>) =>
    updateMutation.mutateAsync({
      id,
      data: {
        name: data.name,
        model: data.model,
        color: data.color,
        imei: data.imei,
        storage: data.storage,
        minQuantity: data.minQuantity,
        supplierId: data.supplierId,
        productType: data.productType,
        purchasePriceDinar: data.purchasePriceDinar,
        purchasePriceUSD: data.purchasePriceUSD,
        salePriceDinar: data.salePriceDinar,
        salePriceUSD: data.salePriceUSD,
        barcode: data.barcode,
        category: data.category,
        imageUrl: data.imageUrl,
        notes: data.notes,
      },
    }),
  [updateMutation]);

  const updateItemWithSync = useCallback((id: string, data: Partial<InventoryItem>) =>
    updateWithSyncMutation.mutateAsync({
      id,
      data: {
        name: data.name,
        model: data.model,
        color: data.color,
        imei: data.imei,
        storage: data.storage,
        minQuantity: data.minQuantity,
        supplierId: data.supplierId,
        productType: data.productType,
        purchasePriceDinar: data.purchasePriceDinar,
        purchasePriceUSD: data.purchasePriceUSD,
        salePriceDinar: data.salePriceDinar,
        salePriceUSD: data.salePriceUSD,
        imageUrl: data.imageUrl,
        notes: data.notes,
      },
    }),
  [updateWithSyncMutation]);

  const deleteItem = useCallback(async (id: string, expectedQuantity: number) => {
    try { await deleteMutation.mutateAsync({ id, expectedQuantity }); }
    catch (error) { void invalidateInventory().catch(() => {}); throw error; }
    // Cache refresh cannot turn an acknowledged deletion into a failed mutation.
    try {
      await Promise.all([utils.inventory.list.invalidate(undefined, undefined, {throwOnError: true}),
        utils.inventory.summary.invalidate(undefined, undefined, {throwOnError: true}),
        utils.inventoryMovements.invalidate(), utils.lowStockAlerts.invalidate(),
        utils.maintenance.invalidate(), utils.trash.invalidate()]);
      return true;
    } catch { return false; }
  }, [deleteMutation, utils]);

  const markAsInStock = useCallback((id: string) => {
    updateMutation.mutate({
      id,
      data: {},
    });
  }, [updateMutation]);

  const getItemById = useCallback(
    (id: string) => inventory.find((i) => i.id === id),
    [inventory]
  );

  const getItemByImei = useCallback(
    (imei: string) => inventory.find((i) => i.imei === imei),
    [inventory]
  );

  // These values come from a server aggregate over the full filtered store inventory,
  // never from the current pagination page.
  const inventorySummary = summary ?? {
    totalItems: 0,
    inStockItems: 0,
    soldItems: 0,
    phones: 0,
    accessories: 0,
    spareParts: 0,
    other: 0,
    totalCostDinar: 0,
    purchaseValueDinar: 0,
    totalSaleValueDinar: 0,
  };

  return {
    inventory,
    isLoading,
    isSummaryLoading,
    isRefreshing: listRefreshing || summaryRefreshing,
    hasQueryError: listError || summaryError,
    retryQueries: () => Promise.all([refetchList(), refetchSummary()]),
    pagination,
    summary: inventorySummary,
    isCreating: createMutation.isPending || createBulkMutation.isPending,
    isUpdating: updateMutation.isPending || updateWithSyncMutation.isPending,
    isDeleting: deleteMutation.isPending,
    addItem,
    addItems,
    updateItem,
    updateItemWithSync,
    deleteItem,
    markAsInStock,
    getItemById,
    getItemByImei,
  };
}
