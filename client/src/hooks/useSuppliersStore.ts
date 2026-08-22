/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Suppliers Store Hook with database persistence via tRPC
 */

import { useCallback, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { Supplier, NewSupplier } from "@/types/inventory";

export function useSuppliersStore() {
  const utils = trpc.useUtils();
  
  // Get current user from localStorage - use authOpenId for consistency
  const currentUser = sessionStorage.getItem("authOpenId") || "admin-openid-001";
  
  // Fetch suppliers from database
  const { data: suppliersData, isLoading } = trpc.suppliers.list.useQuery();
  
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
    createMutation.mutate({
      name: data.name,
      phone: data.phone,
      email: data.email,
      address: data.address,
      notes: data.notes,
    });
    return { id: "pending" } as Supplier;
  }, [createMutation, currentUser]);

  const updateSupplier = useCallback((id: string, data: Partial<NewSupplier>) => {
    updateMutation.mutate({
      id,
      data: {
        name: data.name,
        phone: data.phone,
        email: data.email,
        address: data.address,
        notes: data.notes,
      },
    });
  }, [updateMutation]);

  const deleteSupplier = useCallback((id: string) => {
    deleteMutation.mutate(id);
  }, [deleteMutation]);

  const getSupplierById = useCallback(
    (id: string) => suppliers.find((s) => s.id === id),
    [suppliers]
  );

  return {
    suppliers,
    isLoading,
    addSupplier,
    updateSupplier,
    deleteSupplier,
    getSupplierById,
  };
}
