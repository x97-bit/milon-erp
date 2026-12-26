import { englishStatementDate, words } from "./words";
import type { UnifiedView } from "@shared/unified";
import type {
  PartyRole,
  UnifiedLine,
  UnifiedReport,
  UnifiedSection,
} from "@shared/unified";
import {
  unifiedRoles,
  unifiedSections,
  unifiedWords,
  type UnifiedLanguage,
} from "./unifiedReportWords";

export function viewNames(lang: UnifiedLanguage): Record<UnifiedView, string> {
  const t = words(lang),
    l = unifiedWords(lang);
  return {
    receivable: l.receivable,
    payable: l.payable,
    late: l.late,
    undated: l.undated,
    payments: t(
      "الدفعات والتسويات",
      "Payments and settlements",
      "پارەدان و یەکلاییکردنەوە"
    ),
    reversals: t("العكوس", "Reversals", "هەڵوەشاندنەوەکان"),
    incomplete: l.rowIncomplete,
  };
}
export type UnifiedFilters = {
  view?: UnifiedView;
  currency?: "IQD" | "USD";
  section?: UnifiedSection;
  from?: string;
  to?: string;
  q?: string;
  page: number;
  limit: 30;
};
export const initialUnifiedFilters = (): UnifiedFilters => ({
  page: 1,
  limit: 30,
});
export const unifiedLineFields = [
  "date",
  "reference",
  "section",
  "label",
  "currency",
  "amount",
  "side",
  "remaining",
  "paid",
  "due",
  "method",
  "reversalOf",
  "status",
  "source",
] as const;
export type UnifiedLineField = (typeof unifiedLineFields)[number];
export const unifiedTotalFields = [
  "receivable",
  "payable",
  "net",
  "late",
  "undated",
  "contracts",
] as const;

/** Presentation only: show both claims, never offset them or recalculate money. */
export const unifiedPrimaryTotalFields = ["receivable", "payable"] as const;
export const unifiedAdditionalTotalFields = ["net", "late", "undated", "contracts"] as const;

export function validUnifiedDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1000-01-01") return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
export function validUnifiedPeriod(from?: string, to?: string): boolean {
  return (
    (!from || validUnifiedDate(from)) &&
    (!to || validUnifiedDate(to)) &&
    (!from || !to || from <= to)
  );
}
export function unifiedRequestKey(
  id: string,
  filters: UnifiedFilters,
  lang: UnifiedLanguage
): string {
  return JSON.stringify([
    id,
    filters.view,
    filters.currency,
    filters.section ?? "",
    filters.from ?? "",
    filters.to ?? "",
    filters.q ?? "",
    filters.page,
    filters.limit,
    lang,
  ]);
}
/** Fail closed on identity mismatch. No names or legacy identifiers stand in for the party ID. */
export function verifiedUnifiedReport(
  report: UnifiedReport | undefined,
  id: string
): report is UnifiedReport {
  return (
    !!report &&
    !!id &&
    report.party.id === id &&
    Number.isInteger(report.party.version) &&
    Array.isArray(report.sections) &&
    Array.isArray(report.lines)
  );
}
/** The server is authoritative; this second whitelist prevents a disallowed row being opened or exported. */
export function permittedUnifiedLines(
  report: UnifiedReport,
  filters: UnifiedFilters
): UnifiedLine[] {
  return report.lines
    .filter(
      line =>
        report.sections.includes(line.section) &&
        (!filters.section || line.section === filters.section)
    )
    .slice(0, filters.limit);
}
export function unifiedValue(
  value: string | null | undefined,
  lang: UnifiedLanguage
): string {
  return value == null || value === "" ? unifiedWords(lang).unavailable : value;
}
/** Keep decimal strings verbatim: no coercion, FX conversion, summation or false zeros. */
export function unifiedLineValue(
  row: UnifiedLine,
  field: UnifiedLineField,
  lang: UnifiedLanguage
): string {
  const l = unifiedWords(lang);
  switch (field) {
    case "date":
      return row.date ? englishStatementDate(row.date) : l.unavailable;
    case "due": {
      const due = row.due ? englishStatementDate(row.due) : null;
      if (!row.dueState) return unifiedValue(due, lang);
      const t = words(lang);
      const status = {
        late: `${l.late} · ${row.lateDays ?? l.unavailable} ${t("يوم", "days", "ڕۆژ")}`,
        today: t("اليوم", "Today", "ئەمڕۆ"),
        future: t("لاحقاً", "Upcoming", "داهاتوو"),
        settled: t("مغلق", "Closed", "داخراو"),
        undated: l.undated,
        invalid: l.rowIncomplete,
      };
      return [due, status[row.dueState]].filter(Boolean).join(" · ");
    }
    case "reference":
      return unifiedValue(row.ref, lang);
    case "section":
      return unifiedSections(lang)[row.section];
    case "side":
      return row.side === "receivable"
        ? l.receivable
        : row.side === "payable"
          ? l.payable
          : l.unavailable;
    case "status":
      return row.incomplete ? l.rowIncomplete : l.rowComplete;
    case "source":
      return unifiedValue(row.sourceId, lang);
    default:
      return unifiedValue(row[field], lang);
  }
}
export function unifiedRoleSection(
  role: PartyRole,
  sections: UnifiedSection[]
): UnifiedSection | undefined {
  const candidates: Record<PartyRole, UnifiedSection[]> = {
    customer: ["sale", "debt", "installment", "maintenance"],
    supplier: ["supplier", "purchase"],
    delivery: ["delivery"],
    employee: [],
  };
  return candidates[role].find(section => sections.includes(section));
}
export function unifiedScope(
  filters: UnifiedFilters,
  report: UnifiedReport,
  lang: UnifiedLanguage,
  fullExport = false
): string {
  const l = unifiedWords(lang),
    pages = Math.max(1, Math.ceil(report.total / filters.limit));
  return `${fullExport ? l.allFiltered : `${l.page} ${filters.page} ${l.of} ${pages}`} · ${fullExport ? report.lines.length : permittedUnifiedLines(report, filters).length}/${report.total} ${l.matches} · ${filters.from || l.allDates} — ${filters.to || l.allDates} · ${filters.section ? unifiedSections(lang)[filters.section] : l.all}${filters.view ? ` · ${viewNames(lang)[filters.view]}` : ""}${filters.currency ? ` · ${filters.currency}` : ""}${filters.q ? ` · ${l.search}: ${filters.q}` : ""}`;
}
export function unifiedMetadata(
  report: UnifiedReport,
  filters: UnifiedFilters,
  lang: UnifiedLanguage,
  fullExport = false
): string[][] {
  const l = unifiedWords(lang),
    roles = unifiedRoles(lang);
  const rows = [
    [l.title],
    [l.identity, report.party.name],
    [l.code, report.party.code],
    [l.identity, report.party.id],
    [l.version, String(report.party.version)],
    [l.scope, unifiedScope(filters, report, lang, fullExport)],
    [fullExport ? l.fullPeriodScope : l.periodScope],
    [l.summaryScope],
  ];
  if (report.sections.includes("voucher")) rows.push([l.voucherScope]);
  if (report.sections.includes("debt")) rows.push([l.debtHistoryScope]);
  if (
    report.incomplete ||
    report.totals.some(total => total.incomplete) ||
    (fullExport ? report.lines : permittedUnifiedLines(report, filters)).some(row => row.incomplete)
  )
    rows.push([l.incomplete]);
  if (report.restricted) rows.push([l.restricted]);
  rows.push(
    [l.kind, report.party.kind === "company" ? l.company : l.person],
    [l.phone, unifiedValue(report.party.phone, lang)],
    [l.address, unifiedValue(report.address, lang)],
    [l.created, unifiedValue(englishStatementDate(report.createdAt), lang)],
    [l.note, unifiedValue(report.note, lang)]
  );
  const t = words(lang);
  report.deliveryPeriod?.forEach(c =>
    rows.push([
      t(
        "صافي التوصيل المرشح دون الأجور",
        "Filtered delivery net excluding fees",
        "پوختەی گەیاندنی پاڵاوتراو بەبێ کرێ"
      ),
      c.currency,
      unifiedValue(c.net, lang),
    ])
  );
  report.party.links.forEach(link =>
    rows.push([l.roles, roles[link.role], link.name, link.sourceKey])
  );
  report.totals.forEach(total => {
    unifiedTotalFields.forEach(field =>
      rows.push([
        l.summary,
        total.currency,
        l[field],
        unifiedValue(total[field], lang),
      ])
    );
    if (total.incomplete) rows.push([total.currency, l.incomplete]);
  });
  if (!report.totals.length) rows.push([l.noTotals]);
  return rows;
}

export type UnifiedExportSnapshot = {
  scope?: "all-filtered";
  key: string;
  report: UnifiedReport;
  filters: UnifiedFilters;
  lang: UnifiedLanguage;
};
/** Revalidate after each asynchronous step, not merely at the click. */
export async function withFreshUnifiedExport<T>(
  snapshot: UnifiedExportSnapshot,
  isCurrent: () => boolean,
  prepare: () => Promise<T>,
  deliver: (value: T) => void | Promise<void>
): Promise<boolean> {
  if (
    !verifiedUnifiedReport(snapshot.report, snapshot.report.party.id) ||
    (snapshot.scope === "all-filtered" && !verifiedUnifiedFullReport(snapshot.report, snapshot)) ||
    !isCurrent()
  )
    return false;
  const value = await prepare();
  if (!isCurrent()) return false;
  await deliver(value);
  return true;
}

/** Full exports must be a complete, bounded single server snapshot; never join pages. */
export function verifiedUnifiedFullReport(report: UnifiedReport, snapshot: UnifiedExportSnapshot): boolean {
  return verifiedUnifiedReport(report, snapshot.report.party.id) &&
    report.fullExport === true && report.party.version === snapshot.report.party.version &&
    Number.isSafeInteger(report.total) && report.total >= 0 && report.total <= 5000 &&
    report.lines.length === report.total &&
    report.sections.length === snapshot.report.sections.length &&
    report.sections.every(section => snapshot.report.sections.includes(section)) &&
    (!snapshot.filters.section || report.sections.includes(snapshot.filters.section)) &&
    new Set(report.lines.map(line => line.key)).size === report.lines.length &&
    report.lines.every(line => report.sections.includes(line.section) &&
      (!snapshot.filters.section || line.section === snapshot.filters.section));
}
export function unifiedSnapshotLines(snapshot: UnifiedExportSnapshot): UnifiedLine[] {
  if (snapshot.scope !== "all-filtered") return permittedUnifiedLines(snapshot.report, snapshot.filters);
  if (!verifiedUnifiedFullReport(snapshot.report, snapshot)) throw Error("UNIFIED_EXPORT_INVALID");
  return snapshot.report.lines;
}
