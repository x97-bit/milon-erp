import { escapeReportHtml } from "./reportExports";
import {
  unifiedSnapshotLines,
  unifiedLineFields,
  unifiedLineValue,
  unifiedMetadata,
  withFreshUnifiedExport,
  type UnifiedExportSnapshot,
} from "./unifiedReportModel";
import { unifiedWords } from "./unifiedReportWords";

/** ExcelJS string cells are literal strings, including =, +, -, @ and control-prefixed input. Never assign formula objects or hyperlinks. */
export async function buildUnifiedWorkbook(snapshot: UnifiedExportSnapshot) {
  const module = await import("exceljs"),
    Excel = module.default ?? module;
  const workbook = new Excel.Workbook(),
    { report, filters, lang } = snapshot,
    l = unifiedWords(lang);
  workbook.creator = "X-Milon ERP";
  workbook.title = l.title;
  const summary = workbook.addWorksheet(l.summary.slice(0, 31));
  unifiedMetadata(report, filters, lang, snapshot.scope === "all-filtered").forEach(cells =>
    summary.addRow(cells)
  );
  const rows = workbook.addWorksheet(l.rows.slice(0, 31));
  rows.addRow(unifiedLineFields.map(field => l[field]));
  unifiedSnapshotLines(snapshot).forEach(line =>
    rows.addRow(
      unifiedLineFields.map(field => unifiedLineValue(line, field, lang))
    )
  );
  rows.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: unifiedLineFields.length },
  };
  workbook.eachSheet(sheet => {
    sheet.views = [{ rightToLeft: lang !== "en", state: "frozen", ySplit: 1 }];
    sheet.pageSetup = {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    };
    sheet.columns.forEach(column => {
      column.width = 26;
    });
    sheet.eachRow((row, index) => {
      row.alignment = {
        wrapText: true,
        vertical: "top",
        readingOrder: lang === "en" ? "ltr" : "rtl",
      };
      row.eachCell(cell => {
        cell.numFmt = "@";
      });
      row.font = { color: { argb: "FF000000" }, bold: index === 1 };
    });
  });
  return workbook;
}
export function buildUnifiedPrintHtml(snapshot: UnifiedExportSnapshot): string {
  const { report, filters, lang } = snapshot,
    l = unifiedWords(lang),
    e = escapeReportHtml;
  const metadata = unifiedMetadata(report, filters, lang, snapshot.scope === "all-filtered");
  const totals = metadata.filter(row => row[0] === l.summary).map(row => row.slice(1));
  const table = (rows: string[][], header = false) =>
    `<table>${rows.map((row, index) => `<tr>${row.map(cell => (index === 0 && header ? `<th scope="col">${e(cell)}</th>` : `<td>${e(cell)}</td>`)).join("")}</tr>`).join("")}</table>`;
  return `<!doctype html><html lang="${lang}" dir="${lang === "en" ? "ltr" : "rtl"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${e(l.title)} — ${e(report.party.code)}</title><style>@page{size:A4 landscape;margin:12mm}body{font:12px Cairo,Arial,sans-serif;color:#000;background:#fff;line-height:1.6}h1{font-size:23px}table{width:100%;border-collapse:collapse;margin:15px 0;table-layout:fixed}td,th{border:1px solid #d8d4cd;padding:6px;text-align:start;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap;font-variant-numeric:tabular-nums}th{background:#efede7}tr{break-inside:avoid}p{overflow-wrap:anywhere;white-space:pre-wrap}</style></head><body><h1>${e(l.title)} — ${e(report.party.name)}</h1>${table(metadata.filter(row => row[0] !== l.summary))}${totals.length ? `<h2>${e(l.summary)}</h2>${table([[l.currency, l.label, l.amount], ...totals], true)}` : ""}<h2>${e(l.rows)}</h2>${table([unifiedLineFields.map(field => l[field]), ...unifiedSnapshotLines(snapshot).map(line => unifiedLineFields.map(field => unifiedLineValue(line, field, lang)))], true)}${unifiedSnapshotLines(snapshot).length ? "" : `<p>${e(l.noRows)}</p>`}</body></html>`;
}
export function unifiedExportFilename(snapshot: UnifiedExportSnapshot): string {
  const safe =
    snapshot.report.party.id.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64) ||
    "party";
  return snapshot.scope === "all-filtered"
    ? `unified-${safe}-all-filtered.xlsx`
    : `unified-${safe}-page-${snapshot.filters.page}.xlsx`;
}
export async function downloadUnifiedExcel(
  snapshot: UnifiedExportSnapshot,
  isCurrent: () => boolean
): Promise<boolean> {
  return withFreshUnifiedExport(
    snapshot,
    isCurrent,
    async () => {
      const workbook = await buildUnifiedWorkbook(snapshot);
      return new Uint8Array(await workbook.xlsx.writeBuffer());
    },
    bytes => {
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = unifiedExportFilename(snapshot);
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  );
}
/** Open synchronously for popup policy, then verify again after fonts and before printing. */
export async function printUnifiedPage(
  snapshot: UnifiedExportSnapshot,
  isCurrent: () => boolean,
  reservedPopup?: Window
): Promise<boolean> {
  if (!isCurrent()) {
    if (reservedPopup && !reservedPopup.closed) reservedPopup.close();
    return false;
  }
  const popup = reservedPopup ?? openUnifiedPrintPopup();
  try {
    popup.document.open();
    popup.document.write(buildUnifiedPrintHtml(snapshot));
    popup.document.close();
    if (popup.document.fonts?.ready) await popup.document.fonts.ready;
    if (!isCurrent()) {
      if (!popup.closed) popup.close();
      return false;
    }
    if (popup.closed) return false;
    popup.focus();
    popup.print();
    return true;
  } catch (error) {
    if (!popup.closed) popup.close();
    throw error;
  }
}

/** Reserve during the explicit click, before any asynchronous request. */
export function openUnifiedPrintPopup(): Window {
  const popup = window.open("", "_blank");
  if (!popup) throw new Error("UNIFIED_POPUP_BLOCKED");
  popup.opener = null;
  return popup;
}
