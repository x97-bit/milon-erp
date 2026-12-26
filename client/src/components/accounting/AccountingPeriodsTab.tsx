import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { CounterPanel } from "@/components/counter/CounterPage";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LockKeyhole, CheckCircle2, RotateCcw } from "lucide-react";
import type { useAccountingData } from "./useAccountingData";
import type { useAccountingActions } from "./useAccountingActions";
import type { useAccountingPeriodForm } from "./useAccountingPeriodForm";

type Props = ReturnType<typeof useAccountingPeriodForm> &
  Pick<
    ReturnType<typeof useAccountingActions>,
    "closeAccountingPeriod" | "reopenAccountingPeriod"
  > &
  Pick<
    ReturnType<typeof useAccountingData>,
    "accountingPeriods" | "activeQueryLoading"
  > & { canManagePeriods: boolean; managementReason: string };

export function AccountingPeriodsTab({
  canManagePeriods,
  managementReason,
  periodStart,
  setPeriodStart,
  periodEnd,
  setPeriodEnd,
  closingNotes,
  setClosingNotes,
  closeAccountingPeriod,
  reopenAccountingPeriod,
  activeQueryLoading,
  accountingPeriods,
}: Props) {
  const { text } = useWorkspaceLanguage();
  return (
    <section
      className="pearl-09-period-grid"
      aria-label={text("إقفال الفترة", "Period close")}
    >
      {canManagePeriods ? (
        <CounterPanel
          title={text("إقفال فترة محاسبية", "Close an accounting period")}
          className="pearl-09-period-task"
        >
          <div className="flex items-start gap-3">
            <LockKeyhole
              className="mt-0.5 h-5 w-5 text-[var(--milon-warning)]"
              aria-hidden="true"
            />
            <div>
              <p className="text-sm leading-6 text-[var(--milon-muted)]">
                {text(
                  "إقفال الفترة مستقل عن إغلاق القاصة اليومية وحفظ المصروف. يمنع الإقفال تسجيل المبيعات والشراء والدفعات والتحصيلات النقدية الجديدة ضمن المدة. لا تعيد فتح الفترة إلا بسبب موثق.",
                  "Period close is separate from daily cash-register close and saving expenses. Closing blocks new sales, purchases, payments and cash collections within the period. Reopen only with a documented reason."
                )}
              </p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div>
              <label
                htmlFor="accounting-period-start"
                className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
              >
                {text("من تاريخ", "From date")}
              </label>
              <Input
                id="accounting-period-start"
                name="accounting-period-start"
                type="date"
                value={periodStart}
                onChange={event => setPeriodStart(event.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="accounting-period-end"
                className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
              >
                {text("إلى تاريخ", "To date")}
              </label>
              <Input
                id="accounting-period-end"
                name="accounting-period-end"
                type="date"
                value={periodEnd}
                onChange={event => setPeriodEnd(event.target.value)}
              />
            </div>
            <div>
              <label
                htmlFor="accounting-period-notes"
                className="mb-1.5 block text-sm font-bold text-[var(--milon-ink)]"
              >
                {text("ملاحظة الإقفال", "Closing note")}
              </label>
              <Input
                id="accounting-period-notes"
                name="accounting-period-notes"
                value={closingNotes}
                onChange={event => setClosingNotes(event.target.value)}
                placeholder={text(
                  "مثال: إقفال شهر آب بعد تسوية القاصة",
                  "For example: close August after cash-register reconciliation"
                )}
              />
            </div>
          </div>
          <Button
            className="counter-action-primary mt-4"
            disabled={
              closeAccountingPeriod.isPending || !periodStart || !periodEnd
            }
            onClick={() =>
              closeAccountingPeriod.mutate({
                periodStart,
                periodEnd,
                closingNotes: closingNotes || undefined,
              })
            }
          >
            <CheckCircle2 className="me-2 h-4 w-4" />
            {closeAccountingPeriod.isPending
              ? text("جارٍ الإقفال...", "Closing period\u2026")
              : text("تسوية وإقفال الفترة", "Reconcile and close period")}
          </Button>
          {(closeAccountingPeriod.isPending || !periodStart || !periodEnd) && (
            <p role="status" className="mt-2 text-sm text-muted-foreground">
              {closeAccountingPeriod.isPending
                ? text(
                    "جارٍ تأكيد الإقفال من الخادم؛ لا تكرر الإجراء.",
                    "Waiting for server confirmation; do not repeat the close action."
                  )
                : text(
                    "حدد تاريخ البداية والنهاية لتفعيل الإقفال.",
                    "Choose start and end dates to enable closing."
                  )}
            </p>
          )}
        </CounterPanel>
      ) : (
        <CounterPanel>
          <p className="text-sm leading-6 text-muted-foreground">
            {managementReason && (
              <span className="block mb-2">{managementReason}</span>
            )}
            {text(
              "إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط. يمكنك مراجعة الفترات المسجلة دون تغييرها.",
              "Only the owner or administration can close and reopen periods. You can review recorded periods without changing them."
            )}
          </p>
        </CounterPanel>
      )}

      <CounterPanel
        title={text("الفترات المسجلة", "Recorded periods")}
        className="p-0"
      >
        {activeQueryLoading ? (
          <div className="p-6 text-sm text-muted-foreground">
            {text("جارٍ تحميل الفترات...", "Loading periods…")}
          </div>
        ) : accountingPeriods.data?.length ? (
          <div className="divide-y divide-[var(--counter-grid)]">
            {accountingPeriods.data.map(item => (
              <div
                key={item.id}
                className="flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between"
              >
                <div>
                  <div className="counter-num font-bold">
                    {item.periodStart} — {item.periodEnd}
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
                    {item.closingNotes ||
                      text("لا توجد ملاحظات تسوية", "No reconciliation notes")}
                  </p>
                </div>
                {item.status === "closed" && (
                  <span className="counter-status border border-[var(--milon-line)] text-[var(--milon-warning)]">
                    {text("مقفلة", "Closed")}
                  </span>
                )}
                {item.status === "closed" ? (
                  canManagePeriods ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={reopenAccountingPeriod.isPending}
                      title={
                        reopenAccountingPeriod.isPending
                          ? text(
                              "جارٍ تأكيد إعادة الفتح",
                              "Confirming reopening"
                            )
                          : undefined
                      }
                      onClick={() => {
                        const reason = window.prompt(
                          text(
                            "سبب إعادة فتح الفترة:",
                            "Reason for reopening the period:"
                          )
                        );
                        if (reason?.trim())
                          reopenAccountingPeriod.mutate({
                            id: item.id,
                            reason: reason.trim(),
                          });
                      }}
                      className="counter-action-secondary"
                    >
                      <RotateCcw className="me-2 h-4 w-4" />
                      {text("إعادة فتح بسبب", "Reopen with reason")}
                    </Button>
                  ) : null
                ) : (
                  <span className="counter-status border border-[var(--milon-success)] bg-[var(--milon-header)] text-[var(--milon-success)]">
                    {text("مفتوحة", "Open")}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="p-6 text-sm text-muted-foreground">
            {text(
              "لا توجد فترات مقفلة أو مفتوحة مسجلة بعد.",
              "No closed or reopened periods have been recorded yet."
            )}
          </div>
        )}
      </CounterPanel>
    </section>
  );
}
