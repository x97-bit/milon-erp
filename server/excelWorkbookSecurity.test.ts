import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addWorksheetFromRows,
  createExcelWorkbook,
  sanitizeSpreadsheetText,
  worksheetToObjectRows,
} from "../client/src/utils/excelWorkbook";

describe("ExcelJS export and import security", () => {
  it("neutralises strings that spreadsheet applications could execute as formulas", () => {
    expect(sanitizeSpreadsheetText("=WEBSERVICE(\"https://example.invalid\")")).toBe("'=WEBSERVICE(\"https://example.invalid\")");
    expect(sanitizeSpreadsheetText(" +SUM(1,2)")).toBe("' +SUM(1,2)");
    expect(sanitizeSpreadsheetText("@malicious-reference")).toBe("'@malicious-reference");
    expect(sanitizeSpreadsheetText("Milon ERP")).toBe("Milon ERP");
  });

  it("writes safe cell values and reads the first-row headers without evaluating formulas", async () => {
    const workbook = await createExcelWorkbook();
    const worksheet = addWorksheetFromRows(
      workbook,
      "Inventory",
      [
        ["Model", "IMEI", "Notes"],
        ["iPhone", "352396471872693", "=HYPERLINK(\"https://example.invalid\")"],
      ],
      [24, 20, 32],
    );

    expect(worksheet.getCell("C2").value).toBe("'=HYPERLINK(\"https://example.invalid\")");
    expect(worksheetToObjectRows(worksheet)).toEqual([
      {
        Model: "iPhone",
        IMEI: "352396471872693",
        Notes: "'=HYPERLINK(\"https://example.invalid\")",
      },
    ]);
    expect((await workbook.xlsx.writeBuffer()).byteLength).toBeGreaterThan(1_000);
  });

  it("keeps the unpatched SheetJS package out of source and production dependencies", () => {
    const packageJson = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const inventorySource = readFileSync(new URL("../client/src/pages/Inventory.tsx", import.meta.url), "utf8") + readFileSync(new URL("../client/src/hooks/v4containerInventoryImport.ts", import.meta.url), "utf8");
    const reportSource = readFileSync(new URL("../client/src/utils/reportExports.ts", import.meta.url), "utf8");

    expect(packageJson).not.toMatch(/"xlsx"\s*:/);
    expect(inventorySource).not.toContain("import('xlsx')");
    expect(reportSource).not.toContain('import("xlsx")');
    expect(inventorySource).toContain("worksheetToObjectRows");
    expect(reportSource).toContain("createExcelJsFacade");
  });
});
