/**
 * Milon - Inventory Store Hook
 * Database persistence via tRPC with optimistic updates for instant UI
 * Multi-tenant: Each user sees only their own inventory
 * Supports all product types: phone, accessory, spare_part, other
 * Now supports server-side pagination
 */

import { useCallback, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { InventoryItem, NewInventoryItem } from "@/types/inventory";

export function useInventoryStore(options?: {
  page?: number;
  limit?: number;
  search?: string;
  productType?: string;
  status?: string;
}) {
  const utils = trpc.useUtils();
  
  // Get current user ID from localStorage for multi-tenant filtering
  const userId = sessionStorage.getItem("authOpenId") || "admin-openid-001";
  
  // Fetch inventory from database with pagination
  const queryInput = options ? {
    page: options.page || 1,
    limit: options.limit || 50,
    search: options.search || undefined,
    productType: options.productType || undefined,
    status: options.status || undefined,
  } : undefined;

  const { data: inventoryResponse, isLoading } = trpc.inventory.list.useQuery(queryInput);
  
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
      quantity: item.quantity || 1,
      minQuantity: item.minQuantity || 0,
      supplierId: item.supplierId || undefined,
      purchasePriceDinar: item.purchasePriceDinar || 0,
      purchasePriceUSD: Number(item.purchasePriceUSD) || 0,
      salePriceDinar: item.salePriceDinar || 0,
      salePriceUSD: item.salePriceUSD || 0,
      totalCostDinar: item.totalCostDinar || 0,
      barcode: item.barcode || undefined,
      category: item.category || undefined,
      status: item.status === "sold" ? "sold" as const : "in_stock" as const,
      saleId: item.saleId || undefined,
      imageUrl: item.imageUrl || undefined,
      notes: item.notes || undefined,
      purchaseDate: item.purchaseDate || undefined,
      createdAt: item.createdAt?.toISOString() || new Date().toISOString(),
    }));
  }, [inventoryData]);

  // Mutations with invalidation (optimistic updates are complex with pagination, use invalidation)
  const createMutation = trpc.inventory.create.useMutation({
    onSuccess: () => utils.inventory.list.invalidate(),
  });
  
  const createBulkMutation = trpc.inventory.createBulk.useMutation({
    onSuccess: () => utils.inventory.list.invalidate(),
  });
  
  const updateMutation = trpc.inventory.update.useMutation({
    onSettled: () => {
      utils.inventory.list.invalidate();
    },
  });
  
  const updateWithSyncMutation = trpc.inventory.updateWithSync.useMutation({
    onSettled: () => {
      utils.inventory.list.invalidate();
      utils.sales.list.invalidate();
    },
  });
  
  const deleteMutation = trpc.inventory.delete.useMutation({
    onSettled: () => {
      utils.inventory.list.invalidate();
    },
  });
  
  const markAsSoldMutation = trpc.inventory.markAsSold.useMutation({
    onSettled: () => {
      utils.inventory.list.invalidate();
    },
  });

  const addItem = useCallback((data: NewInventoryItem) => {
    createMutation.mutate({
      productType: data.productType || "phone",
      name: data.name || data.model || "",
      model: data.model,
      color: data.color,
      imei: data.imei,
      storage: data.storage,
      quantity: data.quantity || 1,
      minQuantity: data.minQuantity || 0,
      supplierId: data.supplierId,
      purchasePriceDinar: data.purchasePriceDinar,
      purchasePriceUSD: data.purchasePriceUSD,
      salePriceDinar: data.salePriceDinar || 0,
      salePriceUSD: data.salePriceUSD || 0,
      barcode: data.barcode,
      category: data.category,
      imageUrl: data.imageUrl,
      notes: data.notes,
    });
    return { id: "pending" } as InventoryItem;
  }, [createMutation]);

  const addItems = useCallback((items: NewInventoryItem[]) => {
    createBulkMutation.mutate({
      items: items.map(item => ({
        productType: item.productType || "phone",
        name: item.name || item.model || "",
        model: item.model,
        color: item.color,
        imei: item.imei,
        storage: item.storage,
        quantity: item.quantity || 1,
        minQuantity: item.minQuantity || 0,
        supplierId: item.supplierId,
        purchasePriceDinar: item.purchasePriceDinar,
        purchasePriceUSD: item.purchasePriceUSD,
        salePriceDinar: item.salePriceDinar || 0,
        salePriceUSD: item.salePriceUSD || 0,
        barcode: item.barcode,
        category: item.category,
        imageUrl: item.imageUrl,
        notes: item.notes,
      })),
    });
  }, [createBulkMutation]);

  const updateItem = useCallback((id: string, data: Partial<InventoryItem>) => {
    updateMutation.mutate({
      id,
      data: {
        name: data.name,
        model: data.model,
        color: data.color,
        imei: data.imei,
        storage: data.storage,
        quantity: data.quantity,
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
    });
  }, [updateMutation]);

  const updateItemWithSync = useCallback((id: string, data: Partial<InventoryItem>) => {
    updateWithSyncMutation.mutate({
      id,
      data: {
        name: data.name,
        model: data.model,
        color: data.color,
        imei: data.imei,
        storage: data.storage,
        quantity: data.quantity,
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
    });
  }, [updateWithSyncMutation]);

  const deleteItem = useCallback((id: string) => {
    deleteMutation.mutate(id);
  }, [deleteMutation]);

  const markAsSold = useCallback((id: string, saleId: string) => {
    markAsSoldMutation.mutate({ id, saleId });
  }, [markAsSoldMutation]);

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

  // Computed values from current page
  const inStockItems = useMemo(
    () => inventory.filter((i) => i.status === "in_stock"),
    [inventory]
  );

  const soldItems = useMemo(
    () => inventory.filter((i) => i.status === "sold"),
    [inventory]
  );

  const totalInStockValueDinar = useMemo(
    () => inStockItems.reduce((sum, i) => sum + (i.salePriceDinar || 0), 0),
    [inStockItems]
  );

  const totalInStockValueUSD = useMemo(
    () => inStockItems.reduce((sum, i) => sum + (i.salePriceUSD || 0), 0),
    [inStockItems]
  );

  return {
    inventory,
    isLoading,
    pagination,
    addItem,
    addItems,
    updateItem,
    updateItemWithSync,
    deleteItem,
    markAsSold,
    markAsInStock,
    getItemById,
    getItemByImei,
    inStockItems,
    soldItems,
    totalInStockValueDinar,
    totalInStockValueUSD,
  };
}
