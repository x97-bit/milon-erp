import * as React from "react";
import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { DEBT_AGING_BUCKETS, summarizeDebtAging, type DebtAgingBucket, type DebtAgingRow, type DebtAgingTotals } from "./DebtAgingModel";

export function debtAgingCopy(locale: string | undefined, ar: string, en: string, ckb: string): string {
  return locale === "ckb" ? ckb : locale === "en" ? en : ar;
}
export function debtAgingLabel(bucket: DebtAgingBucket, locale?: string): string {
  const labels: Record<DebtAgingBucket, [string, string, string]> = {
    no_due: ["بلا موعد استحقاق", "No due date", "بێ بەرواری شایستەبوون"],
    not_due: ["لم يستحق بعد", "Not yet due", "هێشتا شایستە نەبووە"],
    today: ["يستحق اليوم", "Due today", "ئەمڕۆ شایستەیە"],
    "1_7": ["متأخر ١–٧ أيام", "1–7 days overdue", "١–٧ ڕۆژ دواخراو"],
    "8_30": ["متأخر ٨–٣٠ يوماً", "8–30 days overdue", "٨–٣٠ ڕۆژ دواخراو"],
    "31_60": ["متأخر ٣١–٦٠ يوماً", "31–60 days overdue", "٣١–٦٠ ڕۆژ دواخراو"],
    "61_90": ["متأخر ٦١–٩٠ يوماً", "61–90 days overdue", "٦١–٩٠ ڕۆژ دواخراو"],
    over_90: ["متأخر أكثر من ٩٠ يوماً", "Over 90 days overdue", "زیاتر لە ٩٠ ڕۆژ دواخراو"],
    paid: ["مسدد", "Settled", "دراوەتەوە"],
  };
  return debtAgingCopy(locale, ...labels[bucket]);
}

function Amounts({ totals, paid = false }: { totals: DebtAgingTotals; paid?: boolean }) {
  const iqd = paid ? totals.paidIQD : totals.remainingIQD;
  const usd = paid ? totals.paidUSD : totals.remainingUSD;
  return <span className="counter-num flex flex-col whitespace-nowrap"><bdi dir="ltr">{iqd.toLocaleString("en-US", { maximumFractionDigits: 2 })} IQD</bdi><bdi dir="ltr">{usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD</bdi></span>;
}

export function DebtAgingReport({ rows, today, busy = false }: { rows: DebtAgingRow[]; today: string; busy?: boolean }) {
  const { locale } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => debtAgingCopy(locale, ar, en, ckb);
  const report = React.useMemo(() => summarizeDebtAging(rows, today), [rows, today]);
  return <details className="border-t border-[var(--counter-grid)] pt-3" data-testid="debt-aging-report" aria-busy={busy}>
    <summary className="min-h-11 cursor-pointer text-sm font-semibold text-[var(--milon-ink)]">
      {copy("تقرير أعمار الديون · النتائج الحالية", "Debt aging · current results", "ڕاپۆرتی تەمەنی قەرز · ئەنجامەکانی ئێستا")} <span className="counter-num">({report.total.count})</span>
    </summary>
    <p className="milon-v8-muted mb-3 text-xs">
      {copy("حتى يوم بغداد", "As of Baghdad business date", "تا بەرواری کاری بەغدا")}: <bdi dir="ltr">{today}</bdi>. {copy("الأرصدة الحالية للحسابات المطابقة، وليست أرصدة تاريخية. المسدد هو المبلغ المسجل على الحساب، وليس دفعات الفترة. الموعد الغائب أو غير الصحيح ضمن بلا موعد.", "Current balances of matching accounts, not historical balances. Paid is the recorded account aggregate, not payments during the date range. Missing or invalid due dates are grouped as no due date.", "باڵانسی ئێستای هەژمارە گونجاوەکانە، نەک باڵانسی مێژوویی. بڕی دراوەتەوە کۆی تۆمارکراوی هەژمارە، نەک پارەدانەکانی ماوەکە. بەرواری نەبوو یان نادروست لە بێ بەروار دادەنرێت.")}
    </p>
    <div className="overflow-x-auto">
      <table className="w-full text-start text-xs">
        <caption className="sr-only">{copy("المتبقي والمسدد حسب الاتجاه والعملة", "Outstanding and paid by direction and currency", "ماوە و دراوەتەوە بەپێی ئاراستە و دراو")}</caption>
        <thead><tr className="border-b border-[var(--counter-grid)]">
          <th scope="col" className="p-2 text-start">{copy("الفئة / السجلات", "Bucket / accounts", "پۆل / هەژمارەکان")}</th>
          <th scope="col" className="p-2 text-start">{copy("لنا · متبقي", "To us · outstanding", "بۆ ئێمە · ماوە")}</th>
          <th scope="col" className="p-2 text-start">{copy("علينا · متبقي", "By us · outstanding", "لەسەر ئێمە · ماوە")}</th>
          <th scope="col" className="p-2 text-start">{copy("لنا · محصّل مسجل", "To us · recorded paid", "بۆ ئێمە · دراوەتەوەی تۆمارکراو")}</th>
          <th scope="col" className="p-2 text-start">{copy("علينا · مسدد مسجل", "By us · recorded paid", "لەسەر ئێمە · دراوەتەوەی تۆمارکراو")}</th>
        </tr></thead>
        <tbody>{[...DEBT_AGING_BUCKETS, "total" as const].map(key => {
          const totals = key === "total" ? report.total : report.buckets[key];
          return <tr key={key} data-aging-bucket={key} className={`border-b border-[var(--counter-grid)] ${key === "total" ? "font-semibold bg-[var(--milon-hover)]" : ""}`}>
            <th scope="row" className="p-2 text-start">{key === "total" ? copy("مجموع النتائج", "Results total", "کۆی ئەنجامەکان") : debtAgingLabel(key, locale)} <span className="counter-num">({totals.count})</span></th>
            <td className="p-2"><Amounts totals={totals.receivable} /></td><td className="p-2"><Amounts totals={totals.payable} /></td>
            <td className="p-2"><Amounts totals={totals.receivable} paid /></td><td className="p-2"><Amounts totals={totals.payable} paid /></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {rows.length === 0 && <p role="status" className="milon-v8-muted mt-2 text-sm">{copy("لا توجد حسابات مطابقة للفلاتر", "No accounts match the filters", "هیچ هەژمارێک لەگەڵ پاڵاوتنەکان ناگونجێت")}</p>}
    {report.unsupportedCurrencies > 0 && <p role="status" className="mt-2 text-xs">{copy("عملات غير مدعومة مستبعدة من المجاميع", "Unsupported currencies excluded from totals", "دراوی پشتگیری نەکراو لە کۆکان دەرکراوە")}: {report.unsupportedCurrencies}</p>}
  </details>;
}

/** Independent localization for new controls; existing page copy is unchanged. */
export function useDebtAgingLocale() {
  const { locale } = useWorkspaceLanguage();
  return { label: (bucket: DebtAgingBucket) => debtAgingLabel(bucket, locale), copy: (ar: string, en: string, ckb: string) => debtAgingCopy(locale, ar, en, ckb) };
}
