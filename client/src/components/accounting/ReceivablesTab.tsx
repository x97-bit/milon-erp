import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import {
  AlertTriangle,
  CalendarClock,
  CircleDollarSign,
  Truck,
} from "lucide-react";
import { CounterPanel } from "@/components/counter/CounterPage";
import { OperationalEmptyState } from "@/components/OperationalEmptyState";

const formatDinar = (amount: number) =>
  `${(amount || 0).toLocaleString("en-US")} IQD`;
const formatUSD = (amount: number) =>
  `$${(amount || 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const formatBalance = (amount: number, currency?: string | null) =>
  (currency || "IQD").toUpperCase() === "USD"
    ? formatUSD(amount)
    : formatDinar(amount);
const overdueOf = (aging: Record<string, number> | undefined) =>
  (aging?.overdue_1_30 || 0) +
  (aging?.overdue_31_60 || 0) +
  (aging?.overdue_61_90 || 0) +
  (aging?.overdue_90_plus || 0);
/** USD balances are shown on their own line and never added to IQD totals. */
function UsdLine({ amount }: { amount?: number }) {
  if (!amount) return null;
  return (
    <p
      className="mt-0.5 text-sm font-semibold text-[var(--milon-ink)]"
      dir="ltr"
    >
      {formatUSD(amount)} USD
    </p>
  );
}

const AGING_BUCKETS = [
  {
    key: "current",
    label: "ضمن الموعد",
    english: "Current",
    tone: "text-[var(--milon-success)]",
  },
  {
    key: "overdue_1_30",
    label: "متأخر 1–30 يوم",
    english: "Overdue 1–30 days",
    tone: "text-[var(--milon-warning)]",
  },
  {
    key: "overdue_31_60",
    label: "متأخر 31–60 يوم",
    english: "Overdue 31–60 days",
    tone: "text-[var(--milon-warning)]",
  },
  {
    key: "overdue_61_90",
    label: "متأخر 61–90 يوم",
    english: "Overdue 61–90 days",
    tone: "text-[var(--milon-danger)]",
  },
  {
    key: "overdue_90_plus",
    label: "متأخر أكثر من 90 يوم",
    english: "Overdue more than 90 days",
    tone: "text-[var(--milon-danger)]",
  },
  {
    key: "undated",
    label: "دون موعد استحقاق",
    english: "No due date",
    tone: "text-[var(--milon-muted)]",
  },
] as const;

export function ReceivablesTab({
  report,
  isLoading,
}: {
  report: any;
  isLoading: boolean;
}) {
  const { text } = useWorkspaceLanguage();
  if (isLoading) {
    return (
      <div role="status" aria-live="polite" aria-busy="true">
        <span className="sr-only">
          {text("جارٍ تحميل الذمم", "Loading receivables")}
        </span>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="h-28 animate-pulse rounded-xl bg-muted"
            />
          ))}
        </div>
      </div>
    );
  }
  if (!report) {
    return (
      <OperationalEmptyState
        icon={CircleDollarSign}
        title={text("لا توجد بيانات ذمم مفتوحة", "No open receivables data")}
        description={text(
          "لا توجد ديون أو أقساط أو أرصدة توصيل مفتوحة لعرضها. يمكنك مراجعة دفاتر الديون والأقساط؛ فترة التصدير لا تغيّر هذه الأرصدة.",
          "No open debts, installments or delivery balances are available. Review the debt and installment registers; the export period does not change these balances."
        )}
        primaryAction={{
          href: "/debts",
          label: text("مراجعة الديون", "Review debts"),
        }}
        secondaryAction={{
          href: "/installments",
          label: text("مراجعة الأقساط", "Review installments"),
        }}
      />
    );
  }
  const priorities = report.collectionPriority || [];

  return (
    <div className="pearl-09 pearl-09-receivables min-w-0 space-y-5">
      <p className="text-sm text-[var(--milon-muted)]">
        {text(
          "الذمم والتوصيل مسارات مستقلة. تُعرض IQD وUSD كلٌّ على سطره دون جمع أو تحويل.",
          "Receivables and delivery are separate paths. IQD and USD stay on separate lines without aggregation or conversion."
        )}
      </p>
      <section
        className="grid grid-cols-1 gap-4 md:grid-cols-3"
        aria-label={text("ملخص الذمم", "Receivables summary")}
      >
        <CounterPanel
          title={text("إجمالي الذمم", "Total receivables")}
          actions={
            <CircleDollarSign
              className="h-5 w-5 text-[var(--milon-ink)]"
              aria-hidden="true"
            />
          }
        >
          <p className="counter-num text-xl font-bold" dir="ltr">
            {formatDinar(report.grandTotal)}
          </p>
          <UsdLine amount={report.grandTotalUSD} />
        </CounterPanel>
        <CounterPanel
          title={text("المتأخرات", "Overdue balances")}
          actions={
            <AlertTriangle
              className="h-5 w-5 text-[var(--milon-warning)]"
              aria-hidden="true"
            />
          }
        >
          <p
            className="counter-num text-xl font-bold text-[var(--milon-warning)]"
            dir="ltr"
          >
            {formatDinar(overdueOf(report.aging))}
          </p>
          <UsdLine amount={overdueOf(report.agingUSD)} />
        </CounterPanel>
        <CounterPanel
          title={text("لدى شركات التوصيل", "Held by delivery companies")}
          actions={
            <Truck
              className="h-5 w-5 text-[var(--milon-ink)]"
              aria-hidden="true"
            />
          }
        >
          <p className="counter-num text-xl font-bold" dir="ltr">
            {formatDinar(report.delivery?.total)}
          </p>
        </CounterPanel>
      </section>
      <CounterPanel
        title={text("تقادم الذمم", "Receivables aging")}
        actions={
          <CalendarClock
            className="h-5 w-5 text-[var(--milon-muted)]"
            aria-hidden="true"
          />
        }
      >
        <p className="mb-4 text-sm text-[var(--milon-muted)]">
          {text(
            "يصنّف الدين والقسط حسب تاريخ الاستحقاق، ولا يعامل رصيد التوصيل كذمة عميل.",
            "Debts and installments are grouped by due date. Delivery balances are not treated as customer receivables."
          )}
        </p>
        <div className="pearl-09-aging">
          {AGING_BUCKETS.map(bucket => (
            <div key={bucket.key} className={bucket.tone}>
              <p className="text-sm font-semibold">
                {text(bucket.label, bucket.english)}
              </p>
              <p className="counter-num mt-1 text-base font-bold" dir="ltr">
                {formatDinar(report.aging?.[bucket.key] || 0)}
              </p>
              <UsdLine amount={report.agingUSD?.[bucket.key]} />
            </div>
          ))}
        </div>
      </CounterPanel>
      <CounterPanel title={text("أولوية التحصيل", "Collection priority")}>
        <p className="mb-4 text-sm text-[var(--milon-muted)]">
          {text(
            "تتناوب العملتان في القائمة. نرتب كل عملة حسب أيام التأخر ثم الرصيد المتبقي.",
            "Currencies alternate. Within each currency, accounts are sorted by days overdue, then by remaining balance."
          )}
        </p>
        {priorities.length === 0 ? (
          <div
            role="status"
            className="p-8 text-center text-sm text-[var(--milon-muted)]"
          >
            {text(
              "لا توجد ديون أو أقساط مفتوحة تحتاج متابعة الآن.",
              "No open debts or installments need follow-up now."
            )}
          </div>
        ) : (
          <>
            <p
              id="accounting-receivables-scroll-help"
              className="milon-v8-muted mb-2 text-sm"
            >
              {text(
                "مرّر الجدول أفقياً لرؤية جميع الأعمدة على الشاشات الضيقة.",
                "Scroll the table horizontally to see all columns on narrow screens."
              )}
            </p>
            <div
              className="counter-table-wrap milon-v8-scroll"
              role="region"
              tabIndex={0}
              aria-label={text(
                "جدول أولوية التحصيل",
                "Collection priority table"
              )}
              aria-describedby="accounting-receivables-scroll-help"
            >
              <table className="w-full min-w-[650px] text-base">
                <caption className="sr-only">
                  {text(
                    "ديون وأقساط مفتوحة مرتبة للمتابعة، مع فصل العملة لكل رصيد.",
                    "Open debts and installments ordered for follow-up, with each balance shown in its own currency."
                  )}
                </caption>
                <thead className="bg-[var(--milon-header)] text-[var(--milon-muted)]">
                  <tr>
                    {[
                      ["العميل", "Customer"],
                      ["النوع", "Type"],
                      ["الموعد", "Due date"],
                      ["التأخر", "Overdue"],
                      ["الرصيد", "Balance"],
                    ].map(([ar, en]) => (
                      <th
                        key={en}
                        scope="col"
                        className="p-3 text-start font-semibold"
                      >
                        {text(ar, en)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {priorities.map((item: any) => (
                    <tr
                      key={`${item.type}-${item.id}`}
                      className="border-t border-[var(--milon-line)]"
                    >
                      <td className="max-w-[18rem] break-words p-3 font-semibold">
                        <bdi dir="auto">{item.customer}</bdi>
                      </td>
                      <td className="p-3">
                        {item.type === "debt"
                          ? text("دين", "Debt")
                          : text("قسط", "Installment")}
                      </td>
                      <td className="p-3 text-[var(--milon-muted)]">
                        <bdi dir="ltr">
                          {item.dueDate || item.nextPayment || "—"}
                        </bdi>
                      </td>
                      <td
                        className={`p-3 font-semibold ${item.daysOverdue > 0 ? "text-[var(--milon-danger)]" : "text-[var(--milon-success)]"}`}
                      >
                        {item.daysOverdue > 0 ? (
                          <>
                            <bdi dir="ltr">{item.daysOverdue}</bdi>{" "}
                            {text("يوم", "days")}
                          </>
                        ) : (
                          text("ضمن الموعد", "Current")
                        )}
                      </td>
                      <td className="p-3 text-end font-semibold">
                        <bdi dir="ltr">
                          {formatBalance(item.remaining, item.currency)}
                        </bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CounterPanel>
    </div>
  );
}
