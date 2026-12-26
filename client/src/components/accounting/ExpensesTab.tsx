import type { useExpenseReversal } from "./useExpenseReversal";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Receipt, Calendar, Plus, Trash2, Edit, Wallet } from "lucide-react";
import { toast } from "sonner";
import { CounterPanel, CounterToolbar } from "@/components/counter/CounterPage";
import { CATEGORY_LABELS, CATEGORY_EN, formatDinar } from "./accountingModel";

export function ExpensesTab({
  expenses,
  isLoading,
  canManageExpenses,
  managementReason,
  isDeleting,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onAdd,
  onEdit,
  onDelete,
  reverse,
}: {
  expenses: any;
  isLoading: boolean;
  canManageExpenses: boolean;
  managementReason: string;
  isDeleting: boolean;
  startDate: string;
  endDate: string;
  onStartDateChange: (d: string) => void;
  onEndDateChange: (d: string) => void;
  onAdd: () => void;
  onEdit: (expense: any) => void;
  onDelete: (id: string) => void;
  reverse: Pick<ReturnType<typeof useExpenseReversal>, "isPending" | "mutate">;
}) {
  const { text } = useWorkspaceLanguage();
  const totalExpenses = useMemo(() => {
    if (!expenses?.items) return 0;
    return expenses.items.reduce(
      (sum: number, e: any) => sum + (e.amountDinar || 0),
      0
    );
  }, [expenses]);

  return (
    <div className="space-y-4">
      <CounterToolbar
        label={text("تصفية المصروفات وإجراءاتها", "Filter and manage expenses")}
        className="justify-between"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Calendar
            className="h-4 w-4 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <Input
            type="date"
            value={startDate}
            aria-label={text("تاريخ بداية المصروفات", "Expense start date")}
            onChange={e => onStartDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
          <span
            className="font-bold text-[var(--counter-muted)]"
            aria-hidden="true"
          >
            —
          </span>
          <Input
            type="date"
            value={endDate}
            aria-label={text("تاريخ نهاية المصروفات", "Expense end date")}
            onChange={e => onEndDateChange(e.target.value)}
            className="w-[150px] bg-card"
          />
        </div>
        {canManageExpenses && (
          <Button
            onClick={onAdd}
            className="counter-action-primary w-full sm:w-auto"
          >
            <Plus className="me-2 h-4 w-4" />
            {text("إضافة مصروف", "Add expense")}
          </Button>
        )}
      </CounterToolbar>

      {managementReason && (
        <p role="note" className="pearl-09-readonly">
          {managementReason}
        </p>
      )}
      <CounterPanel
        title={text("إجمالي المصروفات المعروضة", "Total displayed expenses")}
        actions={
          <Wallet
            className="h-5 w-5 text-[var(--milon-ink)]"
            aria-hidden="true"
          />
        }
      >
        <p className="counter-num text-2xl font-bold tracking-tight text-foreground">
          <bdi dir="ltr">{isLoading ? "—" : formatDinar(totalExpenses)}</bdi>
        </p>
        {!isLoading && expenses?.items && (
          <p className="milon-v8-muted mt-2 text-sm">
            {text("عدد العناصر المعروضة: ", "Displayed items: ")}
            <bdi dir="ltr">{expenses.items.length}</bdi>
            {expenses.items.length >= 100 && (
              <span className="block mt-1">
                {text(
                  "بلغت القائمة حد الطلب (100 عنصر)؛ هذا المجموع للعناصر المعروضة فقط، وقد لا يشمل الفترة كاملة.",
                  "The list reached the request limit (100 items); this total covers displayed items only and may not cover the entire period."
                )}
              </span>
            )}
          </p>
        )}
      </CounterPanel>

      {isLoading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <div
              key={i}
              className="h-20 animate-pulse border border-[var(--counter-line)] bg-[var(--counter-panel)]"
            />
          ))}
        </div>
      ) : expenses?.items?.length === 0 ? (
        <CounterPanel className="py-8 text-center">
          <Receipt
            className="mx-auto mb-3 h-10 w-10 text-[var(--counter-muted)]"
            aria-hidden="true"
          />
          <p className="text-muted-foreground">
            {text(
              "لا توجد مصروفات في هذه الفترة",
              "No expenses in this period"
            )}
          </p>
        </CounterPanel>
      ) : (
        <div className="counter-table-wrap">
          <div
            className="pearl-09-expense-list"
            role="table"
            aria-label={text("قائمة المصروفات", "Expense register")}
          >
            <div
              role="row"
              className="pearl-09-expense-head grid grid-cols-[44px_minmax(240px,1fr)_130px_160px_112px] items-center gap-4 border-b border-[var(--counter-line)] bg-[var(--counter-bar)] px-4 py-3 text-sm font-extrabold text-[var(--milon-ink)]"
            >
              <div role="columnheader">
                <span className="sr-only">{text("النوع", "Type")}</span>
              </div>
              <div role="columnheader">
                {text("التصنيف / الوصف", "Category / description")}
              </div>
              <div role="columnheader" className="text-end">
                {text("التاريخ", "Date")}
              </div>
              <div role="columnheader" className="text-end">
                {text("المبلغ (IQD)", "Amount (IQD)")}
              </div>
              <div role="columnheader" className="text-center">
                {text("إجراءات", "Actions")}
              </div>
            </div>
            {expenses?.items?.map((expense: any) => (
              <div
                key={expense.id}
                role="row"
                className="pearl-09-expense-row grid grid-cols-[44px_minmax(240px,1fr)_130px_160px_112px] items-center gap-4 border-b border-[var(--counter-grid)] bg-[var(--milon-surface)] px-4 py-3 transition-colors last:border-b-0 hover:bg-[var(--counter-hover)]"
              >
                <div
                  role="cell"
                  className="flex h-10 w-10 items-center justify-center border border-[var(--counter-grid)] bg-[var(--counter-bar)]"
                >
                  <Receipt
                    className="h-5 w-5 text-[var(--counter-muted)]"
                    aria-hidden="true"
                  />
                </div>
                <div role="cell" className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[0.9375rem] font-bold text-[var(--milon-ink)]">
                      {text(
                        CATEGORY_LABELS[expense.category] || expense.category,
                        CATEGORY_EN[expense.category] || expense.category
                      )}
                    </span>
                    {expense.description && (
                      <span className="break-words text-sm text-[var(--counter-muted)]">
                        — {expense.description}
                      </span>
                    )}
                  </div>
                </div>
                <div
                  role="cell"
                  className="counter-num text-end text-sm text-[var(--counter-muted)]"
                >
                  {expense.expenseDate}
                </div>
                <div
                  role="cell"
                  className="counter-num text-end text-[0.9375rem] font-bold text-[var(--milon-ink)]"
                >
                  <bdi dir="ltr">{formatDinar(expense.amountDinar)}</bdi>
                </div>
                {canManageExpenses ? (
                  <div
                    role="cell"
                    className="flex items-center justify-center gap-1"
                  >
                    {expense.postingState === "posted" ? (
                      <>
                        {(expense.amountDinar > 0 ||
                          Number(expense.amountUSD) > 0) &&
                        ["cash", "transfer", "card"].includes(
                          expense.paymentMethod
                        ) ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={reverse.isPending || isDeleting}
                            onClick={() => {
                              const reason = window
                                .prompt(
                                  text(
                                    "سبب عكس المصروف (خمسة أحرف على الأقل)",
                                    "Reason for reversing this expense (5+ characters)"
                                  )
                                )
                                ?.trim();
                              if (!reason) return;
                              if (reason.length < 5 || reason.length > 500) {
                                toast.error(
                                  text(
                                    "اكتب سبباً من 5 إلى 500 حرف",
                                    "Use 5–500 characters"
                                  )
                                );
                                return;
                              }
                              if (
                                window.confirm(
                                  text(
                                    "هل استُردّ المبلغ كاملاً فعلاً بنفس وسيلة الدفع؟ سيُسجل العكس اليوم دون حذف الأصل.",
                                    "Was the full amount actually refunded via the original channel? This posts a reversal today and retains the original."
                                  )
                                )
                              )
                                reverse.mutate({
                                  id: expense.id,
                                  reason,
                                  refundConfirmed: true,
                                });
                            }}
                          >
                            {text("عكس المصروف", "Reverse expense")}
                          </Button>
                        ) : (
                          <span>{text("راجع المصدر", "See source")}</span>
                        )}
                      </>
                    ) : (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isDeleting}
                          onClick={() => onEdit(expense)}
                          aria-label={text("تعديل المصروف", "Edit expense")}
                          className="h-11 w-11 p-0 text-[var(--counter-muted)] hover:bg-[var(--counter-selected)] hover:text-[var(--milon-ink)]"
                        >
                          <Edit className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            if (
                              confirm(
                                text(
                                  "هل تريد حذف هذا المصروف؟",
                                  "Delete this expense?"
                                )
                              )
                            ) {
                              onDelete(expense.id);
                            }
                          }}
                          disabled={isDeleting}
                          title={
                            isDeleting
                              ? text("جارٍ تأكيد الحذف", "Confirming deletion")
                              : undefined
                          }
                          aria-label={text("حذف المصروف", "Delete expense")}
                          className="h-11 w-11 p-0 text-[var(--counter-muted)] hover:bg-[var(--milon-header)] hover:text-[var(--milon-danger)]"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </>
                    )}
                  </div>
                ) : (
                  <div
                    role="cell"
                    className="text-center text-xs text-muted-foreground"
                  >
                    {text("عرض فقط", "Read only")}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
