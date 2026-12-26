import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

/** Owns expense-reversal posting; the register presentation does not load or submit. */
export function useExpenseReversal(text: (ar: string, en: string) => string) {
  const expenseUtils = trpc.useUtils();
  const reverse = trpc.accounting.expenses.reverse.useMutation({
    onSuccess: () => {
      void expenseUtils.accounting.invalidate();
      toast.success(
        text(
          "سُجّل العكس وبقي الأصل محفوظاً",
          "Reversal posted. Original preserved."
        )
      );
    },
    onError: error => toast.error(error.message),
  });
  return reverse;
}
