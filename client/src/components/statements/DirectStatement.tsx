import { useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import type {
  DirectChannel,
  DirectKind,
  DirectRow,
  DirectWarning,
} from "../../../../server/directStatements";
import {
  downloadReportCsv,
  downloadReportExcel,
  printReport,
} from "./reportExports";
import { formatReportMoney, type ReportData } from "./reportModel";
import { words, type Lang } from "./words";
import "./direct.css";

const todayBaghdad = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Baghdad",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export type DirectAudienceFilter = DirectRow["audience"] | "all";
export function DirectStatement({
  lang,
  audienceFilter,
  onAudienceChange,
}: {
  lang: Lang;
  audienceFilter?: DirectAudienceFilter;
  onAudienceChange?: (audience: DirectAudienceFilter) => void;
}) {
  const t = words(lang),
    id = useId();
  const [dates, setDates] = useState(() => {
    const to = todayBaghdad();
    return { dateFrom: `${to.slice(0, 8)}01`, dateTo: to };
  });
  const [draft, setDraft] = useState(dates);
  const [kind, setKind] = useState<DirectKind | "all">("all");
  const [localAudience, setAudience] = useState<DirectAudienceFilter>("all");
  const audience = audienceFilter ?? localAudience;
  const [payment, setPayment] = useState<DirectChannel | "all">("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(25);
  const [busy, setBusy] = useState(false),
    [exportError, setExportError] = useState("");
  useEffect(() => {
    setPage(1);
    setExportError("");
  }, [audience]);
  const query = trpc.directStatements.report.useQuery(dates, {
    retry: false,
    refetchOnMount: "always",
    placeholderData: undefined,
  });
  const data = query.data;
  const title = t(
    "كشف النشاط المباشر",
    "Direct activity statement",
    "کەشفی چالاکی ڕاستەوخۆ",
  );
  const kinds: Record<DirectKind, string> = {
    sale: t("بيع مباشر", "Direct sale", "فرۆشتنی ڕاستەوخۆ"),
    return: t("مرتجع مكتمل", "Completed return", "گەڕاندنەوەی تەواو"),
    exchange: t("فرق استبدال", "Exchange difference", "جیاوازی گۆڕینەوە"),
    repair: t("أجر صيانة", "Repair charge", "کرێی چاککردنەوە"),
    delivery: t("فاتورة توصيل", "Delivery invoice", "پسووڵەی گەیاندن"),
  };
  const channels: Record<DirectChannel, string> = {
    cash: t("نقدي", "Cash", "نەخت"),
    electronic: t("إلكتروني", "Electronic", "ئەلیکترۆنی"),
    uncollected: t("ليس تحصيلاً", "Not a receipt", "پارە وەرنەگیراوە"),
    unknown: t("غير مثبت", "Not evidenced", "نەسەلمێنراو"),
  };
  const audiences = {
    guest: t("زائر موثّق", "Proven walk-in", "میوانی سەلمێنراو"),
    registered: t("عميل مسجّل", "Registered customer", "کڕیاری تۆمارکراو"),
  };
  const warnings: Record<DirectWarning, string> = {
    sourceDenied: t(
      "بعض الأقسام محجوبة بالصلاحيات أو غير مفعّلة؛ الصافي ليس إجمالي نشاط المتجر.",
      "Some sections are unavailable by permission or deployment; net is not the store's entire activity.",
      "هەندێک بەش بە مۆڵەت یان چالاککردن بەردەست نییە؛ پوختە کۆی چالاکی فرۆشگا نییە.",
    ),
    ambiguousExcluded: t(
      "استُبعدت سجلات بلا إثبات هوية واضح أو قناة دفع معروفة؛ غياب ملف العميل لا يثبت أنه زائر.",
      "Records without clear identity/payment evidence were excluded; a missing customer profile does not prove a walk-in.",
      "تۆمارە بێ ناسنامە یان شێوازی پارەدانی ڕوون لابران؛ نەبوونی پڕۆفایل میوان ناسەلمێنێت.",
    ),
    usdExcluded: t(
      "استُبعدت سجلات الدولار أو العملة غير المثبتة؛ لا تحويل ولا ادعاء تحصيل USD.",
      "USD / unverified-currency records were excluded; no conversion or USD receipt is claimed.",
      "تۆمارەکانی دۆلار یان دراوی نەسەلمێنراو لابران؛ هیچ گۆڕینەوە یان وەرگرتنی USD بانگەشە ناکرێت.",
    ),
    invalidExcluded: t(
      "استُبعدت بيانات ناقصة أو غير صالحة أو مكررة. الأرقام تغطي السجلات المقبولة فقط.",
      "Incomplete, invalid or duplicate data was excluded. Figures cover accepted records only.",
      "داتای ناتەواو، نادروست یان دووبارە لابرا. ژمارەکان تەنها تۆمارە پەسەندکراوەکان دەگرنەوە.",
    ),
    revisionUnavailable: t(
      "استُبعدت فواتير معدّلة لا يمكن مطابقة أصلها مع كل الاستبدالات وبنودها؛ لا يُعاد احتساب SE كبيع جديد.",
      "Revised invoices whose original cannot reconcile to full exchange/item history were excluded; SE is never counted as a new sale.",
      "پسووڵە گۆڕاوەکانی نەگونجاو لەگەڵ مێژووی گۆڕینەوە لابران؛ SE وەک فرۆشتنی نوێ حیساب ناکرێت.",
    ),
  };
  const note = t(
    "الصافي = البيع الأصلي المدفوع بالكامل − المرتجعات المكتملة + فرق الاستبدال، كل حركة في يومها بتوقيت بغداد. الصيانة والتوصيل والمرتجعات المموّلة معلومات منفصلة ولا تدخل في صافي البيع المباشر. لا ديون ولا أرصدة ولا تحصيل توصيل مفترض.",
    "Net = original fully paid sales − completed returns + exchange differences, each on its Baghdad business day. Repairs, delivery and financed-sale changes are separate and excluded from direct net. No debt balances or assumed delivery receipts.",
    "پوختە = فرۆشتنی سەرەتایی پارەدراوی تەواو − گەڕاندنەوەی تەواو + جیاوازی گۆڕینەوە، هەر مامەڵەیەک لە ڕۆژی خۆی بە کاتی بەغدا. چاککردنەوە، گەیاندن و گۆڕینی فرۆشتنی قەرز لە پوختەی ڕاستەوخۆدا نین. هیچ باڵانسی قەرز یان پارەی گریمانەکراوی گەیاندن نییە.",
  );
  const filtered = useMemo(
    () =>
      (data?.rows ?? []).filter(
        (row) =>
          (kind === "all" || row.kind === kind) &&
          (audience === "all" || row.audience === audience) &&
          (payment === "all" || row.channel === payment) &&
          (!search.trim() ||
            [
              row.reference,
              row.originalReference,
              row.id,
              row.identity,
              row.seller,
            ]
              .join(" ")
              .normalize("NFKC")
              .toLocaleLowerCase()
              .includes(search.trim().normalize("NFKC").toLocaleLowerCase())),
      ),
    [data, kind, audience, payment, search],
  );
  const sum = (rows: DirectRow[]) => rows.reduce((n, row) => n + row.amount, 0);
  const direct = filtered.filter((row) => row.affectsDirectNet);
  const sales = direct.filter((row) => row.kind === "sale"),
    returns = direct.filter((row) => row.kind === "return"),
    exchanges = direct.filter((row) => row.kind === "exchange");
  const cash = direct.filter((row) => row.channel === "cash"),
    electronic = direct.filter((row) => row.channel === "electronic");
  const repairs = filtered.filter((row) => row.kind === "repair"),
    deliveries = filtered.filter((row) => row.kind === "delivery");
  const metricData = [
    {
      label: t(
        "صافي البيع المباشر",
        "Direct sales net",
        "پوختەی فرۆشتنی ڕاستەوخۆ",
      ),
      amount: sum(direct),
      count: direct.length,
      accent: true,
    },
    {
      label: t("البيع الأصلي", "Original sales", "فرۆشتنی سەرەتایی"),
      amount: sum(sales),
      count: sales.length,
    },
    {
      label: t("المرتجعات المباشرة", "Direct returns", "گەڕاندنەوەی ڕاستەوخۆ"),
      amount: sum(returns),
      count: returns.length,
    },
    {
      label: t(
        "فرق الاستبدال المباشر",
        "Direct exchange delta",
        "جیاوازی گۆڕینەوەی ڕاستەوخۆ",
      ),
      amount: sum(exchanges),
      count: exchanges.length,
    },
    {
      label: t("صافي النقدي", "Cash net", "پوختەی نەخت"),
      amount: sum(cash),
      count: cash.length,
    },
    {
      label: t("صافي الإلكتروني", "Electronic net", "پوختەی ئەلیکترۆنی"),
      amount: sum(electronic),
      count: electronic.length,
    },
    {
      label: t(
        "أجور الصيانة · منفصلة",
        "Repair charges · separate",
        "کرێی چاککردنەوە · جیاواز",
      ),
      amount: sum(repairs),
      count: repairs.length,
    },
    {
      label: t(
        "قيم التوصيل الأصلية · لا تحصيل",
        "Original delivery values · no receipt",
        "بەهای سەرەتایی گەیاندن · نەوەرگیراو",
      ),
      amount: sum(deliveries),
      count: deliveries.length,
    },
  ];
  const metricAvailable = (index: number) =>
    !!data &&
    (index === 2 || index === 3
      ? data.sections.returns
      : index <= 5
        ? data.sections.sales
        : index === 6
          ? data.sections.repairs
          : data.sections.delivery);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    currentPage = Math.min(page, totalPages);
  const visible = filtered.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const money = (n: number) => formatReportMoney(n, "IQD", lang);
  const direction = (row: DirectRow) =>
    row.direction === "in"
      ? t("داخل", "In", "هاتوو")
      : row.direction === "out"
        ? t("خارج", "Out", "دەرچوو")
        : t("نشاط فقط", "Activity only", "تەنها چالاکی");
  const all = t("الكل", "All", "هەموو");
  const exportData: ReportData = {
    title,
    identity: `X-Milon · Torino Pure · ${data?.storeId ?? ""}`,
    period: `${data?.dateFrom ?? dates.dateFrom} → ${data?.dateTo ?? dates.dateTo} · Asia/Baghdad`,
    status: data?.incomplete ? "incomplete" : "unchecked",
    warnings: (data?.warnings ?? []).map((w) => warnings[w]),
    summary: metricData.map((m, i) => ({
      label: `${m.label} (${metricAvailable(i) ? m.count : "—"})`,
      value: metricAvailable(i) ? money(m.amount) : "—",
    })),
    rows: filtered.map((row) => ({
      date: row.date,
      type: kinds[row.kind],
      description: [
        audiences[row.audience],
        row.identity,
        channels[row.channel],
        direction(row),
        row.seller,
        row.affectsDirectNet
          ? ""
          : t("مستبعد من الصافي", "Excluded from net", "لە پوختەدا نییە"),
      ]
        .filter(Boolean)
        .join(" · "),
      reference: `${row.originalReference}${row.reference !== row.originalReference ? ` → ${row.reference}` : ""} · ${row.id}`,
      currency: "IQD",
      amount: row.amount,
      balance: null,
    })),
    notes: [
      note,
      t(
        "التصدير يشمل جميع الصفوف المفلترة، لا الصفحة الظاهرة فقط. الرصيد غير مطبق؛ المبالغ تمثل قيمة النشاط وليست قيود قبض.",
        "Exports include all filtered rows, not just the visible page. Balance is not applicable; amounts are activity values, not receipt postings.",
        "هەناردە هەموو ڕیزە پاڵاوتراوەکان دەگرێتەوە، نەک تەنها ئەم پەڕەیە. باڵانس جێبەجێ نابێت؛ بڕەکان بەهای چالاکین، نەک تۆماری وەرگرتنی پارە.",
      ),
      `${t("الفلاتر", "Filters", "پاڵاوتنەکان")}: ${kind === "all" ? all : kinds[kind]} · ${audience === "all" ? all : audiences[audience]} · ${payment === "all" ? all : channels[payment]} · ${search || "—"}`,
    ],
  };
  async function runExport(action: "csv" | "excel" | "print") {
    if (!data || query.isFetching || busy) return;
    setBusy(true);
    setExportError("");
    try {
      if (action === "csv") downloadReportCsv(exportData, lang);
      else if (action === "excel") await downloadReportExcel(exportData, lang);
      else await printReport(exportData, lang);
    } catch {
      setExportError(
        t(
          "تعذّر التصدير. اسمح بالنوافذ المنبثقة للطباعة وأعد المحاولة.",
          "Export failed. Allow print pop-ups and try again.",
          "هەناردە سەرکەوتوو نەبوو. ڕێگە بە پەنجەرەی چاپ بدە و دووبارە هەوڵ بدە.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  function resetPage() {
    setPage(1);
    setExportError("");
  }
  const ready = data && !query.isError;
  return (
    <section
      className="xd-root"
      dir={lang === "en" ? "ltr" : "rtl"}
      lang={lang}
      aria-labelledby={`${id}-title`}
      aria-busy={query.isFetching}
    >
      <header className="xd-header">
        <div>
          <span className="xd-eyebrow">X-MILON / TORINO PURE</span>
          <h2 id={`${id}-title`}>{title}</h2>
          <p>
            {t(
              "نشاط موثّق · قراءة فقط · دينار عراقي",
              "Evidence-led · read only · Iraqi dinar",
              "چالاکی سەلمێنراو · تەنها خوێندنەوە · دیناری عێراقی",
            )}
          </p>
        </div>
        <span className="xd-badge">
          <ShieldCheck size={16} />
          {t(
            "لا تغييرات مالية",
            "No financial changes",
            "هیچ گۆڕینی دارایی نییە",
          )}
        </span>
      </header>
      <form
        className="xd-filters"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.dateFrom || !draft.dateTo || draft.dateFrom > draft.dateTo)
            return;
          setDates({ ...draft });
          resetPage();
        }}
      >
        <label>
          {t("من تاريخ", "From", "لە بەرواری")}
          <input
            type="date"
            required
            value={draft.dateFrom}
            max={draft.dateTo}
            onChange={(e) =>
              setDraft((v) => ({ ...v, dateFrom: e.target.value }))
            }
          />
        </label>
        <label>
          {t("إلى تاريخ", "To", "بۆ بەرواری")}
          <input
            type="date"
            required
            value={draft.dateTo}
            min={draft.dateFrom}
            onChange={(e) =>
              setDraft((v) => ({ ...v, dateTo: e.target.value }))
            }
          />
        </label>
        <button
          type="submit"
          className="xd-primary"
          disabled={query.isFetching}
        >
          <SlidersHorizontal size={16} />
          {t("تطبيق الفترة", "Apply period", "جێبەجێکردنی ماوە")}
        </button>
        <button
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
          aria-label={t(
            "تحديث التقرير",
            "Refresh report",
            "نوێکردنەوەی ڕاپۆرت",
          )}
        >
          <RefreshCw size={16} />
        </button>
        <small>Asia/Baghdad · IQD</small>
      </form>
      {query.isFetching && (
        <p className="xd-state" role="status">
          {t(
            "جارٍ قراءة السجلات…",
            "Reading source records…",
            "خوێندنەوەی تۆمارەکان…",
          )}
        </p>
      )}
      {query.isError && (
        <div className="xd-alert" role="alert">
          <AlertTriangle size={20} />
          <div>
            <strong>
              {t(
                "التقرير غير متاح",
                "Report unavailable",
                "ڕاپۆرت بەردەست نییە",
              )}
            </strong>
            <p>
              {t(
                "تحقق من صلاحية المحاسبة وتفعيل دليل العملاء والمتجر. إن كانت الفترة كبيرة، ضيّق التواريخ. لا تعرض أرقام سابقة كأنها نتائج حالية.",
                "Check accounting permission, customer-directory deployment and active store. Narrow large periods. Previous figures are not shown as current results.",
                "مۆڵەتی ژمێریاری، چالاکبوونی لیستی کڕیاران و فرۆشگا بپشکنە. ماوەی گەورە کەم بکەرەوە. ژمارە کۆنەکان وەک ئەنجامی ئێستا پیشان نادرێن.",
              )}
            </p>
            <button type="button" onClick={() => void query.refetch()}>
              {t("إعادة المحاولة", "Retry", "دووبارە هەوڵدان")}
            </button>
          </div>
        </div>
      )}
      {ready && (
        <>
          <p className="xd-period">
            <bdi>
              {data.dateFrom} → {data.dateTo}
            </bdi>
            <span>
              {t("المتجر", "Store", "فرۆشگا")}: <bdi>{data.storeId}</bdi>
            </span>
          </p>
          <div className="xd-note">
            <ShieldCheck size={18} />
            <p>{note}</p>
          </div>
          {!!data.warnings.length && (
            <div className="xd-alert" role="status">
              <AlertTriangle size={20} />
              <div>
                <strong>
                  {t(
                    "نطاق محدود / بيانات مستبعدة",
                    "Limited scope / excluded records",
                    "سنوری سنووردار / تۆمارە لابراوەکان",
                  )}
                </strong>
                <ul>
                  {data.warnings.map((w) => (
                    <li key={w}>{warnings[w]}</li>
                  ))}
                </ul>
                <p>
                  {t("مستبعد", "Excluded", "لابراو")}:{" "}
                  {Object.values(data.excluded).reduce((a, b) => a + b, 0)}
                </p>
              </div>
            </div>
          )}
          <div className="xd-refine">
            <label>
              {t("النشاط", "Activity", "چالاکی")}
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as typeof kind);
                  resetPage();
                }}
              >
                <option value="all">{all}</option>
                {(Object.keys(kinds) as DirectKind[])
                  .filter((k) =>
                    k === "repair"
                      ? data.sections.repairs
                      : k === "return" || k === "exchange"
                        ? data.sections.returns
                        : k === "delivery"
                          ? data.sections.delivery
                          : data.sections.sales,
                  )
                  .map((k) => (
                    <option key={k} value={k}>
                      {kinds[k]}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t("الهوية", "Identity", "ناسنامە")}
              <select
                value={audience}
                onChange={(e) => {
                  const next = e.target.value as DirectAudienceFilter;
                  setAudience(next);
                  onAudienceChange?.(next);
                  resetPage();
                }}
              >
                <option value="all">{all}</option>
                {Object.entries(audiences).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("قناة الدفع", "Payment channel", "کەناڵی پارەدان")}
              <select
                value={payment}
                onChange={(e) => {
                  setPayment(e.target.value as typeof payment);
                  resetPage();
                }}
              >
                <option value="all">{all}</option>
                {Object.entries(channels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="xd-search">
              {t(
                "بحث بالمرجع أو الرمز أو البائع",
                "Reference, code or seller",
                "سەرچاوە، کۆد یان فرۆشیار",
              )}
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPage();
                }}
              />
            </label>
          </div>
          <p className="xd-scope" aria-live="polite">
            {t(
              "المؤشرات والتصدير حسب الفلاتر الحالية",
              "Metrics and exports follow current filters",
              "پێوەر و هەناردە بەپێی پاڵاوتنی ئێستا",
            )}
            : {filtered.length} / {data.rows.length}{" "}
            {t("حركة", "events", "مامەڵە")}
          </p>
          <div className="xd-metrics">
            {metricData.map((m, index) => (
              <article
                key={m.label}
                data-accent={!!m.accent}
                data-unavailable={!metricAvailable(index)}
              >
                <span>{m.label}</span>
                <strong>
                  <bdi>{metricAvailable(index) ? money(m.amount) : "—"}</bdi>
                </strong>
                <small>
                  {metricAvailable(index) ? m.count : "—"} {t("حركة", "events", "مامەڵە")}
                </small>
              </article>
            ))}
          </div>
          <div className="xd-detail-header">
            <h3>{t("تفاصيل النشاط", "Activity detail", "وردەکاری چالاکی")}</h3>
            <div className="xd-exports">
              {(
                [
                  [
                    "print",
                    Printer,
                    t("طباعة / PDF", "Print / PDF", "چاپ / PDF"),
                  ],
                  ["excel", FileSpreadsheet, "Excel"],
                  ["csv", Download, "CSV"],
                ] as const
              ).map(([action, Icon, label]) => (
                <button
                  type="button"
                  key={action}
                  disabled={busy || query.isFetching}
                  onClick={() => void runExport(action)}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
          </div>
          {exportError && (
            <p className="xd-alert" role="alert">
              {exportError}
            </p>
          )}
          <div
            className="xd-table-wrap"
            tabIndex={0}
            role="region"
            aria-label={t(
              "جدول النشاط المباشر",
              "Direct activity table",
              "خشتەی چالاکی ڕاستەوخۆ",
            )}
          >
            <table>
              <thead>
                <tr>
                  {[
                    t("اليوم", "Day", "ڕۆژ"),
                    t(
                      "النشاط / الهوية",
                      "Activity / identity",
                      "چالاکی / ناسنامە",
                    ),
                    t(
                      "الأصل ← الحالي",
                      "Original → current",
                      "سەرەتایی ← ئێستا",
                    ),
                    t("البائع", "Seller", "فرۆشیار"),
                    t(
                      "القناة / الاتجاه",
                      "Channel / direction",
                      "کەناڵ / ئاراستە",
                    ),
                    t("القيمة IQD", "Value IQD", "بەها IQD"),
                  ].map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={`${row.kind}:${row.id}`}>
                    <td>
                      <bdi>{row.date}</bdi>
                    </td>
                    <td>
                      <strong>{kinds[row.kind]}</strong>
                      <small>
                        {audiences[row.audience]}{" "}
                        {row.identity && <bdi>{row.identity}</bdi>}
                      </small>
                      {!row.affectsDirectNet && (
                        <small className="xd-separate">
                          {t(
                            "خارج صافي المباشر",
                            "Outside direct net",
                            "دەرەوەی پوختەی ڕاستەوخۆ",
                          )}
                        </small>
                      )}
                    </td>
                    <td>
                      <bdi>
                        {row.originalReference}
                        {row.originalReference !== row.reference &&
                          ` → ${row.reference}`}
                      </bdi>
                      <small>
                        <bdi>{row.id}</bdi>
                      </small>
                    </td>
                    <td dir="auto">{row.seller || "—"}</td>
                    <td>
                      <span className="xd-channel">
                        {channels[row.channel]}
                      </span>
                      <small
                        className={`xd-direction xd-direction--${row.direction}`}
                      >
                        {row.direction === "in" ? (
                          <ArrowDownLeft size={13} />
                        ) : row.direction === "out" ? (
                          <ArrowUpRight size={13} />
                        ) : null}
                        {direction(row)}
                      </small>
                    </td>
                    <td
                      className={`xd-amount ${row.amount < 0 ? "xd-negative" : ""}`}
                    >
                      <bdi>
                        {formatReportMoney(row.amount, "IQD", lang, true)}
                      </bdi>
                    </td>
                  </tr>
                ))}
                {!visible.length && (
                  <tr>
                    <td colSpan={6} className="xd-empty">
                      {t(
                        "لا توجد حركات موثّقة ضمن الفلاتر",
                        "No evidenced events match these filters",
                        "هیچ مامەڵەی سەلمێنراو لە پاڵاوتنەکاندا نییە",
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <nav
            className="xd-pagination"
            aria-label={t("صفحات التقرير", "Report pages", "پەڕەکانی ڕاپۆرت")}
          >
            <label>
              {t("صفوف لكل صفحة", "Rows per page", "ڕیز بۆ هەر پەڕە")}
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  resetPage();
                }}
              >
                {[25, 50, 100].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <span aria-live="polite">
              {currentPage} / {totalPages} · {filtered.length}
            </span>
            <div>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
                aria-label={t("الصفحة السابقة", "Previous page", "پەڕەی پێشوو")}
              >
                {lang === "en" ? (
                  <ChevronLeft size={18} />
                ) : (
                  <ChevronRight size={18} />
                )}
              </button>
              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => setPage(currentPage + 1)}
                aria-label={t("الصفحة التالية", "Next page", "پەڕەی داهاتوو")}
              >
                {lang === "en" ? (
                  <ChevronRight size={18} />
                ) : (
                  <ChevronLeft size={18} />
                )}
              </button>
            </div>
          </nav>
          <div className="xd-analysis">
            <section>
              <h3>
                {t(
                  "تحليل البائع · كامل الفترة",
                  "Seller analysis · full period",
                  "شیکاری فرۆشیار · تەواوی ماوە",
                )}
              </h3>
              <p>
                {t(
                  "نسبة إلى منفذ البيع الأصلي، لا منفذ المرتجع. لا يعيد توزيع الإيراد حسب الموظفين الحاليين.",
                  "Attributed to the original seller, not the return operator. Not reassigned to current employee records.",
                  "بۆ فرۆشیاری سەرەتاییە، نەک ئەنجامدەری گەڕاندنەوە. بەپێی فەرمانبەری ئێستا دابەش ناکرێتەوە.",
                )}
              </p>
              {data.employees.slice(0, 12).map((e) => (
                <div className="xd-analysis-row" key={e.key}>
                  <span dir="auto">
                    {e.seller || t("غير محدد", "Unspecified", "دیاری نەکراو")}
                    <small>
                      {e.sales} {t("فاتورة", "invoices", "پسووڵە")}
                    </small>
                  </span>
                  <bdi>{money(e.netIQD)}</bdi>
                </div>
              ))}
              {!data.employees.length && <p>—</p>}
            </section>
            <section>
              <h3>
                {t(
                  "منتجات البيع الأصلي · كامل الفترة",
                  "Original-sale products · full period",
                  "کاڵاکانی فرۆشتنی سەرەتایی · تەواوی ماوە",
                )}
              </h3>
              <p>
                {t(
                  "قبل الخصم والمرتجعات؛ ليست أرباحاً أو إيراداً صافياً. لا تحتسب البدائل كبيع جديد. يعرض أول ١٢ منتجاً.",
                  "Before discounts and returns; not profit or net revenue. Replacements are not new sales. First 12 products shown.",
                  "پێش داشکاندن و گەڕاندنەوە؛ قازانج یان داهاتی پوختە نییە. جێگرەوە فرۆشتنی نوێ نییە. یەکەم ١٢ کاڵا پیشان دەدرێت.",
                )}
              </p>
              {data.products.slice(0, 12).map((p) => (
                <div
                  className="xd-analysis-row"
                  key={JSON.stringify([p.productType, p.name])}
                >
                  <span dir="auto">
                    {p.name}
                    <small>
                      {p.units} {t("وحدة", "units", "دانە")} · {p.invoices}{" "}
                      {t("فاتورة", "invoices", "پسووڵە")}
                    </small>
                  </span>
                  <div>
                    <bdi>{money(p.grossIQD)}</bdi>
                    {data.sections.costs && (
                      <small>
                        {t("تكلفة أصلية", "Original cost", "تێچووی سەرەتایی")}:{" "}
                        <bdi>
                          {p.costIQD === undefined ? "—" : money(p.costIQD)}
                        </bdi>
                      </small>
                    )}
                  </div>
                </div>
              ))}
              {!data.products.length && <p>—</p>}
            </section>
          </div>
          <footer className="xd-footer">
            {t(
              "قراءة آلية محدودة بالمصادر والصلاحيات؛ لا تعدّل الفواتير أو الحسابات. التصدير لجميع الصفوف المفلترة وليس الصفحة فقط.",
              "Automatic read limited to evidenced sources and permissions; invoices and accounts remain unchanged. Exports cover all filtered rows, not only this page.",
              "خوێندنەوەی خۆکار سنووردار بە سەرچاوە و مۆڵەتەکان؛ پسووڵە و هەژمارەکان ناگۆڕێن. هەناردە هەموو ڕیزە پاڵاوتراوەکان دەگرێتەوە نەک تەنها ئەم پەڕەیە.",
            )}
          </footer>
        </>
      )}
    </section>
  );
}
