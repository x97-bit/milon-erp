import {
  downloadConsolidatedAccountingPdf,
  downloadConsolidatedAccountingExcel,
} from "@/utils/accountingReportExports";
import { useEffect, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import type { Dispatch, SetStateAction } from "react";
import type { useAccountingData } from "./useAccountingData";

export function useAccountingActions({
  text,
  setShowAddExpense,
  setEditingExpense,
  setClosingNotes,
  setExportingFormat,
  exportDateRange,
  exportDateRangeError,
  localizedExportDateRangeError,
  consolidatedExport,
}: {
  text: (ar: string, en: string) => string;
  setShowAddExpense: Dispatch<SetStateAction<boolean>>;
  setEditingExpense: Dispatch<SetStateAction<any>>;
  setClosingNotes: Dispatch<SetStateAction<string>>;
  setExportingFormat: Dispatch<SetStateAction<"pdf" | "excel" | null>>;
  exportDateRange: { startDate: string; endDate: string };
  exportDateRangeError: string | null;
  localizedExportDateRangeError: string | null;
  consolidatedExport: ReturnType<
    typeof useAccountingData
  >["consolidatedExport"];
}) {
  // Mutations
  const utils = trpc.useUtils();
  const createExpense = trpc.accounting.expenses.create.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setShowAddExpense(false);
      toast.success(
        text("تم إضافة المصروف بنجاح", "Expense added successfully")
      );
    },
  });
  const updateExpense = trpc.accounting.expenses.update.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      setEditingExpense(null);
      toast.success(
        text("تم تحديث المصروف بنجاح", "Expense updated successfully")
      );
    },
  });
  const deleteExpense = trpc.accounting.expenses.delete.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.expenses.list.invalidate();
      utils.accounting.overview.invalidate();
      toast.success(text("تم حذف المصروف", "Expense deleted"));
    },
  });
  const closeAccountingPeriod = trpc.accounting.periods.close.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: result => {
      utils.accounting.periods.list.invalidate();
      utils.accounting.overview.invalidate();
      utils.accounting.reports.period.invalidate();
      toast.success(
        text("تم إقفال الفترة المحاسبية", "Accounting period closed"),
        { description: result.reconciliation }
      );
      setClosingNotes("");
    },
  });
  const reopenAccountingPeriod = trpc.accounting.periods.reopen.useMutation({
    onError: error => toast.error(error.message),
    onSuccess: () => {
      utils.accounting.periods.list.invalidate();
      toast.success(
        text(
          "تمت إعادة فتح الفترة مع تسجيل السبب",
          "Period reopened with the reason recorded"
        )
      );
    },
  });

  const exportBusy = useRef(false);
  const exportKey = `${exportDateRange.startDate}/${exportDateRange.endDate}`;
  const liveExportKey = useRef(exportKey);
  useEffect(() => {
    liveExportKey.current = exportKey;
    return () => {
      liveExportKey.current = "";
    };
  }, [exportKey]);
  const handleConsolidatedExport = async (format: "pdf" | "excel") => {
    if (exportBusy.current) return;
    const checkRange = () => {
      if (liveExportKey.current !== exportKey)
        throw new Error("ACCOUNTING_EXPORT_SCOPE_CHANGED");
    };
    if (exportDateRangeError) {
      toast.error(localizedExportDateRangeError);
      return;
    }
    exportBusy.current = true;
    setExportingFormat(format);
    toast.info(
      format === "pdf"
        ? text(
            "جارٍ تجهيز تقرير PDF المجمّع...",
            "Preparing consolidated PDF\u2026"
          )
        : text(
            "جارٍ تجهيز ملف Excel المجمّع...",
            "Preparing consolidated Excel\u2026"
          )
    );
    try {
      const result = await consolidatedExport.refetch();
      if (result.error || !result.data)
        throw result.error || new Error("ACCOUNTING_EXPORT_EMPTY_RESPONSE");
      checkRange();
      if (
        result.data.period.startDate !== exportDateRange.startDate ||
        result.data.period.endDate !== exportDateRange.endDate
      )
        throw new Error("ACCOUNTING_EXPORT_RANGE_MISMATCH");
      if (format === "pdf")
        await downloadConsolidatedAccountingPdf(result.data, checkRange);
      else await downloadConsolidatedAccountingExcel(result.data, checkRange);
      toast.success(
        format === "pdf"
          ? text("تم تنزيل تقرير PDF المجمّع", "Consolidated PDF downloaded")
          : text("تم تنزيل ملف Excel المجمّع", "Consolidated Excel downloaded")
      );
    } catch (error) {
      console.error("Consolidated accounting export failed", error);
      toast.error(
        text(
          "تعذر تجهيز التقرير المجمّع. لم تتغير أي بيانات؛ أعد المحاولة.",
          "Unable to prepare the consolidated report. No data changed; please retry."
        )
      );
    } finally {
      exportBusy.current = false;
      setExportingFormat(null);
    }
  };

  return {
    createExpense,
    updateExpense,
    deleteExpense,
    closeAccountingPeriod,
    reopenAccountingPeriod,
    handleConsolidatedExport,
  };
}
