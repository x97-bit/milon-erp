import { z } from "zod";
import { and, asc, desc, eq, getTableColumns, gte, lte, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type * as Schema from "../drizzle/schema";
import { normalizeSalesRegisterSearch1218, type SalesRegisterSummary1218 } from "../shared/salesRegister1218";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";

function canonicalDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(canonicalDate, "تاريخ غير صالح");

/** New fields are optional: existing sales.list callers retain defaults and response shape. */
export const salesRegisterInputSchema1218 = z.object({
  page: z.number().int().min(1).default(1).optional(),
  limit: z.number().int().min(1).max(200).default(100).optional(),
  status: z.enum(["posted", "voided", "all"]).default("posted").optional(),
  search: z.string().trim().max(120).optional(),
  saleType: z.enum(["all", "cash", "credit", "partial", "installment", "delivery"]).optional(),
  dateFrom: dateSchema.optional(),
  dateTo: dateSchema.optional(),
  sortBy: z.enum(["createdAt", "saleDate", "invoiceNumber", "customerName", "sellerName", "totalPriceDinar"]).optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  includeSummary: z.boolean().optional(),
}).refine(value => !value.dateFrom || !value.dateTo || value.dateFrom <= value.dateTo, {
  message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية", path: ["dateTo"],
});
export type SalesRegisterInput1218 = z.infer<typeof salesRegisterInputSchema1218>;
type Tables = Pick<typeof Schema, "sales" | "saleItems">;

function normalizedText(column: SQLWrapper): SQL {
  let expression = sql`LOWER(COALESCE(${column}, ''))`;
  for (let digit = 0; digit < 10; digit++) {
    expression = sql`REPLACE(REPLACE(${expression}, ${String.fromCharCode(0x0660 + digit)}, ${String(digit)}), ${String.fromCharCode(0x06f0 + digit)}, ${String(digit)})`;
  }
  return expression;
}
function literalContains(column: Parameters<typeof normalizedText>[0], search: string): SQL {
  // LOCATE has no LIKE wildcards/escape mode: %, _, backslashes and quotes are literal bound data.
  return sql`LOCATE(${search}, ${normalizedText(column)}) > 0`;
}

export function buildSalesRegisterWhere1218(tables: Tables, storeId: string, input?: SalesRegisterInput1218) {
  const { sales, saleItems } = tables;
  const conditions: SQL[] = [eq(sales.storeId, storeId)];
  const status = input?.status ?? "posted";
  if (status !== "all") conditions.push(eq(sales.status, status));
  if (input?.saleType && input.saleType !== "all") conditions.push(eq(sales.saleType, input.saleType));
  if (input?.dateFrom) conditions.push(gte(sales.saleDate, input.dateFrom));
  if (input?.dateTo) conditions.push(lte(sales.saleDate, input.dateTo));
  const search = normalizeSalesRegisterSearch1218(input?.search ?? "");
  if (search) {
    const fields = [sales.invoiceNumber, sales.customerName, sales.sellerName, sales.customerPhone, sales.saleDate];
    const matches: SQL[] = fields.map(column => literalContains(column, search));
    matches.push(literalContains(sql`CAST(${sales.totalPriceDinar} AS CHAR)`, search));
    // A formatted phone query also matches stored Arabic/Persian digits and common separators.
    if (/^[+\d\s().\-–—/]+$/.test(search)) {
      const digits = search.replace(/\D/g, "");
      if (digits) {
        let phone = normalizedText(sales.customerPhone);
        for (const separator of [" ", "-", "+", "(", ")", ".", "/", "–", "—", "\t", "\n", "\r", "\u00a0"]) {
          phone = sql`REPLACE(${phone}, ${separator}, '')`;
        }
        matches.push(sql`LOCATE(${digits}, ${phone}) > 0`);
      }
    }
    // EXISTS prevents duplicate invoice/count rows when multiple lines match.
    // Both saleId and storeId are correlated: a foreign tenant's item can never match.
    matches.push(sql`EXISTS (SELECT 1 FROM ${saleItems} WHERE ${saleItems.saleId} = ${sales.id}
      AND ${saleItems.storeId} = ${sales.storeId} AND ${saleItems.storeId} = ${storeId}
      AND (${or(...[saleItems.name, saleItems.model, saleItems.imei, saleItems.color, saleItems.storage].map(column => literalContains(column, search))) }))`);
    conditions.push(or(...matches)!);
  }
  return and(...conditions)!;
}

export function buildSalesRegisterOrder1218(tables: Tables, input?: SalesRegisterInput1218): SQL[] {
  const field = input?.sortBy ?? "createdAt";
  const direction = input?.sortDirection ?? "desc";
  const order = direction === "asc" ? asc : desc;
  // Fixed column allowlist; no raw user SQL. Unique id resolves every primary-key tie.
  return [order(tables.sales[field]), order(tables.sales.id)];
}

function summaryFields(tables: Tables) {
  // Drizzle removes column table qualifiers inside single-table SELECT expressions.
  // Explicit fixed identifiers preserve the correlated subquery's tenant boundary.
  const column = (table: "sales" | "sale_items" | "exchanges" | "customer_guest_sales", name: string) => sql`${sql.identifier(table)}.${sql.identifier(name)}`;
  // The direct column property survives the legacy runtime projection. Check the
  // identity-read gate AND projected columns before touching optional physical SQL.
  // Names/phones are display snapshots, never evidence of customer identity.
  const profileId = customerDirectoryEnabled() && getTableColumns(tables.sales).customerProfileId
    ? sql`NULLIF(TRIM(${column("sales", "customer_profile_id")}), '')` : null;
  const confirmedGuest = profileId && customerWorkflowEnabled()
    ? sql`EXISTS (SELECT 1 FROM ${sql.identifier("customer_guest_sales")} WHERE ${column("customer_guest_sales", "store_id")} = ${column("sales", "store_id")} AND ${column("customer_guest_sales", "sale_id")} = ${column("sales", "id")})` : null;
  return {
    totalDinar: sql<number>`COALESCE(SUM(${column("sales", "totalPriceDinar")}), 0)`,
    totalUSD: sql<number>`COALESCE(SUM(${column("sales", "totalPriceUSD")}), 0)`,
    uniqueCustomers: profileId ? sql<number>`COUNT(DISTINCT ${profileId})` : sql<number>`0`,
    guestInvoiceCount: confirmedGuest ? sql<number>`COUNT(CASE WHEN ${profileId} IS NULL AND ${confirmedGuest} THEN 1 END)` : sql<number>`0`,
    // Subtract confirmed guests after reading the aggregates, avoiding a second EXISTS.
    unprofiledInvoiceCount: profileId ? sql<number>`COUNT(CASE WHEN ${profileId} IS NULL THEN 1 END)` : sql<number>`COUNT(*)`,
    uniqueSellers: sql<number>`COUNT(DISTINCT ${column("sales", "sellerName")})`,
    totalDevicesSold: sql<number>`COALESCE(SUM((SELECT COALESCE(SUM(GREATEST(0, ${column("sale_items", "quantity")} - ${column("sale_items", "returned_quantity")})), 0) FROM ${sql.identifier("sale_items")}
      WHERE ${column("sale_items", "sale_id")} = ${column("sales", "id")} AND ${column("sale_items", "store_id")} = ${column("sales", "store_id")}
      AND NOT EXISTS (SELECT 1 FROM ${sql.identifier("exchanges")} WHERE ${column("exchanges", "store_id")} = ${column("sales", "store_id")}
        AND ${column("exchanges", "saleId")} = ${column("sales", "id")} AND ${column("exchanges", "originalItemId")} = ${column("sale_items", "id")} AND ${column("exchanges", "status")} = 'completed'))), 0)`,
  };
}

/** Read count/optional matching aggregates first, then ORDER BY/LIMIT/OFFSET the same predicate. */
export async function readSalesRegisterPage1218(executor: { select: (...args: any[]) => any }, tables: Tables, storeId: string, input?: SalesRegisterInput1218) {
  const limit = input?.limit ?? 100;
  const where = buildSalesRegisterWhere1218(tables, storeId, input);
  const fields = { count: sql<number>`COUNT(*)`, ...(input?.includeSummary ? summaryFields(tables) : {}) };
  const [aggregate] = await executor.select(fields).from(tables.sales).where(where);
  const total = Number(aggregate?.count ?? 0);
  const totalPages = Math.ceil(total / limit);
  const page = totalPages ? Math.min(input?.page ?? 1, totalPages) : 1;
  const pagination = { page, limit, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 };
  const summary: SalesRegisterSummary1218 | undefined = input?.includeSummary ? {
    scope: "matching_invoices", amountBasis: "recorded_invoice_value", quantityBasis: "remaining_invoice_units",
    customerIdentityBasis: "linked_customer_profile_id",
    totalSales: total,
    totalDinar: Number(aggregate?.totalDinar ?? 0), totalUSD: Number(aggregate?.totalUSD ?? 0),
    uniqueCustomers: Number(aggregate?.uniqueCustomers ?? 0), guestInvoiceCount: Number(aggregate?.guestInvoiceCount ?? 0),
    unlinkedInvoiceCount: Math.max(0, Number(aggregate?.unprofiledInvoiceCount ?? 0) - Number(aggregate?.guestInvoiceCount ?? 0)),
    uniqueSellers: Number(aggregate?.uniqueSellers ?? 0),
    totalDevicesSold: Number(aggregate?.totalDevicesSold ?? 0),
  } : undefined;
  const rows: Array<typeof tables.sales.$inferSelect> = total > 0
    ? await executor.select().from(tables.sales).where(where)
      .orderBy(...buildSalesRegisterOrder1218(tables, input)).limit(limit).offset((page - 1) * limit)
    : [];
  return { rows, pagination, ...(summary ? { summary } : {}) };
}
