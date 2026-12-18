import { useDisplayCopy } from "@/lib/displayCopy";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
/**
 * New Sale Page — the full-screen cashier counter (Milon Counter).
 * Accessible from the launcher as an independent navigation item.
 *
 * After a sale is recorded the screen stays open with a fresh invoice, so the
 * seller can serve the next customer; the success dialog offers printing.
 */
import { SalesForm, type SaleSubmitResult } from "@/components/SalesForm";
import { useSalesStore } from "@/hooks/useSalesStore";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import type { SalesFormData } from "@/types/sales";
import { toast } from "sonner";
import { useWorkspaceBack } from "@/contexts/WorkspaceBackMotion";
import { useLocation } from "wouter";

export default function NewSale() {
  const uiCopy = useDisplayCopy();
  const { text } = useWorkspaceLanguage();
  const { addEntryAsync } = useSalesStore();
  const { settings: businessSettings } = useBusinessSettings();
  const { leave } = useWorkspaceBack();
  const [, setLocation] = useLocation();

  const handleAddEntry = async (data: SalesFormData, _inventoryIds: string[]): Promise<SaleSubmitResult> => {
    const newEntry = await addEntryAsync(data);
    // false keeps the cart: the error toast already explains why it failed.
    if (!newEntry) return false;
    const unitCount = (data.items || []).reduce((sum, item) => sum + (item.quantity || 1), 0);
    toast.success(newEntry.invoiceNumber ? text(uiCopy`تم تسجيل الفاتورة ${newEntry.invoiceNumber} (${unitCount} وحدة)`, `Invoice ${newEntry.invoiceNumber} recorded (${unitCount} units)`) : text(uiCopy`تم تسجيل بيع ${unitCount} وحدة بنجاح`, `Sale of ${unitCount} units recorded successfully`));
    const created = newEntry as typeof newEntry & { totalPriceDinar?: number | null; paidNowDinar?: number | null; remainingDinar?: number | null; linkedDebtId?: string | null };
    return {
      id: newEntry.id,
      invoiceNumber: newEntry.invoiceNumber,
      loyaltyPointsEarned: newEntry.loyaltyPointsEarned,
      totalPriceDinar: typeof created.totalPriceDinar === "number" ? created.totalPriceDinar : null,
      paidNowDinar: typeof created.paidNowDinar === "number" ? created.paidNowDinar : null,
      remainingDinar: typeof created.remainingDinar === "number" ? created.remainingDinar : null,
      linkedDebtId: created.linkedDebtId ?? null,
    };
  };

  return <SalesForm storeNumber={businessSettings?.storeNumber || ""} onSubmit={handleAddEntry} isOpen={true} onClose={() => leave(() => setLocation("/dashboard"))} />;
}
