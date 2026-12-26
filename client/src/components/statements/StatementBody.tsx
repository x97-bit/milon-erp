import { ClaimSource } from "./ClaimSource";
import React, { useState, useEffect } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "@/lib/trpc";
import type { Card } from "../../../../server/statementDirectory";
import type { FinancialStatement } from "@shared/financialStatement";
import { Report, type ReportData, type Money } from "./Report";
import { previousReportPeriod, reportDocumentKey, reportLabels } from "./reportModel";
import type { StatementActivityResult } from "../../../../server/statementActivity";
import { englishStatementDate, words, type Lang } from "./words";
import { buildCarrierStatement, carrierStatementSignature, CARRIER_STATEMENT_PAGE_SIZE, validCarrierStatement, type CarrierStatement } from "./deliveryStatement";
export type Context = {
  parentKey?: string;
  card: Card;
  lang: Lang;
  compact: boolean;
  dateFrom?: string;
  dateTo?: string;
  period: string;
  comparisonPeriod?: { dateFrom: string; dateTo: string };
};
const opts = {
  retry: false,
  refetchOnMount: "always" as const,
  placeholderData: undefined,
};
const money = (n: number, c: Money) =>
  Number.isFinite(n)
    ? `${n.toLocaleString("en-US", { minimumFractionDigits: c === "USD" ? 2 : 0, maximumFractionDigits: 2 })} ${c}`
    : "—";
function base(p: Context, title: string): ReportData {
  return {
    title,
    identity: [p.card.name, p.card.code].filter(Boolean).join(" · "),
    period: p.period,
    status: "unchecked",
    warnings: [],
    rows: [],
    summary: [],
  };
}
function period(p: Context) {
  return { dateFrom: p.dateFrom, dateTo: p.dateTo };
}
function Pending({
  lang,
  error,
  retry,
}: {
  lang: Lang;
  error: boolean;
  retry: () => unknown;
}) {
  const t = words(lang);
  return (
    <div className="sh-blank" role={error ? "alert" : "status"}>
      {error ? (
        <>
          <p>
            {t(
              "تعذر تأكيد بيانات الكشف. التصدير متوقف.",
              "Statement unavailable. Export disabled.",
              "پشتڕاستکردنەوەی کەشف سەرکەوتوو نەبوو.",
            )}
          </p>
          <button
            type="button"
            className="sh-more"
            onClick={() => void retry()}
          >
            {t("إعادة المحاولة", "Retry", "دووبارە")}
          </button>
        </>
      ) : (
        t("جارٍ تحميل الكشف…", "Loading statement…", "کەشف بار دەکرێت…")
      )}
    </div>
  );
}
function renderData(p: Context, data: ReportData, exportBlocked = false) {
  return (
    <Report key={p.period} data={data} lang={p.lang} compact={p.compact} exportBlocked={exportBlocked} />
  );
}
const currencies = ["IQD", "USD"] as const;
type LedgerRow = {
  date: string;
  type: string;
  description: string;
  referenceId: string;
  currency: Money;
  debit: number;
  credit: number;
  runningBalance: number;
};
function ledger(
  p: Context,
  data: ReportData,
  entries: LedgerRow[],
  totals: Record<Money, { opening: number; closing: number; current: number }>,
  periodTotals?: Record<Money, { increases: number; decreases: number; entryCount: number }>,
) {
  const t = words(p.lang),
    supplier = p.card.kind === "supplier";
  const labels = reportLabels(p.lang);
  data.balanceScope = "period-and-current";
  const types: Record<string, string> = {
    purchase: supplier
      ? t("مشتريات", "Purchase", "کڕین")
      : t("إضافة دين", "Debt added", "زیادکردنی قەرز"),
    payment: t("تسديد", "Payment", "پارەدان"),
    debt_payment: t("تحصيل", "Collection", "وەرگرتن"),
    installment_opened: t("عقد أقساط", "Contract opened", "گرێبەست"),
    installment_payment: t("دفعة قسط", "Instalment paid", "قیستی دراو"),
    return: t("مرتجع", "Return", "گەڕاندنەوە"),
    debt_refund: t("رد دفعة", "Refund", "گەڕاندنەوەی پارە"),
    installment_refund: t("رد قسط", "Contract refund", "گەڕاندنەوەی قیست"),
    payment_reversal: t("عكس دفعة", "Reversal", "هەڵوەشاندنەوە"),
    debt_payment_reversal: t("عكس دفعة", "Reversal", "هەڵوەشاندنەوە"),
  };
  data.rows = entries.map((r) => ({
    date: r.date,
    type: types[r.type] || t("تعديل", "Adjustment", "ڕێکخستن"),
    description: r.description,
    reference: r.referenceId,
    amount: r.debit - r.credit,
    balance: r.runningBalance,
    currency: r.currency,
  }));
  for (const c of currencies) {
    const u = totals[c];
    const by = entries.filter((r) => r.currency === c);
    if (!u.current && !u.opening && !u.closing && !by.length && !periodTotals?.[c].entryCount && entries.length)
      continue;
    const sum = (f: "debit" | "credit") =>
      by.reduce((x, r) => x + Math.round(r[f] * 100), 0) / 100;
    for (const [label, n] of [
      [t("أول الفترة", "Opening", "سەرەتا"), u.opening],
      [t("الزيادات", "Increases", "زیادبوون"), periodTotals?.[c].increases ?? sum("debit")],
      [t("التخفيضات", "Decreases", "کەمبوونەوە"), periodTotals?.[c].decreases ?? sum("credit")],
      [labels.periodClosing, u.closing],
      [labels.currentBalance, u.current],
    ] as const)
      data.summary.push({ label, value: money(n, c) });
  }
  return data;
}
function activeStore(): string | undefined {
  try { return sessionStorage.getItem("currentStoreId") || undefined; } catch { return undefined; }
}
function Customer(p: Context) {
  const { card, lang, compact } = p,
    t = words(lang),
    legacy = card.legacyName !== undefined;
  const [store] = useState(activeStore);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState<{ documents: NonNullable<ReportData["documents"]>; last: number; next: number | null; storeId?: string; incomplete: boolean }>({ documents: [], last: -1, next: null, incomplete: false });
  const [ledgerPages, setLedgerPages] = useState<inferRouterOutputs<AppRouter>["accounting"]["statements"]["customer"][]>([]);
  const ledgerPage = ledgerPages.length;
  const identity = legacy ? { customerName: card.legacyName } : { customerProfileId: card.id };
  const q = trpc.accounting.statements.customer.useQuery(
    {
      ...period(p),
      ...identity,
      page: ledgerPage,
    },
    opts,
  );
  const comparison = trpc.accounting.statements.customer.useQuery(
    { ...identity, ...p.comparisonPeriod, page: 0 },
    { ...opts, enabled: !compact && !!p.comparisonPeriod },
  );
  const refs = trpc.statementActivity.documents.useQuery(
    { customerProfileId: card.id, ...period(p), page, expectedStoreId: store ?? pages.storeId },
    { ...opts, enabled: !legacy && !compact },
  );
  const validRefs = (value: StatementActivityResult | undefined) => !!value && value.customerProfileId === card.id && !!value.paging && value.paging.page === page && !!value.paging.storeId && value.paging.storeId !== "default" && (!store || value.paging.storeId === store) && (!pages.storeId || value.paging.storeId === pages.storeId) && (!activeStore() || activeStore() === value.paging.storeId);
  useEffect(() => {
    const value = refs.data;
    if (compact || legacy || refs.isFetching || refs.isError || !validRefs(value)) return;
    setPages(previous => {
      if (previous.last === page) return previous;
      if (page !== previous.last + 1) return previous;
      const seen = new Set(previous.documents.map(reportDocumentKey));
      let duplicate = false;
      const fresh = value!.documents.filter(doc => {
        const key = reportDocumentKey(doc);
        if (seen.has(key)) { duplicate = true; return false; }
        seen.add(key); return true;
      });
      const documents = [...previous.documents, ...fresh].sort((a, b) => b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind) || b.id.localeCompare(a.id));
      return { documents, last: page, next: value!.paging!.nextPage, storeId: value!.paging!.storeId, incomplete: previous.incomplete || duplicate || value!.evidenceIncomplete !== false };
    });
  }, [refs.data, refs.isFetching, refs.isError, page, compact, legacy, card.id, store, pages.storeId]);
  const a = q.data;
  const expectedIdentity = legacy ? "legacy:" + card.legacyName : "profile:" + card.id;
  const comparing = !compact && !!p.comparisonPeriod;
  const ledgerEntries = [...ledgerPages.flatMap(value => value.entries), ...(a?.entries ?? [])];
  const seenEntries = new Set<string>();
  const duplicate = ledgerEntries.some(value => seenEntries.has(value.id) || !seenEntries.add(value.id));
  const signature = (value: typeof a) => JSON.stringify([value?.totalsByCurrency, value && "periodTotalsByCurrency" in value ? value.periodTotalsByCurrency : null, value?.warnings, value?.auditStatus]);
  const paging = a && "paging" in a ? a.paging : undefined;
  const expectedCount = a && "periodTotalsByCurrency" in a ? a.periodTotalsByCurrency.IQD.entryCount + a.periodTotalsByCurrency.USD.entryCount : undefined;
  const bad =
    q.isError ||
    activeStore() !== store || duplicate ||
    (!!paging && paging.page !== ledgerPage) ||
    (!!paging && paging.nextPage !== null && paging.nextPage !== ledgerPage + 1) ||
    (!!paging && paging.nextPage === null && !paging.incomplete && expectedCount !== undefined && ledgerEntries.length !== expectedCount) ||
    ledgerPages.some(value => signature(value) !== signature(a)) ||
    (!!a && a.statementKey !== expectedIdentity) ||
    (comparing && (comparison.isError || (!!comparison.data && comparison.data.statementKey !== expectedIdentity)));
  if (bad || q.isFetching || !a)
    return <Pending lang={lang} error={bad} retry={() => { if (ledgerPages.length) setLedgerPages([]); else void q.refetch(); if (comparing) void comparison.refetch(); }} />;
  if (comparing && (comparison.isFetching || !comparison.data))
    return <Pending lang={lang} error={false} retry={comparison.refetch} />;
  const data = base(
    p,
    t(
      "ذمم الزبون · الديون والأقساط",
      "Customer · debts & contracts",
      "قەرز و قیستی کڕیار",
    ),
  );
  data.status = a.auditStatus || "unchecked";
  data.warnings = a.warnings.map(
    (w) =>
      `${w.message} · ${w.referenceId} · ${w.amount ? money(w.amount, w.currency) : w.currency}`,
  );
  if (legacy) {
    data.warnings.unshift(
      t(
        "تجميع حسب اسم تاريخي، مو ملف شخص محدد.",
        "Historical name group, not a verified person.",
        "گرووپی ناوی مێژووییە، نەک کەسێکی دیاریکراو.",
      ),
    );
    if (data.status === "matched") data.status = "legacy";
  }
  if (!compact && !legacy) {
    if (refs.isFetching)
      return <Pending lang={lang} error={false} retry={refs.refetch} />;
    if (refs.isError || !validRefs(refs.data))
      return <Pending lang={lang} error retry={refs.refetch} />;
    if (pages.last !== page) return <Pending lang={lang} error={false} retry={refs.refetch} />;
    data.documents = pages.documents;
    data.notes = [
      t(
        "الفواتير والمرتجعات والصيانة مراجع فقط. أثرها المالي يُحتسب من حركات الذمم، ولا تُجمع قيم المستندات مع الرصيد.",
        "Documents are references only. Only ledger entries affect the balance.",
        "بەڵگەکان تەنیا سەرچاوەن و بۆ باڵانس کۆ ناکرێنەوە.",
      ),
      t(
        "المستندات تُقرأ بصفحات مستقلة؛ ليست لقطة واحدة. حمّل الباقي أو ضيّق الفترة، ويظل أي نقص أو تكرار معلناً.",
        "Document pages are separate reads, not one snapshot. Load remaining pages or narrow the period; gaps and duplicates stay flagged.",
        "لاپەڕەکانی بەڵگە خوێندنەوەی جیاوازن، نە یەک وێنە. ماوەکە بار بکە یان ماوە تەسک بکەرەوە؛ کەموکوڕی و دووبارە دیارن.",
      ),
    ];
    if (pages.incomplete || pages.next !== null) {
      if (data.status !== "review") data.status = "incomplete";
      data.warnings.push(
        t(
          "المستندات المتاحة محدودة بالصلاحيات أو عدد النتائج أو اكتمال الروابط. ضيّق الفترة للمراجعة.",
          "Documents limited by access, result caps or link quality. Narrow the period.",
          "بەڵگەکان بە دەسەڵات، بەستەر یان ژمارە سنووردارن.",
        ),
      );
    }
  }
  if (comparing && comparison.data) {
    const prior = comparison.data;
    const priorData = ledger(p, base(p, data.title), prior.entries, prior.totalsByCurrency, "periodTotalsByCurrency" in prior ? prior.periodTotalsByCurrency : undefined);
    data.comparison = {
      period: `${p.comparisonPeriod!.dateFrom} — ${p.comparisonPeriod!.dateTo}`,
      status: legacy && prior.auditStatus === "matched" ? "legacy" : prior.auditStatus || "unchecked",
      warnings: prior.warnings.map(w => `${w.message} · ${w.referenceId} · ${w.amount ? money(w.amount, w.currency) : w.currency}`),
      summary: priorData.summary,
    };
    data.notes = [...(data.notes ?? []), t("المقارنة قراءتان مستقلتان وليست لقطة واحدة. الرصيد الحالي يشمل كل الفترات، ولا تُحسب فروق مالية جديدة.", "Comparison uses independent reads, not one snapshot. Current balances cover all dates; no new financial differences are calculated.", "بەراورد خوێندنەوەی سەربەخۆیە، نە یەک وێنە. باڵانسی ئێستا بۆ هەموو ماوەکانە؛ جیاوازی دارایی نوێ حیساب ناکرێت.")];
  }
  const incompleteLedger = !!paging && (paging.nextPage !== null || paging.incomplete);
  if (incompleteLedger) {
    data.status = "incomplete";
    data.warnings.push(t("حركات الكشف غير مكتملة. الأرصدة ومجاميع الفترة تشمل كل النتائج؛ التصدير متوقف حتى تحميل الباقي.", "Movements incomplete. Balances and period totals cover all results; export blocked until remaining pages load.", "جووڵەکان تەواو نین؛ باڵانس و کۆی ماوە بۆ هەموو ئەنجامەکانە. هەناردە وەستاوە."));
  }
  if (ledgerPages.length) data.notes = [...(data.notes ?? []), t("صفحات الحركات قراءات مستقلة؛ يُرفض الجمع إذا تغيرت المجاميع أو تكررت المعرفات. ليست لقطة ثابتة بين الطلبات.", "Movement pages are independent reads; changed totals or duplicate IDs require restart. Not a cross-request snapshot.", "لاپەڕەکان خوێندنەوەی سەربەخۆن؛ گۆڕانی کۆ یان دووبارەبوونەوە دەستپێکردنەوە دەوێت.")];
  return <>{renderData(p, ledger(p, data, ledgerEntries, a.totalsByCurrency, "periodTotalsByCurrency" in a ? a.periodTotalsByCurrency : undefined), incompleteLedger)}{!compact && paging?.nextPage !== null && paging?.nextPage !== undefined && <div className="sh-dates"><p role="status">{t("حركات محمّلة", "Loaded movements", "جووڵە بارکراوەکان")}: {ledgerEntries.length}</p><button type="button" onClick={() => {
    if (paging.nextPage === ledgerPage + 1) setLedgerPages(previous => previous.length === ledgerPage ? [...previous, a] : previous);
  }}>{t("تحميل الصفحة التالية من الحركات", "Load next movement page", "بارکردنی لاپەڕەی دواتری جووڵە")}</button></div>}{!compact && !legacy && pages.next !== null && <div className="sh-dates"><p role="status">{t("مستندات محمّلة", "Loaded reference documents", "بەڵگە بارکراوەکان")}: {pages.documents.length}</p><button type="button" onClick={() => {
    if (validRefs(refs.data) && pages.next !== null && pages.next === page + 1) setPage(pages.next);
  }}>{t("تحميل الصفحة التالية من المستندات", "Load next document page", "بارکردنی لاپەڕەی دواتری بەڵگە")}</button></div>}</>;
}
function Supplier(p: Context) {
  const { card, lang } = p,
    t = words(lang);
  const [store] = useState(activeStore);
  const [pages, setPages] = useState<inferRouterOutputs<AppRouter>["accounting"]["statements"]["supplier"][]>([]);
  const page = pages.length;
  const q = trpc.accounting.statements.supplier.useQuery(
    { supplierId: card.id, ...period(p), page },
    opts,
  );
  const a = q.data;
  const entries = [...pages.flatMap(value => value.entries), ...(a?.entries ?? [])];
  const seen = new Set<string>();
  const duplicate = entries.some(value => seen.has(value.id) || !seen.add(value.id));
  const signature = (value: typeof a) => JSON.stringify([value?.totalsByCurrency, value && "periodTotalsByCurrency" in value ? value.periodTotalsByCurrency : null, value?.supplier, value?.openingProofId]);
  const paging = a && "paging" in a ? a.paging : undefined;
  const expectedCount = a && "periodTotalsByCurrency" in a ? a.periodTotalsByCurrency.IQD.entryCount + a.periodTotalsByCurrency.USD.entryCount : undefined;
  const bad = q.isError || activeStore() !== store || duplicate || (!!paging && paging.page !== page) ||
    (!!paging && paging.nextPage !== null && paging.nextPage !== page + 1) ||
    (!!paging && paging.nextPage === null && !paging.incomplete && expectedCount !== undefined && entries.length !== expectedCount) ||
    pages.some(value => signature(value) !== signature(a)) || (!!a && a.supplier.id !== card.id);
  if (bad || q.isFetching || !a)
    return <Pending lang={lang} error={bad} retry={() => { if (pages.length) setPages([]); else void q.refetch(); }} />;
  const data = base(p, t("كشف المورد", "Supplier statement", "کەشفی دابینکەر"));
  const totals = "periodTotalsByCurrency" in a ? a.periodTotalsByCurrency : undefined;
  data.summary.push({
    label: t("الكمية المشتراة", "Units purchased", "ژمارەی کڕدراو"),
    value: String(
      totals ? totals.IQD.purchaseQuantity + totals.USD.purchaseQuantity : entries.reduce(
        (n, r) => n + (r.type === "purchase" ? r.quantity : 0),
        0,
      ),
    ),
  });
  for (const c of currencies) {
    const all = entries.filter((r) => r.currency === c);
    if (!all.length && !totals?.[c].entryCount) continue;
    for (const [type, name] of [
      ["purchase", t("المشتريات", "Purchases", "کڕین")],
      ["payment", t("المدفوع", "Paid", "دراو")],
      ["payment_reversal", t("عكس دفعة", "Reversals", "هەڵوەشاندنەوە")],
    ] as const) {
      const amount =
        all
          .filter((r) => r.type === type)
          .reduce((n, r) => n + Math.round((r.debit || r.credit) * 100), 0) /
        100;
      const total = totals ? type === "purchase" ? totals[c].purchases : type === "payment" ? totals[c].payments : totals[c].reversals : amount;
      data.summary.push({ label: name, value: money(total, c) });
    }
  }
  const incomplete = !!paging && (paging.nextPage !== null || paging.incomplete);
  if (incomplete) {
    data.status = "incomplete";
    data.warnings.push(t("حركات الكشف غير مكتملة. المجاميع تشمل كل الفترة؛ التصدير متوقف حتى تحميل الباقي.", "Movements incomplete. Totals cover the full period; export blocked until remaining pages load.", "جووڵەکان تەواو نین؛ کۆ بۆ هەموو ماوەیە. هەناردە وەستاوە."));
  }
  if (pages.length) data.notes = [t("صفحات مستقلة وليست لقطة ثابتة بين الطلبات. تغيّر المجاميع أو تكرار المعرفات يتطلب إعادة التحميل.", "Independent pages, not a cross-request snapshot. Changed totals or duplicate IDs require restart.", "لاپەڕەکان سەربەخۆن؛ گۆڕانی کۆ یان دووبارە دەستپێکردنەوە دەوێت.")];
  return <>{renderData(p, ledger(p, data, entries, a.totalsByCurrency, totals), incomplete)}{!p.compact && paging?.nextPage !== null && paging?.nextPage !== undefined && <div className="sh-dates"><p role="status">{t("حركات محمّلة", "Loaded movements", "جووڵە بارکراوەکان")}: {entries.length}</p><button type="button" onClick={() => {
    if (paging.nextPage === page + 1) setPages(previous => previous.length === page ? [...previous, a] : previous);
  }}>{t("تحميل الصفحة التالية من الحركات", "Load next movement page", "بارکردنی لاپەڕەی دواتری جووڵە")}</button></div>}</>;
}
export function recordReport(
  a: FinancialStatement,
  lang: Lang,
  label: string,
): ReportData {
  const t = words(lang);
  const labels = reportLabels(lang);
  const c = a.currency;
  const title =
    a.kind === "installment"
      ? t("كشف العقد", "Contract statement", "کەشفی گرێبەست")
      : a.direction === "payable"
        ? t("كشف الدين · علينا", "Debt · payable", "قەرز · لەسەر ئێمە")
        : t("كشف الدين · لنا", "Debt · receivable", "قەرز · بۆ ئێمە");
  const summary = (
    [
      [t("أول الفترة", "Opening", "سەرەتا"), a.openingBalance],
      [t("الزيادات", "Increases", "زیادبوون"), a.periodIncreases],
      [t("التخفيضات", "Decreases", "کەمبوونەوە"), a.periodDecreases],
      [labels.periodClosing, a.closingBalance],
      [labels.currentBalance, a.currentBalance],
      [
        t("الإجمالي المسجل", "Registered total", "کۆی تۆمارکراو"),
        a.registeredTotal,
      ],
      [
        t("المدفوع المسجل", "Registered paid", "دراوی تۆمارکراو"),
        a.registeredPaid,
      ],
    ] as const
  ).map(([label, n]) => ({ label, value: money(n, c) }));
  const status = a.warnings.length
    ? a.warnings.every((w) => /غير مؤرخ|غير مفصل/.test(w))
      ? "legacy"
      : "review"
    : "matched";
  return {
    title,
    identity: [a.storeName, a.partyName, a.id].join(" · "),
    period: label,
    status,
    warnings: a.warnings,
    balanceScope: "period-and-current",
    summary,
    notes: a.schedule
      ? [
          `${t("تاريخ بداية العقد", "Contract start date", "بەرواری دەستپێکی گرێبەست")}: ${englishStatementDate(a.schedule.startDate) || labels.unknown}`,
          `${t("عدد الأشهر", "Months", "مانگ")}: ${a.schedule.numberOfMonths} · ${t("القسط الشهري", "Monthly payment", "قیستی مانگانە")}: ${money(a.schedule.monthlyPayment, c)}`,
          `${t("الدفعة المقدمة", "Down payment", "پێشەکی")}: ${money(a.schedule.downPayment, c)}`,
          `${t("موعد القسط القادم", "Next due date", "بەرواری قیستی داهاتوو")}: ${a.schedule.nextPaymentDate ? englishStatementDate(a.schedule.nextPaymentDate) : labels.unknown}`,
          t("بيانات خطة العقد كما وردت من المصدر، وليست حركات إضافية ولا تُجمع مع الأرصدة. موعد القسط القادم حالي وليس إقفال الفترة.", "Contract-plan facts as supplied, not additional movements or amounts to add to balances. Next due date is current, not period closing.", "زانیاری پلانی گرێبەست وەک سەرچاوەکەیە، جووڵەی زیادە نییە و لەگەڵ باڵانس کۆ ناکرێتەوە. بەرواری قیستی داهاتوو هی ئێستایە، نە داخستنی ماوە."),
        ]
      : [],
    rows: a.rows.map((r) => ({
      date: r.date,
      type: r.paymentMethod || r.description,
      description: [r.description, r.notes].filter(Boolean).join(" · "),
      reference: r.reference || r.id,
      currency: c,
      amount: r.increase - r.decrease,
      balance: r.balance,
    })),
  };
}
function RecordView(p: Context) {
  const { card, lang } = p;
  const input = { id: card.id, ...period(p) };
  const debt = trpc.debts.statement.useQuery(input, {
    ...opts,
    enabled: card.kind === "debt",
  });
  const contract = trpc.installments.statement.useQuery(input, {
    ...opts,
    enabled: card.kind === "installment",
  });
  const q = card.kind === "debt" ? debt : contract,
    a = q.data;
  const bad =
    q.isError ||
    (!!a &&
      (a.id !== card.id ||
        a.kind !== card.kind ||
        a.period.dateFrom !== (p.dateFrom ?? null) ||
        a.period.dateTo !== (p.dateTo ?? null)));
  if (bad || q.isFetching || !a)
    return <Pending lang={lang} error={bad} retry={q.refetch} />;
  return <>
    {!a.warnings.length && (a.status === "active" || a.status === "overdue") &&
      <ClaimSource lang={lang} claim={{ kind: a.kind, id: a.id, direction: a.direction,
        currency: a.currency, remaining: a.currentBalance, parentKey: p.parentKey }} />}
    {renderData(p, recordReport(a, lang, p.period))}
  </>;
}
function Delivery(p: Context) {
  const { card, lang } = p, t = words(lang);
  const [store] = useState(activeStore);
  const [pages, setPages] = useState<CarrierStatement[]>([]);
  const page = pages.length + 1;
  const q = trpc.delivery.statement.useQuery(
    { companyId: card.id, from: p.dateFrom, to: p.dateTo, page, limit: CARRIER_STATEMENT_PAGE_SIZE },
    opts,
  );
  const a = q.data;
  const seen = new Set<string>();
  const items = [...pages.flatMap(value => value.items), ...(Array.isArray(a?.items) ? a.items : [])];
  const duplicate = items.some((row, index) => {
    const previous = items[index - 1];
    if (previous && ((previous.date ?? "") > (row.date ?? "") ||
      (previous.date === row.date && previous.eventKey >= row.eventKey))) return true;
    if (seen.has(row.eventKey)) return true;
    seen.add(row.eventKey); return false;
  });
  const bad = q.isError || activeStore() !== store || (!!a && (
    !validCarrierStatement(a, card.id, page, p.dateFrom, p.dateTo) || duplicate ||
    pages.some(value => carrierStatementSignature(value) !== carrierStatementSignature(a))));
  const restart = () => {
    if (pages.length) setPages([]);
    else void q.refetch();
  };
  if (bad || q.isFetching || !a)
    return <Pending lang={lang} error={bad} retry={restart} />;
  const statement = { ...a, items };
  return <>
    {renderData(p, buildCarrierStatement({ ...p, statement, multipleReads: pages.length > 0 }))}
    {!p.compact && a.hasMore && <div className="sh-dates">
      <p role="status">{t("حركات محمّلة", "Loaded movements", "جووڵە بارکراوەکان")}: {items.length}/{a.total}</p>
      <button type="button" onClick={() => setPages(previous => previous.length === page - 1 ? [...previous, a] : previous)}>
        {t("تحميل الصفحة التالية من الحركات", "Load next movement page", "بارکردنی لاپەڕەی دواتری جووڵە")}
      </button>
    </div>}
  </>;
}
function Repair(p: Context) {
  const { card, lang } = p,
    t = words(lang);
  const q = trpc.externalMaintenance.getById.useQuery({ id: card.id }, opts);
  const a = q.data,
    bad = q.isError || (!!a && a.id !== card.id);
  if (bad || q.isFetching || !a)
    return <Pending lang={lang} error={bad} retry={q.refetch} />;
  const data = base(
    p,
    t("كشف الصيانة", "Repair statement", "کەشفی چاککردنەوە"),
  );
  data.summary = [
    { label: t("الجهاز", "Device", "ئامێر"), value: a.deviceModel },
    { label: t("الاستلام", "Received", "وەرگرتن"), value: a.receivedDate },
    { label: t("الحالة", "Status", "دۆخ"), value: a.status },
  ];
  data.notes = [
    t(
      "سجل خدمة فقط. لا يثبت الدفع أو المديونية.",
      "Service record only, not proof of payment or debt.",
      "تۆماری خزمەتگوزارییە، نەک بەڵگەی پارەدان.",
    ),
  ];
  if (a.status === "delivered" && a.chargeAmount != null) {
    data.summary.push({
      label: t("أجور الخدمة", "Service charge", "کرێی خزمەت"),
      value: money(a.chargeAmount, "IQD"),
    });
    data.documents = [
      {
        id: a.id,
        kind: "maintenance",
        date: a.completedDate || "—",
        description: a.deviceModel,
        reference: a.id,
        iqd: a.chargeAmount,
        usd: null,
      },
    ];
  }
  return renderData(p, data);
}
function Staff(p: Context) {
  const { card, lang } = p,
    t = words(lang);
  const input = { employeeId: card.id };
  const q = trpc.hr.payroll.employeeStatement.useQuery(input, opts),
    extra = trpc.statementDirectory.employeeExtras.useQuery(input, opts);
  const a = q.data,
    bad = q.isError || extra.isError || (!!a && a.employee.id !== card.id);
  if (bad || q.isFetching || extra.isFetching || !a || !extra.data)
    return (
      <Pending
        lang={lang}
        error={bad}
        retry={() => {
          void q.refetch();
          void extra.refetch();
        }}
      />
    );
  const data = base(
    p,
    t("كشف الموظف", "Employee statement", "کەشفی فەرمانبەر"),
  );
  for (const c of currencies) {
    const own = a.totalsByCurrency[c];
    const adv = extra.data.advances.filter((x) => x.currency === c);
    if (!adv.length && !own.accrued && !own.paid) continue;
    data.summary.push(
      {
        label: t("صافي الرواتب", "Net payroll", "مووچەی پاک"),
        value: money(own.accrued, c),
      },
      { label: t("المدفوع", "Paid", "دراو"), value: money(own.paid, c) },
      {
        label: t("المتبقي", "Outstanding", "ماوە"),
        value: money(own.outstanding, c),
      },
      {
        label: t("سلف مسجّلة", "Advances recorded", "پێشەکی"),
        value: money(
          adv.reduce((s, r) => s + Number(r.amount), 0),
          c,
        ),
      },
    );
  }
  for (const k of ["reward", "penalty"])
    data.summary.push({
      label:
        k === "reward"
          ? t("مكافآت", "Rewards", "پاداشت")
          : t("خصومات", "Deductions", "لێبڕین"),
      value: money(
        extra.data.rewards.reduce(
          (s, r) => s + (r.type === k ? Number(r.amount) : 0),
          0,
        ),
        "IQD",
      ),
    });
  data.notes = [
    t(
      "السلف والمكافآت والخصومات معلومات مستقلة. لا تُخصم مرة ثانية من صافي الرواتب.",
      "Advances and adjustments are informational, not applied again.",
      "پێشەکی و لێبڕین دووبارە لە مووچە لێ نابڕدرێن.",
    ),
  ];
  data.rows = a.entries.map((r) => ({
    date: String(r.period),
    type: String(r.status),
    description: `${t("الصافي", "Net", "پاک")}: ${money(Number(r.accrued), r.currency as Money)} · ${t("المدفوع", "Paid", "دراو")}: ${money(Number(r.paid), r.currency as Money)}`,
    reference: String(r.paymentReference || r.id),
    amount: Number(r.accrued) - Number(r.paid),
    balance: Number(r.remaining),
    currency: r.currency as Money,
  }));
  return renderData(p, data);
}
export function StatementBody({
  parentKey,
  card,
  lang,
  compact,
}: {
  parentKey?: string;
  card: Card;
  lang: Lang;
  compact: boolean;
}) {
  const [from, fromSet] = useState(""),
    [to, toSet] = useState("");
  const [dateMode, setDateMode] = useState<"range" | "asOf">("range");
  const [compare, setCompare] = useState(false);
  const t = words(lang);
  const enabled = !compact && !["maintenance", "employee"].includes(card.kind);
  const customer = enabled && card.kind === "customer";
  const asOf = customer && dateMode === "asOf";
  const effectiveFrom = asOf ? "" : from;
  const invalid = enabled && !!effectiveFrom && !!to && effectiveFrom > to;
  const range = `${effectiveFrom}/${to}`;
  const [stable, setStable] = useState(range);
  useEffect(() => {
    const timer = setTimeout(() => setStable(range), 220);
    return () => clearTimeout(timer);
  }, [range]);
  function quick(mode: "today" | "week" | "month") {
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Baghdad",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const start = new Date(today + "T00:00:00Z");
    if (mode === "week") start.setUTCDate(start.getUTCDate() - 6);
    if (mode === "month") start.setUTCDate(1);
    const first = start.toISOString().slice(0, 10);
    setDateMode("range");
    fromSet(first);
    toSet(today);
    setStable(`${first}/${today}`);
  }
  const previous = customer && compare && !asOf ? previousReportPeriod(effectiveFrom, to) : undefined;
  const p = {
    parentKey,
    card,
    lang,
    compact,
    dateFrom: (enabled && effectiveFrom) || undefined,
    dateTo: (enabled && to) || undefined,
    comparisonPeriod: previous,
    period:
      enabled && (effectiveFrom || to)
        ? asOf ? `${t("حتى تاريخ", "As of", "تا بەرواری")} ${to}` : `${effectiveFrom || "…"} — ${to || "…"}`
        : t("كل الفترات", "All dates", "هەموو ماوەکان"),
  };
  const Target = {
    customer: Customer,
    supplier: Supplier,
    installment: RecordView,
    debt: RecordView,
    delivery: Delivery,
    maintenance: Repair,
    employee: Staff,
  }[card.kind];
  return (
    <>
      {enabled && (
        <div className="sh-dates">
          {customer && <label>{t("نطاق التاريخ", "Date scope", "سنوری بەروار")}<select value={dateMode} onChange={event => setDateMode(event.target.value as "range" | "asOf")}><option value="range">{t("فترة", "Date range", "ماوە")}</option><option value="asOf">{t("حتى تاريخ", "As of", "تا بەرواری")}</option></select></label>}
          {!asOf && <label>
            {t("من", "From", "لە")}
            <input
              type="date"
              lang="en"
              dir="ltr"
              value={from}
              max={to || "9999-12-31"}
              onChange={(e) => fromSet(e.target.value)}
            />
          </label>}
          <label>
            {asOf ? t("حتى تاريخ", "As of", "تا بەرواری") : t("إلى", "To", "بۆ")}
            <input
              type="date"
              lang="en"
              dir="ltr"
              value={to}
              min={effectiveFrom}
              max="9999-12-31"
              onChange={(e) => toSet(e.target.value)}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              fromSet("");
              toSet("");
              setDateMode("range");
              setCompare(false);
              setStable("/");
            }}
          >
            {t("كل الفترات", "All dates", "هەموو ماوەکان")}
          </button>
          <button type="button" onClick={() => quick("today")}>
            {t("اليوم", "Today", "ئەمڕۆ")}
          </button>
          <button type="button" onClick={() => quick("week")}>
            {t("آخر ٧ أيام", "Last 7 days", "٧ ڕۆژی ڕابردوو")}
          </button>
          <button type="button" onClick={() => quick("month")}>
            {t("هذا الشهر", "This month", "ئەم مانگە")}
          </button>
          {customer && <label><span>{t("مقارنة بالفترة السابقة المساوية", "Compare equal preceding period", "بەراورد بە ماوەی پێشووی یەکسان")}</span><input type="checkbox" checked={compare && !asOf} disabled={asOf} onChange={event => setCompare(event.target.checked)} /></label>}
        </div>
      )}
      {customer && <p className="sh-note">{t("حتى تاريخ يستخدم رصيد إقفال الكشف، وليس الرصيد الحالي لكل الفترات. للمقارنة اختر بداية ونهاية؛ تُقرأ الفترة السابقة مستقلة دون إعادة حساب الأرصدة.", "As of uses statement closing, not the all-time current balance. Comparison requires both dates and reads the preceding period independently without recalculating balances.", "تا بەروار باڵانسی کۆتایی کەشفە، نە باڵانسی ئێستای هەموو ماوەکان. بۆ بەراورد هەردوو بەروار هەڵبژێرە؛ ماوەی پێشوو سەربەخۆ دەخوێنرێتەوە.")}</p>}
      {customer && compare && !asOf && !previous && !invalid && <p role="status" className="sh-note">{t("اختر تاريخَي البداية والنهاية لتفعيل المقارنة.", "Choose both dates to enable comparison.", "بۆ چالاککردنی بەراورد هەردوو بەروار هەڵبژێرە.")}</p>}
      {invalid ? (
        <p role="alert" className="sh-note">
          {t(
            "تاريخ البداية بعد نهاية الفترة",
            "Start is after end",
            "سەرەتا دوای کۆتاییە",
          )}
        </p>
      ) : stable !== range ? (
        <Pending lang={lang} error={false} retry={() => {}} />
      ) : (
        <Target {...p} key={`${card.kind}:${card.id}:${p.period}:${previous ? previous.dateFrom + previous.dateTo : ""}`} />
      )}
    </>
  );
}
