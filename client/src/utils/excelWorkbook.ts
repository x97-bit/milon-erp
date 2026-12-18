export type SpreadsheetValue = string | number | boolean | Date | null | undefined;
export type SpreadsheetRow = SpreadsheetValue[];

type ExcelWorkbook = import("exceljs").Workbook;
type ExcelWorksheet = import("exceljs").Worksheet;
type ExcelCellValue = import("exceljs").CellValue;

export async function createExcelWorkbook() {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Milon ERP";
  workbook.created = new Date();
  return workbook;
}

export function sanitizeSpreadsheetText(value: string) {
  return /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
}

function safeCellValue(value: SpreadsheetValue): ExcelCellValue {
  if (typeof value === "string") return sanitizeSpreadsheetText(value);
  return value ?? "";
}

export function addWorksheetFromRows(
  workbook: ExcelWorkbook,
  name: string,
  rows: SpreadsheetRow[],
  widths: number[],
) {
  const worksheet = workbook.addWorksheet(name, {
    views: [{ rightToLeft: true, showGridLines: false }],
  });

  rows.forEach((values) => {
    worksheet.addRow(values.map(safeCellValue));
  });

  widths.forEach((width, index) => {
    worksheet.getColumn(index + 1).width = width;
  });

  worksheet.eachRow((row) => {
    row.alignment = { vertical: "middle", wrapText: true };
  });

  return worksheet;
}

export async function downloadExcelWorkbook(workbook: ExcelWorkbook, filename: string) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function cellValueToText(value: ExcelCellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().split("T")[0] ?? "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if ("richText" in value) return value.richText.map((entry) => entry.text).join("");
  if ("text" in value) return String(value.text ?? "");
  if ("result" in value) {
    const result = value.result;
    return typeof result === "string" || typeof result === "number" || typeof result === "boolean"
      ? String(result)
      : "";
  }
  return "";
}

export function worksheetToObjectRows(worksheet: ExcelWorksheet) {
  const headers = new Map<number, string>();
  worksheet.getRow(1).eachCell({ includeEmpty: false }, (cell, columnNumber) => {
    headers.set(columnNumber, cellValueToText(cell.value).trim());
  });

  const rows: Array<Record<string, string>> = [];
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const record: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((header, columnNumber) => {
      if (!header) return;
      const value = cellValueToText(row.getCell(columnNumber).value).trim();
      if (value) hasValue = true;
      record[header] = value;
    });
    if (hasValue) rows.push(record);
  }
  return rows;
}

type StagedWorksheet = {
  rows: SpreadsheetRow[];
  "!cols"?: Array<{ wch?: number }>;
};

export async function createExcelJsFacade() {
  const { default: ExcelJS } = await import("exceljs");
  return {
    utils: {
      book_new() {
        const workbook = new ExcelJS.Workbook();
        workbook.creator = "Milon ERP";
        workbook.created = new Date();
        return workbook;
      },
      aoa_to_sheet(rows: SpreadsheetRow[]): StagedWorksheet {
        return { rows };
      },
      book_append_sheet(workbook: ExcelWorkbook, staged: StagedWorksheet, name: string) {
        const widths = staged["!cols"]?.map((column) => column.wch ?? 16)
          ?? Array.from({ length: Math.max(1, ...staged.rows.map((row) => row.length)) }, () => 16);
        addWorksheetFromRows(workbook, name, staged.rows, widths);
      },
    },
    writeFile: downloadExcelWorkbook,
  };
}
