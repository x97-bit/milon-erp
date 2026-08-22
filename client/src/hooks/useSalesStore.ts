/*
 * Milon - Sales Data Store
 * Custom hook for managing sales data with database persistence via tRPC
 * Features optimistic updates for instant, responsive UI
 * Multi-tenant: Each user sees only their own sales
 */

import { useMemo, useCallback } from "react";
import { trpc } from "@/lib/trpc";
import type { SalesEntry, SalesFormData, SaleItem } from "@/types/sales";
import { nanoid } from "nanoid";
import { toast } from "sonner";

export function useSalesStore() {
  const utils = trpc.useUtils();
  
  // Get current user ID from localStorage for multi-tenant filtering
  const userId = sessionStorage.getItem("authOpenId") || "admin-openid-001";
  
  // Fetch sales from database filtered by userId
  const { data: salesResponse, isLoading } = trpc.sales.list.useQuery(undefined);
  
  // Handle both paginated and legacy response formats
  const salesData = useMemo(() => {
    if (!salesResponse) return [];
    // New paginated format returns { items, pagination }
    if ('items' in salesResponse) return (salesResponse as any).items;
    // Legacy format returns array directly
    return salesResponse as any[];
  }, [salesResponse]);
  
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
        quantity: item.quantity || 1,
        priceDinar: item.priceDinar || 0,
        priceUSD: Number(item.priceUSD) || 0,
        status: item.status || "sold",
      }));
      
      const firstItem = items[0];
      
      return {
        id: sale.id,
        invoiceNumber: sale.invoiceNumber,
        sellerName: sale.sellerName,
        customerName: sale.customerName,
        customerPhone: sale.customerPhone || undefined,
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
      };
    });
  }, [salesData]);

  // Mutations with optimistic updates
  const createMutation = trpc.sales.create.useMutation({
    onMutate: async (newSale) => {
      await utils.sales.list.cancel();
      const previousSales = utils.sales.list.getData();
      
      const totalPriceDinar = newSale.items.reduce((sum, item) => sum + (item.priceDinar || 0), 0);
      const optimisticSale = {
        id: `temp-${nanoid()}`,
        userId: "ctx", // filled by server
        invoiceNumber: `SN${Date.now()}`,
        sellerName: newSale.sellerName,
        customerName: newSale.customerName,
        customerPhone: newSale.customerPhone || null,
        saleDate: newSale.saleDate,
        totalPriceDinar,
        totalPriceUSD: newSale.items.reduce((sum, item) => sum + (item.priceUSD || 0), 0),
        warrantyDays: newSale.warrantyDays || 0,
        warrantyNotes: newSale.warrantyNotes || null,
        createdAt: new Date(),
        updatedAt: new Date(),
        totalCost: 0,
        profit: totalPriceDinar,
        items: newSale.items.map((item) => ({
          id: `temp-${nanoid()}`,
          userId: "ctx", // filled by server
          saleId: `temp-${nanoid()}`,
          inventoryId: item.inventoryId,
          productType: item.productType || "phone",
          name: item.name,
          model: item.model || null,
          color: item.color || null,
          imei: item.imei || null,
          storage: item.storage || null,
          quantity: item.quantity || 1,
          priceDinar: item.priceDinar || 0,
          priceUSD: item.priceUSD || 0,
          purchaseCostDinar: 0,
          status: "sold",
          createdAt: new Date(),
        })),
      };
      
      utils.sales.list.setData(undefined, (old: any) => {
        if (!old) return { items: [optimisticSale], pagination: { page: 1, limit: 100, total: 1, totalPages: 1, hasNext: false, hasPrev: false } };
        if ('items' in old) return { ...old, items: [optimisticSale, ...old.items] };
        return [optimisticSale, ...old];
      });
      
      return { previousSales };
    },
    onError: (err: any, _newSale: any, context: any) => {
      if (context?.previousSales) {
        utils.sales.list.setData(undefined, context.previousSales);
      }
      toast.error(`فشل في حفظ البيع: ${err?.message || 'خطأ غير معروف'}`);
      console.error('[Sales Create Error]', err);
    },
    onSettled: () => {
      utils.sales.list.invalidate();
      utils.inventory.list.invalidate();
    },
  });

  const updateMutation = trpc.sales.update.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
    },
  });

  const updateItemMutation = trpc.sales.updateItem.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
    },
  });

  const deleteMutation = trpc.sales.delete.useMutation({
    onMutate: async (saleId) => {
      await utils.sales.list.cancel();
      const previousSales = utils.sales.list.getData();
      
      utils.sales.list.setData(undefined, (old: any) => {
        if (!old) return { items: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0, hasNext: false, hasPrev: false } };
        if ('items' in old) return { ...old, items: old.items.filter((s: any) => s.id !== saleId) };
        return old.filter((s: any) => s.id !== saleId);
      });
      
      return { previousSales };
    },
    onError: (_err: any, _saleId: any, context: any) => {
      if (context?.previousSales) {
        utils.sales.list.setData(undefined, context.previousSales);
      }
    },
    onSettled: () => {
      utils.sales.list.invalidate();
      utils.inventory.list.invalidate();
    },
  });

  const deleteItemMutation = trpc.sales.deleteItem.useMutation({
    onSuccess: () => {
      utils.sales.list.invalidate();
      utils.inventory.list.invalidate();
    },
  });

  const bulkDeleteMutation = trpc.sales.bulkDelete.useMutation({
    onMutate: async (saleIds) => {
      await utils.sales.list.cancel();
      const previousSales = utils.sales.list.getData();
      
      utils.sales.list.setData(undefined, (old: any) => {
        if (!old) return { items: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0, hasNext: false, hasPrev: false } };
        if ('items' in old) return { ...old, items: old.items.filter((s: any) => !saleIds.includes(s.id)) };
        return old.filter((s: any) => !saleIds.includes(s.id));
      });
      
      return { previousSales };
    },
    onError: (_err: any, _saleIds: any, context: any) => {
      if (context?.previousSales) {
        utils.sales.list.setData(undefined, context.previousSales);
      }
    },
    onSettled: () => {
      utils.sales.list.invalidate();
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
    const saleData = {
      sellerName: data.sellerName,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      saleDate: data.saleDate,
      warrantyPeriod: data.warrantyPeriod,
      warrantyDays: data.warrantyDays || 0,
      warrantyNotes: data.warrantyNotes,
      // Discount info
      subtotalDinar: data.subtotalDinar,
      discountType: data.discountType,
      discountValue: data.discountValue,
      discountAmount: data.discountAmount,
      // Payment & Sale Type
      paymentMethod: data.paymentMethod || "cash",
      saleType: data.saleType || "cash",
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
        priceDinar: item.priceDinar || 0,
        priceUSD: item.priceUSD || 0,
      })),
    };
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
      priceDinar: items.reduce((sum, item) => sum + (item.priceDinar || 0), 0),
      priceUSD: items.reduce((sum, item) => sum + (item.priceUSD || 0), 0),
      createdAt: new Date(),
    };
  }, [createMutation]);

  // Async version that returns server response (for spin wheel eligibility)
  const addEntryAsync = useCallback(async (data: SalesFormData): Promise<{ id: string; invoiceNumber: string; spinEligible: boolean; loyaltyPointsEarned: number; discountEligible?: boolean; discountPoints?: number; activeRaffleTitle?: string | null; customerTotalPoints?: number } | null> => {
    const saleData = {
      sellerName: data.sellerName,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      saleDate: data.saleDate,
      warrantyPeriod: data.warrantyPeriod,
      warrantyDays: data.warrantyDays || 0,
      warrantyNotes: data.warrantyNotes,
      subtotalDinar: data.subtotalDinar,
      discountType: data.discountType,
      discountValue: data.discountValue,
      discountAmount: data.discountAmount,
      // Payment & Sale Type
      paymentMethod: data.paymentMethod || "cash",
      saleType: data.saleType || "cash",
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
        priceDinar: item.priceDinar || 0,
        priceUSD: item.priceUSD || 0,
      })),
    };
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

  const updateItem = useCallback((saleId: string, itemIndex: number, data: Partial<SaleItem>) => {
    const sale = entries.find(e => e.id === saleId);
    if (!sale || !sale.items || !sale.items[itemIndex]) return;
    
    const item = sale.items[itemIndex];
    updateItemMutation.mutate({
      saleId,
      itemId: item.id || item.imei || "",
      data: {
        name: data.name,
        model: data.model || undefined,
        color: data.color || undefined,
        imei: data.imei || undefined,
        storage: data.storage || undefined,
        priceDinar: data.priceDinar,
        priceUSD: data.priceUSD,
      },
    });
  }, [entries, updateItemMutation]);

  const deleteEntry = useCallback((id: string) => {
    deleteMutation.mutate(id);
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

  const bulkDelete = useCallback((ids: string[]) => {
    bulkDeleteMutation.mutate(ids);
  }, [bulkDeleteMutation]);

  const getEntryById = useCallback((id: string) => {
    return entries.find(e => e.id === id);
  }, [entries]);

  return {
    entries,
    isLoading,
    addEntry,
    addEntryAsync,
    updateEntry,
    updateItem,
    deleteEntry,
    deleteItem,
    bulkDelete,
    getEntryById,
    totalRevenueDinar,
    totalRevenueUSD,
  };
}
