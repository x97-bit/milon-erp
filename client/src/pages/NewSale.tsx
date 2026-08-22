/**
 * New Sale Page — Standalone page for adding a new sale
 * Accessible from the sidebar as an independent navigation item
 */
import { SalesForm } from "@/components/SalesForm";
import { useSalesStore } from "@/hooks/useSalesStore";
import { useInventoryStore } from "@/hooks/useInventoryStore";
import type { SalesFormData } from "@/types/sales";
import { toast } from "sonner";
import { useLocation } from "wouter";

export default function NewSale() {
  const { addEntry, addEntryAsync } = useSalesStore();
  const { markAsSold } = useInventoryStore();
  const [, setLocation] = useLocation();

  const handleAddEntry = async (data: SalesFormData, inventoryIds: string[]) => {
    try {
      const newEntry = await addEntryAsync(data);
      if (newEntry && inventoryIds.length > 0) {
        inventoryIds.forEach((inventoryId) => {
          markAsSold(inventoryId, newEntry.id);
        });
      }
      const itemCount = inventoryIds.length || 1;
      toast.success(`تم تسجيل ${itemCount} عنصر بنجاح`);
      // Navigate to sales list after successful sale
      setLocation("/dashboard");
    } catch (error) {
      // If addEntryAsync doesn't exist, use sync version
      const newEntry = addEntry(data);
      if (newEntry && inventoryIds.length > 0) {
        inventoryIds.forEach((inventoryId) => {
          markAsSold(inventoryId, newEntry.id);
        });
      }
      const itemCount = inventoryIds.length || 1;
      toast.success(`تم تسجيل ${itemCount} عنصر بنجاح`);
      setLocation("/dashboard");
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">بيع جديد</h1>
        <p className="text-muted-foreground mt-1">تسجيل عملية بيع جديدة</p>
      </div>
      <div className="bg-card border border-border rounded-2xl p-6 shadow-sm">
        <SalesForm onSubmit={handleAddEntry} isOpen={true} onClose={() => setLocation("/dashboard")} />
      </div>
    </div>
  );
}
