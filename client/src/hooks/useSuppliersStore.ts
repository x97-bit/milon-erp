/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Suppliers Store Hook with database persistence via tRPC
 */

import { useCallback, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Supplier, NewSupplier } from "@/types/inventory";

export function useSuppliersStore() {
  const utils = trpc.useUtils();
  
  // Fetch suppliers from database
  const { data: suppliersData, isLoading, isFetching, isError, refetch } = trpc.suppliers.list.useQuery();
  
  // Transform database data to match frontend types
  const suppliers: Supplier[] = useMemo(() => {
    if (!suppliersData) return [];
    
    return suppliersData.map((supplier) => ({
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone || undefined,
      email: supplier.email || undefined,
      address: supplier.address || undefined,
      notes: supplier.notes || undefined,
      preferredCurrency: supplier.preferredCurrency === "IQD" ? "IQD" : "USD",
      createdAt: supplier.createdAt?.toISOString() || new Date().toISOString(),
    }));
  }, [suppliersData]);

  // Mutations
  const createMutation = trpc.suppliers.create.useMutation({
    onSuccess: () => utils.suppliers.list.invalidate(),
  });
  
  const updateMutation = trpc.suppliers.update.useMutation({
    onSuccess: () => utils.suppliers.list.invalidate(),
  });
  
  const deleteMutation = trpc.suppliers.delete.useMutation({
    onSuccess: () => utils.suppliers.list.invalidate(),
  });

  const addSupplier = useCallback((data: NewSupplier) => {
    return createMutation.mutateAsync({
      name: data.name,
      phone: data.phone,
      email: data.email,
      address: data.address,
      notes: data.notes,
      preferredCurrency: data.preferredCurrency,
    });
  }, [createMutation]);

  const updateSupplier = useCallback((id: string, data: Partial<NewSupplier>) => {
    return updateMutation.mutateAsync({
      id,
      data: {
        name: data.name,
        phone: data.phone,
        email: data.email,
        address: data.address,
        notes: data.notes,
        preferredCurrency: data.preferredCurrency,
      },
    });
  }, [updateMutation]);

  // Resolves only after the server accepts the delete; a supplier with history or a balance is refused with the real reason.
  const deleteSupplier = useCallback((id: string) => deleteMutation.mutateAsync(id), [deleteMutation]);

  const getSupplierById = useCallback(
    (id: string) => suppliers.find((s) => s.id === id),
    [suppliers]
  );

  return {
    suppliers,
    isLoading,
    isFetching,
    isError,
    refetch,
    isSaving: createMutation.isPending || updateMutation.isPending,
    addSupplier,
    updateSupplier,
    deleteSupplier,
    getSupplierById,
  };
}
