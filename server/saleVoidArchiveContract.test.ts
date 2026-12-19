import { containsCode } from "./fixtures/sourceSyntaxContains";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { SALE_VOID_CUSTOM_REASON, SALE_VOID_REASON_PRESETS } from "../shared/saleVoidReasons";

const root = process.cwd();
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8");

describe("cancelled invoice archive contracts", () => {
  it("offers curated reasons and preserves an explicit custom option", () => {
    expect(SALE_VOID_REASON_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(new Set(SALE_VOID_REASON_PRESETS).size).toBe(SALE_VOID_REASON_PRESETS.length);
    expect(containsCode(SALE_VOID_REASON_PRESETS, "تم تسجيل الفاتورة بالخطأ"), "تم تسجيل الفاتورة بالخطأ").toBe(true);
    expect(SALE_VOID_CUSTOM_REASON).toBe("__custom__");

    const dialogSource = read("client/src/components/SaleVoidDialog.tsx");
    expect(containsCode(dialogSource, "اختر سبباً جاهزاً"), "اختر سبباً جاهزاً").toBe(true);
    expect(containsCode(dialogSource, "سبب آخر — كتابة يدوية"), "سبب آخر — كتابة يدوية").toBe(true);
    expect(containsCode(dialogSource, "selectedReason === SALE_VOID_CUSTOM_REASON"), "selectedReason === SALE_VOID_CUSTOM_REASON").toBe(true);
  });

  it("keeps archive queries permission-protected and strictly scoped to the current store", () => {
    const routerSource = read("server/salesRouter.ts");
    expect(containsCode(routerSource, 'voidArchive: protectedProcedure.use(requirePermission("salesView"))'), 'voidArchive: protectedProcedure.use(requirePermission("salesView"))').toBe(true);
    expect(containsCode(routerSource, "eq(schema.sales.storeId, storeId)"), "eq(schema.sales.storeId, storeId)").toBe(true);
    expect(containsCode(routerSource, 'eq(schema.sales.status, "voided")'), 'eq(schema.sales.status, "voided")').toBe(true);
    expect(containsCode(routerSource, "eq(schema.users.storeId, storeId)"), "eq(schema.users.storeId, storeId)").toBe(true);
    expect(containsCode(routerSource, "eq(schema.hrEmployees.storeId, storeId)"), "eq(schema.hrEmployees.storeId, storeId)").toBe(true);
    expect(containsCode(routerSource, "dateFrom <= value.dateTo"), "dateFrom <= value.dateTo").toBe(true);
  });

  it("supports reason, employee, invoice/customer, and cancellation-date filters", () => {
    const routerSource = read("server/salesRouter.ts");
    expect(containsCode(routerSource, "reason: z.string().trim().max(500).optional()"), "reason: z.string().trim().max(500).optional()").toBe(true);
    expect(containsCode(routerSource, "voidedBy: z.string().trim().max(64).optional()"), "voidedBy: z.string().trim().max(64).optional()").toBe(true);
    expect(containsCode(routerSource, "like(schema.sales.voidReason, `%${reason}%`)"), "like(schema.sales.voidReason, `%${reason}%`)").toBe(true);
    expect(containsCode(routerSource, "eq(schema.sales.voidedBy, voidedBy)"), "eq(schema.sales.voidedBy, voidedBy)").toBe(true);
    expect(containsCode(routerSource, "like(schema.sales.invoiceNumber, pattern)"), "like(schema.sales.invoiceNumber, pattern)").toBe(true);
    expect(containsCode(routerSource, "like(schema.sales.customerName, pattern)"), "like(schema.sales.customerName, pattern)").toBe(true);
    expect(containsCode(routerSource, "like(schema.hrEmployees.name, pattern)"), "like(schema.hrEmployees.name, pattern)").toBe(true);
    expect(containsCode(routerSource, "gte(schema.sales.voidedAt, businessDayStartUtc(input.dateFrom))")).toBe(true);
    expect(containsCode(routerSource, "lt(schema.sales.voidedAt, businessDayEndUtcExclusive(input.dateTo))")).toBe(true);
    expect(containsCode(routerSource, "DATE(${schema.sales.voidedAt})"), "must not filter Baghdad days using the UTC calendar").toBe(false);
  });

  it("renders immutable audit details with responsive loading, error, empty, and pagination states", () => {
    const archiveSource = read("client/src/components/VoidedSalesArchive.tsx");
    const homeSource = read("client/src/pages/Home.tsx");
    expect(containsCode(homeSource, 'registerView === "voided"'), 'registerView === "voided"').toBe(true);
    expect(containsCode(homeSource, "كل أسباب الإلغاء"), "كل أسباب الإلغاء").toBe(true);
    expect(containsCode(homeSource, "كل الموظفين"), "كل الموظفين").toBe(true);
    expect(containsCode(homeSource, "archiveDateInvalid"), "archiveDateInvalid").toBe(true);
    expect(containsCode(homeSource, "راجع نطاق تاريخ الإلغاء"), "راجع نطاق تاريخ الإلغاء").toBe(true);
    expect(containsCode(archiveSource, "سبب الإلغاء"), "سبب الإلغاء").toBe(true);
    expect(containsCode(archiveSource, "voidedByName"), "voidedByName").toBe(true);
    expect(containsCode(archiveSource, "voidedAt"), "voidedAt").toBe(true);
    expect(containsCode(archiveSource, "جارٍ تحميل أرشيف الفواتير الملغاة"), "جارٍ تحميل أرشيف الفواتير الملغاة").toBe(true);
    expect(containsCode(archiveSource, "تعذر تحميل الأرشيف"), "تعذر تحميل الأرشيف").toBe(true);
    expect(containsCode(archiveSource, "لا توجد فواتير ملغاة"), "لا توجد فواتير ملغاة").toBe(true);
    expect(containsCode(archiveSource, "function VoidedAmounts")).toBe(true);
    expect(containsCode(archiveSource, "const dinar = sale.voidedTotalDinar ?? sale.totalPriceDinar ?? 0;")).toBe(true);
    expect(containsCode(archiveSource, "const usd = sale.voidedTotalUSD ?? sale.totalPriceUSD ?? 0;")).toBe(true);
    expect(containsCode(archiveSource, 'dinar.toLocaleString("en-US")')).toBe(true);
    expect(containsCode(archiveSource, 'usd.toLocaleString("en-US")')).toBe(true);
  });
});
