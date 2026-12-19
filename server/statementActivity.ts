import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { AnyMySqlColumn } from "drizzle-orm/mysql-core";
import { z } from "zod";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { db, schema } from "./db";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { userHasPermission } from "./permissionMiddleware";
import { protectedProcedure, router } from "./trpc";

// References only. These amounts are never account movements or balances.
export const STATEMENT_ACTIVITY_SOURCE_LIMIT = 200;
export const STATEMENT_ACTIVITY_DOCUMENT_LIMIT = 500;
export const STATEMENT_ACTIVITY_PAGE_SOURCE_LIMIT = 150;

function canonicalDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1000) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
const dateInput = z.string().refine(canonicalDate, "التاريخ يجب أن يكون تاريخاً صالحاً بصيغة YYYY-MM-DD");
export const statementActivityInput = z.object({
  customerProfileId: z.string().trim().min(1).max(64),
  dateFrom: dateInput.optional(),
  dateTo: dateInput.optional(),
  page: z.number().int().min(0).max(99).optional(),
  expectedStoreId: z.string().trim().min(1).max(64).optional(),
}).strict().refine(value => !value.dateFrom || !value.dateTo || value.dateFrom <= value.dateTo, {
  path: ["dateTo"], message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية",
});

export type StatementActivityDocument = {
  id: string;
  kind: "sale" | "return" | "maintenance";
  date: string;
  reference: string;
  description: string;
  iqd: number | null;
  usd: number | null;
};
export type StatementActivityResult = {
  customerProfileId: string;
  sections: { sales: boolean; returns: boolean; maintenance: boolean };
  documents: StatementActivityDocument[];
  incomplete: boolean;
  // Present only for opt-in paged callers; old input/output stays compatible.
  paging?: { storeId: string; page: number; nextPage: number | null };
  evidenceIncomplete?: boolean;
};
const saleDescriptions: Record<string, string> = {
  cash: "فاتورة بيع نقدي", partial: "فاتورة بيع بدفع جزئي",
  credit: "فاتورة بيع آجل", installment: "فاتورة بيع بالتقسيط",
};
const postedSaleTypes = ["cash", "partial", "credit", "installment"];

export const statementActivityRouter = router({
  documents: protectedProcedure.input(statementActivityInput).query(async ({ ctx, input }): Promise<StatementActivityResult> => {
    // Schema deployment guard precedes every profile/source query. Degraded mode
    // still permits reads; do not use the directory's write-enable switch here.
    if (!customerDirectoryEnabled()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "دليل العملاء غير مفعّل" });
    const storeId = ctx.user.storeId;
    if (!storeId || !storeId.trim() || storeId !== storeId.trim() || storeId === "default") {
      throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
    }
    if (input.expectedStoreId !== undefined && input.expectedStoreId !== storeId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "تغير المتجر؛ أعد فتح الكشف" });
    }
    if (!await userHasPermission(ctx.user, "accountingView")) {
      throw new TRPCError({ code: "FORBIDDEN", message: "ليس لديك صلاحية عرض المحاسبة" });
    }
    const [store] = await db.select({ id: schema.stores.id, isActive: schema.stores.isActive })
      .from(schema.stores).where(and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true))).limit(1);
    if (!store || store.id !== storeId || store.isActive !== true) {
      throw new TRPCError({ code: "FORBIDDEN", message: "المتجر غير فعّال" });
    }
    const [profile] = await db.select({ id: storeCustomers.id, storeId: storeCustomers.storeId })
      .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), eq(storeCustomers.id, input.customerProfileId))).limit(1);
    if (!profile || profile.id !== input.customerProfileId || profile.storeId !== storeId) {
      throw new TRPCError({ code: "NOT_FOUND", message: "ملف العميل غير موجود في متجرك" });
    }
    const [salesView, returnsView, maintenanceView] = await Promise.all(
      (["salesView", "returnsView", "maintenanceView"] as const).map(permission => userHasPermission(ctx.user, permission)),
    );
    // A return discloses its parent sale's ownership; both source grants apply.
    // The workflow flag is the deployment contract for repair profile links.
    const sections = {
      sales: salesView,
      returns: returnsView && salesView,
      maintenance: maintenanceView && customerWorkflowEnabled(),
    };
    const { sales, returns, externalMaintenance: repairs } = schema;
    const bounds = (column: AnyMySqlColumn) => [
      input.dateFrom ? gte(column, input.dateFrom) : undefined,
      input.dateTo ? lte(column, input.dateTo) : undefined,
    ];
    const sourceLimit = input.page === undefined ? STATEMENT_ACTIVITY_SOURCE_LIMIT : STATEMENT_ACTIVITY_PAGE_SOURCE_LIMIT;
    const offset = (input.page ?? 0) * sourceLimit;
    const pageQuery = <T extends { offset: (value: number) => unknown }>(query: T): T | ReturnType<T["offset"]> => input.page === undefined ? query : query.offset(offset) as ReturnType<T["offset"]>;
    // Whitelist projections: never SELECT *, costs, IMEI, contact details, notes,
    // payment/debt identifiers, estimates, or operational receipt metadata.
    // Return ownership is joined in SQL, not derived from a truncated sale page.
    const [saleRows, returnRows, repairRows] = await Promise.all([
      sections.sales ? pageQuery(db.select({
        id: sales.id, storeId: sales.storeId, profileId: sales.customerProfileId,
        date: sales.saleDate, reference: sales.invoiceNumber, type: sales.saleType,
        status: sales.status, iqd: sales.totalPriceDinar, usd: sales.totalPriceUSD,
      }).from(sales).where(and(eq(sales.storeId, storeId), eq(sales.customerProfileId, input.customerProfileId),
        eq(sales.status, "posted"), inArray(sales.saleType, postedSaleTypes), ...bounds(sales.saleDate)))
        .orderBy(desc(sales.saleDate), desc(sales.id)).limit(sourceLimit + 1)) : Promise.resolve([]),
      sections.returns ? pageQuery(db.select({
        id: returns.id, storeId: returns.storeId, saleStoreId: sales.storeId,
        profileId: sales.customerProfileId, saleId: returns.saleId, ownerSaleId: sales.id,
        saleStatus: sales.status, status: returns.status, date: returns.returnDate,
        iqd: returns.refundAmountDinar, usd: returns.refundAmountUSD,
      }).from(returns).innerJoin(sales, and(eq(sales.id, returns.saleId), eq(sales.storeId, storeId)))
        .where(and(eq(returns.storeId, storeId), eq(sales.storeId, storeId), eq(sales.customerProfileId, input.customerProfileId),
          eq(sales.status, "posted"), eq(returns.status, "completed"), ...bounds(returns.returnDate)))
        .orderBy(desc(returns.returnDate), desc(returns.id)).limit(sourceLimit + 1)) : Promise.resolve([]),
      sections.maintenance ? pageQuery(db.select({
        id: repairs.id, storeId: repairs.storeId, profileId: repairs.customerProfileId,
        status: repairs.status, date: repairs.completedDate, iqd: repairs.chargeAmount,
      }).from(repairs).where(and(eq(repairs.storeId, storeId), eq(repairs.customerProfileId, input.customerProfileId),
        inArray(repairs.status, ["completed", "delivered"]), ...bounds(repairs.completedDate)))
        .orderBy(desc(repairs.completedDate), desc(repairs.id)).limit(sourceLimit + 1)) : Promise.resolve([]),
    ]);
    const hasMore = [saleRows, returnRows, repairRows].some(rows => rows.length > sourceLimit);
    let incomplete = !sections.sales || !sections.returns || !sections.maintenance;
    const documents: StatementActivityDocument[] = [];
    const seen = new Set<string>();
    function money(value: unknown): number | null {
      // All selected source columns are persisted integers. NULL/invalid is not
      // zero, and is never converted through an exchange rate or another field.
      if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
      incomplete = true;
      return null;
    }
    function valid(row: { id: string; storeId: string; profileId: string | null; date: string | null }, kind: string): boolean {
      if (!row.id || row.storeId !== storeId || row.profileId !== input.customerProfileId || !canonicalDate(row.date)) {
        incomplete = true;
        return false;
      }
      if ((input.dateFrom && row.date < input.dateFrom) || (input.dateTo && row.date > input.dateTo)) return false;
      const key = `${kind}:${row.id}`;
      if (seen.has(key)) { incomplete = true; return false; }
      seen.add(key);
      return true;
    }
    for (const row of saleRows.slice(0, sourceLimit)) {
      if (row.status !== "posted" || !row.type || !postedSaleTypes.includes(row.type)) continue;
      if (!valid(row, "sale")) continue;
      if (!row.reference?.trim()) { incomplete = true; continue; }
      documents.push({ id: row.id, kind: "sale", date: row.date, reference: row.reference,
        description: saleDescriptions[row.type], iqd: money(row.iqd), usd: money(row.usd) });
    }
    for (const row of returnRows.slice(0, sourceLimit)) {
      if (row.status !== "completed" || row.saleStatus !== "posted") continue;
      if (row.saleStoreId !== storeId || !row.saleId || row.saleId !== row.ownerSaleId) { incomplete = true; continue; }
      if (!valid(row, "return")) continue;
      documents.push({ id: row.id, kind: "return", date: row.date, reference: row.id,
        description: "مستند مرتجع", iqd: money(row.iqd), usd: money(row.usd) });
    }
    for (const row of repairRows.slice(0, sourceLimit)) {
      if (!["completed", "delivered"].includes(row.status)) continue;
      if (!valid(row, "maintenance")) continue;
      // completedDate is the actual source completion day, not receivedDate,
      // createdAt, or today's date. Missing/invalid completion dates are omitted.
      // External repair charges are explicitly whole IQD in the existing
      // maintenance customer-account contract; no USD column/currency is invented.
      documents.push({ id: row.id, kind: "maintenance", date: row.date!, reference: row.id,
        description: "مستند صيانة مكتملة", iqd: money(row.iqd), usd: null });
    }
    documents.sort((a, b) => b.date.localeCompare(a.date) || a.kind.localeCompare(b.kind) || b.id.localeCompare(a.id));
    if (documents.length > STATEMENT_ACTIVITY_DOCUMENT_LIMIT) incomplete = true;
    return { customerProfileId: input.customerProfileId, sections,
      documents: documents.slice(0, STATEMENT_ACTIVITY_DOCUMENT_LIMIT), incomplete: incomplete || hasMore,
      ...(input.page === undefined ? {} : {
        paging: { storeId, page: input.page, nextPage: hasMore && input.page < 99 ? input.page + 1 : null },
        evidenceIncomplete: incomplete || (hasMore && input.page === 99),
      }) };
  }),
});
