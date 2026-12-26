import { englishStatementDate } from "./words";

export type Money = "IQD" | "USD";
export type ReportLanguage = "ar" | "en" | "ckb";
export interface ReportData {
  title: string;
  identity: string;
  period: string;
  status: "matched" | "legacy" | "incomplete" | "review" | "unchecked";
  warnings: string[];
  summary: { label: string; value: string }[];
  rows: { date: string; type: string; description: string; reference: string; currency: Money; amount: number; balance: number | null }[];
  documents?: { id: string; kind: "sale" | "return" | "maintenance"; date: string; reference: string; description: string; iqd: number | null; usd: number | null }[];
  balanceScope?: "period-and-current";
  notes?: string[];
  comparison?: { period: string; status: ReportData["status"]; warnings: string[]; summary: ReportData["summary"] };
}
export type ReportMode = "summary" | "detailed" | "comprehensive";
export const reportDetailFields = ["date", "type", "description", "reference", "currency", "amount", "balance"] as const;
export type ReportDetailField = typeof reportDetailFields[number];
export type ReportDocumentKind = "sale" | "return" | "maintenance";
export interface ReportOptions {
  mode?: ReportMode; currency?: Money | "all"; type?: string;
  includeSummary?: boolean; includeTransactions?: boolean; includeDocuments?: boolean; includeComparison?: boolean;
  detailFields?: ReportDetailField[]; summaryFields?: number[];
  documentKinds?: ReportDocumentKind[]; documentKeys?: string[];
}

const en = {
  period: "Period", identity: "Account / identity", status: "Audit status", scope: "Report scope",
  summary: "Summary", detailed: "Detailed", comprehensive: "Comprehensive", view: "Report view",
  currency: "Currency", type: "Type", all: "All", allTypes: "All types", filtered: "Filtered rows",
  unfiltered: "All supplied rows", summaryScope: "Summary covers the supplied period; filters do not recalculate it.",
  unchanged: "Balances are supplied values, not recalculated. Positive amounts increase; negative amounts decrease.",
  periodClosing: "Period closing", currentBalance: "Current balance",
  balanceScope: "Period closing is the supplied balance at the end of the selected period. Current balance covers all dates, including movements after that period. Filters do not recalculate either balance; currencies remain separate.",
  documentsScope: "Reference documents are unfiltered, read-only and excluded from all totals.",
  preview: "Preview only · last 3 rows at most. Open the full report to view or export all rows.",
  warnings: "Warnings", notes: "Notes", transactions: "Transactions", documents: "Reference documents",
  date: "Date", description: "Description", reference: "Reference", amount: "Amount", balance: "Balance",
  unknown: "Unknown", empty: "No rows in this scope.", noDocuments: "No reference documents supplied.",
  noSummary: "No summary supplied.", print: "Print / Save PDF", excel: "Excel (.xlsx)", csv: "CSV",
  exporting: "Exporting…", exportError: "Export failed. Please try again.", popupError: "Allow pop-ups to print or save this report as PDF.",
  exportHint: "Exports use the selected view and filters. PDF is saved through the browser print dialog.",
  matched: "Matched", legacy: "Legacy data", incomplete: "Incomplete", review: "Needs review", unchecked: "Unchecked",
  sale: "Sale", return: "Return", maintenance: "Maintenance", label: "Label", value: "Value", id: "Document ID",
  customize: "Customize statement", fields: "Detail fields", summaryFields: "Summary fields", sections: "Sections",
  selectDocuments: "Select reference documents", selectedDocuments: "Selected reference documents", selectAll: "Select all", selectNone: "Select none",
  requiredFields: "Reference and currency stay visible for traceability. Identity, audit status, warnings and safety notes are always included.",
  selectedSummary: "Selected supplied summary fields", template: "Local template", templateSlot: "Template slot", saveTemplate: "Save template", loadTemplate: "Apply template", deleteTemplate: "Delete template",
  templateHint: "Three slots on this browser per signed-in user and store. Only display flags are saved, never account data, dates or document IDs. Summary choices use field positions.",
  templateSaved: "Template saved.", templateApplied: "Template applied.", templateDeleted: "Template deleted.", templateMissing: "No template in this slot.", templateUnavailable: "Template storage unavailable. Sign in and select a store, or enable browser storage.",
  comparison: "Period comparison", comparisonScope: "Independent supplied periods; no balances or differences are recalculated. Current balances are all-time, not historical.",
} as const;
type Labels = { [K in keyof typeof en]: string };
const ar: Labels = {
  period: "الفترة", identity: "الحساب / الهوية", status: "حالة التدقيق", scope: "نطاق التقرير",
  summary: "ملخص", detailed: "تفصيلي", comprehensive: "شامل", view: "عرض التقرير",
  currency: "العملة", type: "النوع", all: "الكل", allTypes: "كل الأنواع", filtered: "صفوف مفلترة",
  unfiltered: "كل الصفوف الموردة", summaryScope: "الملخص يغطي الفترة الموردة؛ الفلاتر لا تعيد حسابه.",
  unchanged: "الأرصدة قيم موردة ولا يعاد حسابها. المبالغ الموجبة زيادة والسالبة نقصان.",
  periodClosing: "إقفال الفترة", currentBalance: "الرصيد الحالي",
  balanceScope: "إقفال الفترة هو الرصيد المورّد عند نهاية الفترة المحددة. الرصيد الحالي يشمل كل التواريخ، بما فيها الحركات اللاحقة للفترة. المرشحات لا تعيد حساب أي منهما؛ العملات تبقى منفصلة.",
  documentsScope: "المستندات المرجعية غير مفلترة، للقراءة فقط ولا تدخل في أي إجمالي.",
  preview: "معاينة فقط · آخر ٣ صفوف كحد أقصى. افتح التقرير الكامل لعرض أو تصدير كل الصفوف.",
  warnings: "تحذيرات", notes: "ملاحظات", transactions: "الحركات", documents: "المستندات المرجعية",
  date: "التاريخ", description: "الوصف", reference: "المرجع", amount: "المبلغ", balance: "الرصيد",
  unknown: "غير معروف", empty: "لا توجد صفوف ضمن هذا النطاق.", noDocuments: "لا توجد مستندات مرجعية موردة.",
  noSummary: "لم يورد ملخص.", print: "طباعة / حفظ PDF", excel: "Excel (.xlsx)", csv: "CSV",
  exporting: "جارٍ التصدير…", exportError: "تعذر التصدير. حاول مرة أخرى.", popupError: "اسمح بالنوافذ المنبثقة لطباعة التقرير أو حفظه بصيغة PDF.",
  exportHint: "التصدير يستخدم العرض والفلاتر المحددة. يحفظ PDF من نافذة طباعة المتصفح.",
  matched: "مطابق", legacy: "بيانات قديمة", incomplete: "غير مكتمل", review: "يحتاج مراجعة", unchecked: "غير مدقق",
  sale: "بيع", return: "مرتجع", maintenance: "صيانة", label: "البيان", value: "القيمة", id: "معرّف المستند",
  customize: "تخصيص الكشف", fields: "حقول التفاصيل", summaryFields: "حقول الملخص", sections: "الأقسام",
  selectDocuments: "اختيار المستندات المرجعية", selectedDocuments: "المستندات المرجعية المختارة", selectAll: "اختيار الكل", selectNone: "إلغاء الكل",
  requiredFields: "يبقى المرجع والعملة ظاهرين للتتبع. الهوية والتدقيق والتحذيرات وملاحظات السلامة تُدرج دائماً.",
  selectedSummary: "حقول مختارة من الملخص المورّد", template: "قالب محلي", templateSlot: "موضع القالب", saveTemplate: "حفظ القالب", loadTemplate: "تطبيق القالب", deleteTemplate: "حذف القالب",
  templateHint: "ثلاثة مواضع بهذا المتصفح لكل مستخدم ومتجر. تُحفظ خيارات العرض فقط، دون بيانات الحساب أو التواريخ أو معرّفات المستندات. حقول الملخص حسب ترتيبها.",
  templateSaved: "تم حفظ القالب.", templateApplied: "تم تطبيق القالب.", templateDeleted: "تم حذف القالب.", templateMissing: "لا يوجد قالب بهذا الموضع.", templateUnavailable: "حفظ القالب غير متاح. سجّل الدخول واختر متجراً أو فعّل تخزين المتصفح.",
  comparison: "مقارنة الفترات", comparisonScope: "فترتان مستقلتان مورّدتان؛ لا يُعاد حساب الأرصدة أو الفروق. الرصيد الحالي لكل الفترات وليس تاريخياً.",
};
const ckb: Labels = {
  period: "ماوە", identity: "هەژمار / ناسنامە", status: "دۆخی وردبینی", scope: "سنوری ڕاپۆرت",
  summary: "پوختە", detailed: "وردەکاری", comprehensive: "گشتگیر", view: "شێوازی ڕاپۆرت",
  currency: "دراو", type: "جۆر", all: "هەموو", allTypes: "هەموو جۆرەکان", filtered: "ڕیزە پاڵاوتراوەکان",
  unfiltered: "هەموو ڕیزە دابینکراوەکان", summaryScope: "پوختە بۆ ماوەی دابینکراوە؛ پاڵاوتن دووبارە حیسابی ناکات.",
  unchanged: "باڵانسەکان بەهای دابینکراون و دووبارە حیساب ناکرێن. بڕی ئەرێنی زیادکردنە و نەرێنی کەمکردنە.",
  periodClosing: "داخستنی ماوە", currentBalance: "باڵانسی ئێستا",
  balanceScope: "داخستنی ماوە باڵانسی دابینکراوی کۆتایی ماوەی دیاریکراوە. باڵانسی ئێستا هەموو بەروارەکان دەگرێتەوە، تەنانەت جووڵەکانی دوای ماوەکە. پاڵاوتن دووبارە حیسابیان ناکات؛ دراوەکان جیاوازن.",
  documentsScope: "بەڵگە سەرچاوەکان نەپالێوتراون، تەنها بۆ خوێندنەوەن و ناچنە هیچ کۆیەکەوە.",
  preview: "تەنها پێشبینین · زۆرترین ٣ ڕیزی کۆتایی. بۆ بینین یان هەناردەی هەموو ڕیزەکان ڕاپۆرتی تەواو بکەرەوە.",
  warnings: "ئاگادارکردنەوەکان", notes: "تێبینیەکان", transactions: "مامەڵەکان", documents: "بەڵگە سەرچاوەکان",
  date: "بەروار", description: "وەسف", reference: "سەرچاوە", amount: "بڕ", balance: "باڵانس",
  unknown: "نەزانراو", empty: "هیچ ڕیزێک لەم سنورەدا نییە.", noDocuments: "هیچ بەڵگەی سەرچاوە دابین نەکراوە.",
  noSummary: "پوختە دابین نەکراوە.", print: "چاپ / پاشەکەوتی PDF", excel: "Excel (.xlsx)", csv: "CSV",
  exporting: "هەناردە دەکرێت…", exportError: "هەناردە سەرکەوتوو نەبوو. دووبارە هەوڵ بدەرەوە.", popupError: "ڕێگە بە پەنجەرەی نوێ بدە بۆ چاپ یان پاشەکەوتی ڕاپۆرت بە PDF.",
  exportHint: "هەناردە شێواز و پاڵاوتنە هەڵبژێردراوەکان بەکاردەهێنێت. PDF لە پەنجەرەی چاپی وێبگەڕ پاشەکەوت دەکرێت.",
  matched: "هاوتا", legacy: "داتای کۆن", incomplete: "ناتەواو", review: "پێویستی بە پێداچوونەوەیە", unchecked: "وردبینی نەکراوە",
  sale: "فرۆشتن", return: "گەڕاندنەوە", maintenance: "چاککردنەوە", label: "ناونیشان", value: "بەها", id: "ناسنامەی بەڵگە",
  customize: "ڕێکخستنی کەشف", fields: "خانەکانی وردەکاری", summaryFields: "خانەکانی پوختە", sections: "بەشەکان",
  selectDocuments: "هەڵبژاردنی بەڵگە سەرچاوەکان", selectedDocuments: "بەڵگە سەرچاوە هەڵبژێردراوەکان", selectAll: "هەڵبژاردنی هەموو", selectNone: "لابردنی هەموو",
  requiredFields: "سەرچاوە و دراو بۆ شوێنکەوتن دیارن. ناسنامە، وردبینی، ئاگاداری و تێبینی پاراستن هەمیشە هەن.",
  selectedSummary: "خانە هەڵبژێردراوەکانی پوختەی دابینکراو", template: "قاڵبی ناوخۆیی", templateSlot: "شوێنی قاڵب", saveTemplate: "پاشەکەوتی قاڵب", loadTemplate: "جێبەجێکردنی قاڵب", deleteTemplate: "سڕینەوەی قاڵب",
  templateHint: "سێ شوێن لەم وێبگەڕە بۆ هەر بەکارهێنەر و فرۆشگا. تەنها هەڵبژاردنی پیشاندان پاشەکەوت دەکرێت، نە داتا، بەروار یان ناسنامەی بەڵگە. خانەکانی پوختە بە ڕیزبەندین.",
  templateSaved: "قاڵب پاشەکەوت کرا.", templateApplied: "قاڵب جێبەجێ کرا.", templateDeleted: "قاڵب سڕایەوە.", templateMissing: "لەم شوێنە قاڵب نییە.", templateUnavailable: "پاشەکەوتکردن بەردەست نییە. بچۆ ژوورەوە و فرۆشگا هەڵبژێرە یان بیرگەی وێبگەڕ چالاک بکە.",
  comparison: "بەراوردی ماوەکان", comparisonScope: "دوو ماوەی سەربەخۆی دابینکراو؛ باڵانس و جیاوازی دووبارە حیساب ناکرێن. باڵانسی ئێستا بۆ هەموو ماوەکانە.",
};
export function reportLabels(lang: ReportLanguage): Labels { return { en, ar, ckb }[lang]; }
export function reportDirection(lang: ReportLanguage): "rtl" | "ltr" { return lang === "en" ? "ltr" : "rtl"; }
export function formatReportMoney(value: number | null, currency: Money, lang: ReportLanguage, signed = false): string {
  if (value === null || !Number.isFinite(value)) return reportLabels(lang).unknown;
  const locale = "en-US";
  const number = new Intl.NumberFormat(locale, { minimumFractionDigits: currency === "USD" ? 2 : 0, maximumFractionDigits: currency === "USD" ? 2 : 0, signDisplay: signed ? "exceptZero" : "auto" }).format(value);
  return `${number} ${currency}`;
}
export function reportSummaryScope(data: ReportData, lang: ReportLanguage): string {
  const l = reportLabels(lang);
  return data.balanceScope === "period-and-current" ? l.balanceScope : l.summaryScope;
}
/** Preserves source order and supplied balances. Never aggregates or mutates input. */
export function selectReport(data: ReportData, options: ReportOptions = {}) {
  const mode = options.mode ?? "detailed";
  const currency = options.currency ?? "all";
  const type = options.type ?? "all";
  const filteredRows = data.rows.filter(row => (currency === "all" || row.currency === currency) && (type === "all" || row.type === type));
  const showSummary = options.includeSummary !== false;
  const showTransactions = mode !== "summary" && options.includeTransactions !== false;
  const showDocuments = mode !== "summary" && (options.includeDocuments ?? mode === "comprehensive");
  const detailFields = reportDetailFields.filter(field => field === "reference" || field === "currency" || options.detailFields === undefined || options.detailFields.includes(field));
  const summary = showSummary ? data.summary.filter((_, index) => options.summaryFields === undefined || options.summaryFields.includes(index)) : [];
  const documents = showDocuments ? (data.documents ?? []).filter(doc => (options.documentKinds === undefined || options.documentKinds.includes(doc.kind)) && (options.documentKeys === undefined || options.documentKeys.includes(reportDocumentKey(doc)))) : [];
  const comparison = options.includeComparison === false ? undefined : data.comparison;
  const comparisonSummary = comparison && showSummary ? comparison.summary.filter((_, index) => options.summaryFields === undefined || options.summaryFields.includes(index)) : [];
  return { mode, currency, type, filtered: currency !== "all" || type !== "all", filteredRows, rows: showTransactions ? filteredRows : [], documents, summary, detailFields, showSummary, showTransactions, showDocuments, comparison, comparisonSummary };
}
export function reportScope(data: ReportData, lang: ReportLanguage, options: ReportOptions = {}): string {
  const l = reportLabels(lang), s = selectReport(data, options);
  const custom = options.includeSummary !== undefined || options.includeTransactions !== undefined || options.includeDocuments !== undefined || options.detailFields !== undefined || options.summaryFields !== undefined || options.documentKinds !== undefined || options.documentKeys !== undefined;
  return `${l[s.mode]} · ${s.filtered ? l.filtered : l.unfiltered}: ${s.filteredRows.length}/${data.rows.length} · ${l.currency}: ${s.currency === "all" ? l.all : s.currency} · ${l.type}: ${s.type === "all" ? l.allTypes : s.type}${custom ? ` · ${l.transactions}: ${s.rows.length} · ${l.selectedSummary}: ${s.summary.length}/${data.summary.length} · ${l.fields}: ${s.detailFields.map(field => l[field]).join(" / ")} · ${l.selectedDocuments}: ${s.documents.length}/${(data.documents ?? []).length}` : ""}`;
}

export function reportDocumentKey(doc: { kind: ReportDocumentKind; id: string }): string { return `${doc.kind}:${doc.id}`; }
export function reportDetailValue(row: ReportData["rows"][number], field: ReportDetailField, lang: ReportLanguage, formatted = true): string | number {
  if (field === "date") return englishStatementDate(row.date);
  if (field !== "amount" && field !== "balance") return row[field];
  const value = row[field];
  return formatted ? formatReportMoney(value, row.currency, lang, field === "amount") : value === null || !Number.isFinite(value) ? reportLabels(lang).unknown : value;
}

/** Whitelist display flags only. Never persist account contents, dates, type text or document IDs. */
export function reportTemplateFlags(input: unknown): ReportOptions {
  const value: Record<string, unknown> = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  const flags: ReportOptions = {};
  if (["summary", "detailed", "comprehensive"].includes(String(value.mode))) flags.mode = value.mode as ReportMode;
  if (["all", "IQD", "USD"].includes(String(value.currency))) flags.currency = value.currency as Money | "all";
  for (const key of ["includeSummary", "includeTransactions", "includeDocuments", "includeComparison"] as const) if (typeof value[key] === "boolean") flags[key] = value[key];
  if (Array.isArray(value.detailFields)) flags.detailFields = reportDetailFields.filter(field => field === "reference" || field === "currency" || (value.detailFields as unknown[]).includes(field));
  if (Array.isArray(value.summaryFields)) flags.summaryFields = [...new Set(value.summaryFields.filter((index): index is number => typeof index === "number" && Number.isInteger(index) && index >= 0 && index < 200))];
  if (Array.isArray(value.documentKinds)) flags.documentKinds = (["sale", "return", "maintenance"] as const).filter(kind => (value.documentKinds as unknown[]).includes(kind));
  return flags;
}
export function reportTemplateKey(user: string | null, store: string | null, slot = 1): string | null {
  return user?.trim() && store?.trim() && store === store.trim() && store !== "default" && [1, 2, 3].includes(slot)
    ? `xm-report-template-v1:${JSON.stringify([store, user, slot])}` : null;
}
export function currentReportTemplateKey(slot = 1): string | null {
  try { return reportTemplateKey(sessionStorage.getItem("authOpenId"), sessionStorage.getItem("currentStoreId"), slot); } catch { return null; }
}

/** Calendar-only calculation for an equal-length preceding period, never an accounting calculation. */
export function previousReportPeriod(from?: string, to?: string): { dateFrom: string; dateTo: string } | undefined {
  const canonical = (value?: string) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "1000-01-01" && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!canonical(from) || !canonical(to) || from! > to!) return undefined;
  const start = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`), day = 86_400_000;
  const priorFrom = new Date(start - (end - start + day)).toISOString().slice(0, 10), priorTo = new Date(start - day).toISOString().slice(0, 10);
  return canonical(priorFrom) && canonical(priorTo) ? { dateFrom: priorFrom, dateTo: priorTo } : undefined;
}
