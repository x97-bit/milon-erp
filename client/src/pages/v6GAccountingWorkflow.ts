import { useRef, useState } from "react";
import { toast } from "sonner";
import { usePermissions } from "@/hooks/usePermissions";
import { useV4containerAccountingScope } from "@/hooks/v4containerAccountingScope";
import { useAccountingData } from "@/components/accounting/useAccountingData";
import { useAccountingActions } from "@/components/accounting/useAccountingActions";
import { useExpenseReversal } from "@/components/accounting/useExpenseReversal";
import type { AccountingExportPeriod } from "@/utils/accountingReportExports";
import { ownAccountingMutation } from "./v6GAccountingCommands";

/** Live page orchestration, not a second financial policy. Existing source queries,
 * confirmation forms, reversal history and export routines remain authoritative.
 */
export function useV6GAccountingWorkflow(initialExportPeriod: AccountingExportPeriod, text: (ar: string, en: string) => string) {
  const { canView, canManage, isAdmin, isLoading: permissionLoading, isError: permissionError } = usePermissions();
  const canManageExpenses = !permissionLoading && !permissionError && canView("accounting") && canManage("accounting");
  const canManagePeriods = canManageExpenses && isAdmin;
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpense, setEditingExpense] = useState<any>(null);
  const scope = useV4containerAccountingScope({ initialExportPeriod, permissionLoading, permissionError, canView, text });
  const { activeTab, overviewPeriod, today, customStartDate, customEndDate, sectionInvalid, exportDateRange, exportDateRangeError, localizedExportDateRangeError, setClosingNotes, setExportingFormat } = scope;
  const data = useAccountingData({ activeTab, overviewPeriod, today, customStartDate, customEndDate, sectionInvalid, exportDateRange });
  const managementReason = permissionLoading
    ? text("جارٍ التحقق من الصلاحيات", "Checking permissions")
    : permissionError
      ? text("تعذر التحقق من الصلاحيات؛ إجراءات الإدارة متوقفة.", "Permissions could not be verified; management actions are unavailable.")
      : !canManageExpenses
        ? text("عرض فقط: إدارة المصروفات تتطلب صلاحية عرض وإدارة المحاسبة.", "Read only: expenses require accounting view and management grants.")
        : "";
  const actions = useAccountingActions({ text, setShowAddExpense, setEditingExpense, setClosingNotes, setExportingFormat, exportDateRange, exportDateRangeError, localizedExportDateRangeError, consolidatedExport: data.consolidatedExport });
  // Retained callbacks must not keep old grants after role/loading/error changes.
  const grants = useRef({ expenses: canManageExpenses, periods: canManagePeriods });
  grants.current = { expenses: canManageExpenses, periods: canManagePeriods };
  const denied = () => new Error(text("تعذر تأكيد صلاحية إدارة المحاسبة؛ لم يتم إرسال العملية.", "Accounting management permission could not be confirmed; the operation was not submitted."));
  const ownExpense = <M extends typeof actions.createExpense | typeof actions.updateExpense | typeof actions.deleteExpense>(mutation: M) =>
    ownAccountingMutation(mutation, () => grants.current.expenses, denied, error => toast.error(error.message));
  const ownPeriod = <M extends typeof actions.closeAccountingPeriod | typeof actions.reopenAccountingPeriod>(mutation: M) =>
    ownAccountingMutation(mutation, () => grants.current.periods, denied, error => toast.error(error.message));
  const reverseExpense = useExpenseReversal(text);
  return {
    ...scope, ...data, ...actions,
    createExpense: ownExpense(actions.createExpense),
    updateExpense: ownExpense(actions.updateExpense),
    deleteExpense: ownExpense(actions.deleteExpense),
    closeAccountingPeriod: ownPeriod(actions.closeAccountingPeriod),
    reopenAccountingPeriod: ownPeriod(actions.reopenAccountingPeriod),
    canView, canManageExpenses, canManagePeriods, managementReason,
    showAddExpense, setShowAddExpense, editingExpense, setEditingExpense, reverseExpense,
  };
}
