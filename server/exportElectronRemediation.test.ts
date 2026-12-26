import { containsCode } from "./fixtures/sourceSyntaxContains";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizeSpreadsheetText } from "../client/src/utils/excelWorkbook";

const source = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), "utf8");

describe("export and Electron remediation", () => {
  it("escapes account-statement print text and neutralizes formula-leading CSV cells", () => {
    const accountStatements = source("client/src/pages/AccountStatements.tsx");

    expect(containsCode(accountStatements, 'import { sanitizeSpreadsheetText } from "@/utils/excelWorkbook";'), 'import { sanitizeSpreadsheetText } from "@/utils/excelWorkbook";').toBe(true);
    expect(containsCode(accountStatements, "const escapeHTML = (value: unknown)"), "const escapeHTML = (value: unknown)").toBe(true);
    expect(containsCode(accountStatements, "${escapeHTML(subtitle)}"), "${escapeHTML(subtitle)}").toBe(true);
    expect(containsCode(accountStatements, "row.map(cell => `<td>${escapeHTML(cell)}</td>`)"), "row.map(cell => `<td>${escapeHTML(cell)}</td>`)").toBe(true);
    expect(containsCode(accountStatements, 'sanitizeSpreadsheetText(String(value ?? ""))'), 'sanitizeSpreadsheetText(String(value ?? ""))').toBe(true);
    expect(accountStatements).not.toContain('<span class="${t.');

    expect(sanitizeSpreadsheetText("\t=SUM(1,2)")).toBe("'\t=SUM(1,2)");
    expect(sanitizeSpreadsheetText(" <img src=x>")).toBe(" <img src=x>");
  });

  it("escapes report-derived HTML values and continues to use the formula-safe workbook facade", () => {
    const reportExports = source("client/src/utils/reportExports.ts");

    expect(containsCode(reportExports, "const escapeHTML = (value: unknown)"), "const escapeHTML = (value: unknown)").toBe(true);
    expect(containsCode(reportExports, "${escapeHTML(storeName)}"), "${escapeHTML(storeName)}").toBe(true);
    expect(containsCode(reportExports, "${escapeHTML(name)}</td>"), "${escapeHTML(name)}</td>").toBe(true);
    expect(containsCode(reportExports, "${escapeHTML(e.name)}</td>"), "${escapeHTML(e.name)}</td>").toBe(true);
    expect(containsCode(reportExports, "${escapeHTML(item.productName)}</td>"), "${escapeHTML(item.productName)}</td>").toBe(true);
    expect(containsCode(reportExports, "${escapeHTML(d.dailyReportDate)}</div>"), "${escapeHTML(d.dailyReportDate)}</div>").toBe(true);
    expect(containsCode(reportExports, "createExcelJsFacade"), "createExcelJsFacade").toBe(true);
    expect(reportExports).not.toContain('import("xlsx")');
  });

  it("uses the real password mutation and does not display success before a successful result", () => {
    const profile = source("client/src/pages/Profile.tsx");

    expect(containsCode(profile, "trpc.users.changePassword.useMutation()"), "trpc.users.changePassword.useMutation()").toBe(true);
    expect(containsCode(profile, "await changePassword.mutateAsync({"), "await changePassword.mutateAsync({").toBe(true);
    expect(containsCode(profile, "if (!result.success)"), "if (!result.success)").toBe(true);
    expect(profile).not.toContain('currentPassword !== "admin"');
    expect(containsCode(profile, "disabled={isPasswordPending}"), "disabled={isPasswordPending}").toBe(true);
  });

  it("removes generic renderer-controlled filesystem IPC and binds backup writes to a trusted dialog selection", () => {
    const main = source("electron/main.cjs");
    const preload = source("electron/preload.cjs");

    expect(containsCode(main, "function isTrustedRenderer(event)"), "function isTrustedRenderer(event)").toBe(true);
    expect(containsCode(main, "event.sender !== mainWindow.webContents"), "event.sender !== mainWindow.webContents").toBe(true);
    expect(containsCode(main, "const parsed = new URL(url)")).toBe(true);
    expect(containsCode(main, "!parsed.username && !parsed.password && parsed.origin === APP_URL")).toBe(true);
    expect(containsCode(main, "const APP_URL = nativeAcceptance?.origin ?? (isDev ? DEV_URL : PROD_URL)")).toBe(true);
    expect(containsCode(main, "return isAppURL(senderUrl) && isAppURL(event.sender.getURL())")).toBe(true);
    expect(containsCode(main, "pendingBackupExports.set(sender.id, request)"), "pendingBackupExports.set(sender.id, request)").toBe(true);
    expect(containsCode(main, "const pending = pendingBackupExports.get(event.sender.id)"), "const pending = pendingBackupExports.get(event.sender.id)").toBe(true);
    expect(containsCode(main, "serializeBackupData(data)"), "serializeBackupData(data)").toBe(true);
    expect(main).not.toContain("ipcMain.handle('save-file'");
    expect(main).not.toContain("ipcMain.handle('read-file'");
    expect(main).not.toContain("ipcMain.handle('show-save-dialog'");
    expect(main).not.toContain("ipcMain.handle('show-open-dialog'");
    expect(preload).not.toContain("saveFile:");
    expect(preload).not.toContain("readFile:");
    expect(preload).not.toContain("showSaveDialog:");
    expect(preload).not.toContain("showOpenDialog:");
  });
});
