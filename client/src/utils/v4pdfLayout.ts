import type { jsPDF } from "jspdf";
import type { ReportColumn, ReportDocument } from "./reportsHubExports";

export type ReportPdfLayout = "compact" | "standard" | "print";
export type ReportPdfOrientation = "portrait" | "landscape" | "auto";
export type ReportPdfLayoutOptions = { layout?: ReportPdfLayout; orientation?: ReportPdfOrientation };

/** Millimetres, except font sizes (points). Compact never shrinks text below
 * the V3 body font; density comes from flowing rows and reducing empty space. */
const PRESETS = {
  compact: { margin: 10, fontSize: 8.5, line: 3.8, padding: 1.6, inset: 1.5, sectionGap: 2, headerFont: 12, headerLine: 5.5 },
  standard: { margin: 13, fontSize: 9, line: 4.3, padding: 2.4, inset: 2, sectionGap: 3, headerFont: 14, headerLine: 6 },
  print: { margin: 15, fontSize: 10, line: 4.8, padding: 3.2, inset: 2, sectionGap: 4, headerFont: 14, headerLine: 6 },
} as const;

/** Partial percentage widths reserve the declared shares rather than treating
 * every unspecified column as another full equal share. Fully specified custom
 * weights are still proportional, including historical weights above 100. */
export function reportVectorColumnWidths(columns: ReportColumn[], width: number): number[] {
  if (!columns.length) return [];
  const explicit = columns.map(column => Number.isFinite(column.width) && column.width! > 0 ? column.width! : undefined);
  const supplied = explicit.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const missing = explicit.filter(value => value === undefined).length;
  const fallback = missing && supplied < 100 ? (100 - supplied) / missing : 100 / columns.length;
  const weights = explicit.map(value => value ?? fallback), total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map(value => value * width / total);
}

export function reportVectorOrientation(doc: ReportDocument, options: ReportPdfLayoutOptions = {}): "portrait" | "landscape" {
  if (options.orientation && options.orientation !== "auto") return options.orientation;
  const margin = PRESETS[options.layout ?? "compact"].margin;
  return doc.tables.some(table => table.columns.length >= 7 || reportVectorColumnWidths(table.columns, 210 - margin * 2).some(width => width < 14))
    ? "landscape" : "portrait";
}

export function reportVectorLayout(pdf: jsPDF, options: ReportPdfLayoutOptions = {}) {
  const preset = PRESETS[options.layout ?? "compact"];
  const width = pdf.internal.pageSize.getWidth(), height = pdf.internal.pageSize.getHeight();
  return { ...preset, width, height, left: preset.margin, right: width - preset.margin,
    contentWidth: width - preset.margin * 2, bottom: height - 19, footerLine: height - 16,
    footerText: height - 11, footerMeta: height - 6, footerFont: 7.5 };
}
