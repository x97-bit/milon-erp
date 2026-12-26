import { useWorkspaceLanguage } from "@/contexts/WorkspaceLocale";
import { OperationalQueryState } from "@/components/OperationalQueryState";
import { isCanonicalBusinessDate } from "@shared/businessDate";

type ReportPath = "accounting.overview" | "accounting.reports.period" | "accounting.profitAndLoss";
type ReportEvidence = {
  itemBreakdown?: {
    totals?: { invoiceCount?: number; legacyCount?: number; returnsCount?: number; invoiceRevenueUSD?: number; refundsUSD?: number };
    diagnostics?: { invoicesWithoutItems?: number; missingReturnItems?: number; legacyMissingCosts?: number; excludedLegacyRows?: number; unclassifiedLines?: number };
  };
  diagnostics?: { maintenanceMissingCosts?: number };
};
const safeCodes = new Set(["BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN", "NOT_FOUND", "TIMEOUT", "INTERNAL_SERVER_ERROR", "PRECONDITION_FAILED", "TOO_MANY_REQUESTS"]);
const count = (value?: number) => Number.isFinite(value) ? Math.max(0, Math.trunc(value!)) : 0;

/** Never render error.message, SQL, stack, identifiers or arbitrary server data. */
export function AccountingReportFailure({ path, startDate, endDate, error, onRetry, retrying = false }: {
  path: ReportPath; startDate?: string; endDate?: string;
  error?: { data?: { code?: unknown } | null } | null; onRetry?: () => void; retrying?: boolean;
}) {
  const { locale } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : locale === "en" ? en : ar;
  const code = typeof error?.data?.code === "string" && safeCodes.has(error.data.code) ? error.data.code : "REPORT_UNAVAILABLE";
  const safeRange = startDate && endDate && isCanonicalBusinessDate(startDate) && isCanonicalBusinessDate(endDate)
    ? ` · ${startDate} — ${endDate}` : "";
  return <section data-accounting-report-failure={path} className="space-y-3">
    <OperationalQueryState kind="error"
      title={copy("تعذر تأكيد بيانات التقرير", "Report data could not be confirmed", "نەتوانرا داتای ڕاپۆرت پشتڕاست بکرێتەوە")}
      description={copy("البيانات غير متاحة، وليست صفراً. لم تتغير أي بيانات؛ أعد المحاولة قبل اعتماد الأرقام.", "Data is unavailable, not zero. No data changed; retry before relying on these figures.", "داتا بەردەست نییە، نەک سفر. هیچ داتایەک نەگۆڕاوە؛ پێش پشتبەستن بە ژمارەکان دووبارە هەوڵ بدەوە.")}
      onRetry={retrying ? undefined : onRetry} />
    <p role="note" className="text-sm text-muted-foreground">
      {copy("تشخيص آمن للدعم: ", "Safe support diagnostic: ", "زانیاریی سەلامەت بۆ پشتگیری: ")}
      <bdi dir="ltr">{path} · {code}{safeRange}</bdi>
    </p>
  </section>;
}

/** Source coverage only; do not infer historical costs or convert currencies. */
export function AccountingReportDiagnostics({ report }: { report: ReportEvidence }) {
  const { locale } = useWorkspaceLanguage();
  const copy = (ar: string, en: string, ckb: string) => locale === "ckb" ? ckb : locale === "en" ? en : ar;
  const totals = report.itemBreakdown?.totals;
  const diagnostics = report.itemBreakdown?.diagnostics;
  if (!totals || !diagnostics) return null;
  const missingLines = count(diagnostics.invoicesWithoutItems) + count(diagnostics.missingReturnItems);
  const missingCosts = count(diagnostics.legacyMissingCosts) + count(report.diagnostics?.maintenanceMissingCosts);
  return <aside data-accounting-report-diagnostics className="space-y-2 border border-border bg-muted/20 p-3 text-sm text-muted-foreground">
    <p>{copy("تغطية التقرير: فواتير مرحلة / إكسسوارات قديمة مستقلة / مرتجعات مكتملة: ", "Report coverage: posted invoices / standalone legacy accessories / completed returns: ", "داپۆشینی ڕاپۆرت: پسووڵەی تۆمارکراو / ئەکسسواراتی کۆنی سەربەخۆ / گەڕاندنەوەی تەواوکراو: ")}
      <bdi dir="ltr">{count(totals.invoiceCount)} / {count(totals.legacyCount)} / {count(totals.returnsCount)}</bdi>
    </p>
    <p>{copy("الأساس: تاريخ البيع والمرتجع وإكمال الصيانة؛ الإجماليات بالدينار. رواتب الدولار منفصلة ولا تُحوّل.", "Basis: sale, return and maintenance completion dates; totals are IQD. USD payroll stays separate, without conversion.", "بنەما: بەرواری فرۆشتن، گەڕاندنەوە و تەواوبوونی چاککردنەوە؛ کۆکان بە دینارن. مووچەی دۆلار جیاوازە و ناگۆڕدرێت.")}</p>
    {(missingLines > 0 || missingCosts > 0) && <p role="note" className="font-semibold text-amber-800">
      {copy("التكلفة غير مكتملة؛ لا تعتمد الإجمالي كربح نهائي. تفاصيل أصناف مفقودة / سجلات بتكلفة غير موثقة: ", "Costs are incomplete; do not treat the total as final profit. Missing item details / records with undocumented costs: ", "تێچوو تەواو نییە؛ کۆکە وەک قازانجی کۆتایی مەژمێرە. وردەکاریی ونبووی بەرهەم / تۆماری بێ تێچووی بەڵگەدار: ")}
      <bdi dir="ltr">{missingLines} / {missingCosts}</bdi>
    </p>}
    {count(totals.legacyCount) > 0 && <p>{copy("تكلفة الإكسسوارات القديمة من سعر الشراء المخزن حالياً وليست لقطة تاريخية ثابتة.", "Legacy accessory cost uses the stored inventory purchase price, not an immutable historical cost snapshot.", "تێچووی ئەکسسواراتی کۆن بە نرخی کڕینی تۆمارکراوی کۆگایە، نەک بەهای مێژوویی جێگیر.")}</p>}
    {count(diagnostics.excludedLegacyRows) > 0 && <p>{copy("سجلات قديمة مستبعدة بدليل ارتباط فاتورة لتجنب التكرار: ", "Legacy rows excluded by invoice-link evidence to avoid duplicates: ", "تۆماری کۆنی لابراو بە بەڵگەی بەستەری پسووڵە بۆ دووبارە نەبوونەوە: ")}<bdi dir="ltr">{count(diagnostics.excludedLegacyRows)}</bdi></p>}
    <p>{copy("الفواتير / المرتجعات بالدولار (منفصلة؛ بلا تحويل): ", "Invoice / refund USD amounts (separate; no conversion): ", "بڕی پسووڵە / گەڕاندنەوە بە دۆلار (جیاواز؛ بێ گۆڕینی دراو): ")}<bdi dir="ltr">{Number.isFinite(totals.invoiceRevenueUSD) ? totals.invoiceRevenueUSD : "—"} / {Number.isFinite(totals.refundsUSD) ? totals.refundsUSD : "—"} USD</bdi></p>
  </aside>;
}
