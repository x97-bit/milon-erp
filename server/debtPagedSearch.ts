import { and, asc, desc, eq, gte, lt, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../drizzle/schema";
import type { db } from "./db";
import { businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { isCanonicalFinancialDate } from "../shared/financialStatementCalculations";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerDirectoryEnabled } from "./customerProfileGate";

export const DEBT_SEARCH_AGING_BUCKETS = ["no_due", "not_due", "today", "1_7", "8_30", "31_60", "61_90", "over_90", "paid"] as const;
const optionalDate = z.string().optional().refine(value => value === undefined || isCanonicalFinancialDate(value), {
  message: "التاريخ يجب أن يكون صحيحاً بصيغة YYYY-MM-DD",
});

/** A separate screen contract: no tenant override, arbitrary SQL sort, or client clock. */
export const debtPagedSearchInput = z.object({
  page: z.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(200).default(""),
  direction: z.enum(["all", "receivable", "payable"]).default("all"),
  status: z.enum(["all", "active", "paid", "overdue"]).default("all"),
  currency: z.enum(["all", "IQD", "USD"]).default("all"),
  aging: z.enum(["all", ...DEBT_SEARCH_AGING_BUCKETS]).default("all"),
  dateBasis: z.enum(["created", "due"]).default("created"),
  dateFrom: optionalDate,
  dateTo: optionalDate,
  creator: z.string().trim().max(255).default(""),
  document: z.enum(["all", "sale", "repair", "purchase", "none"]).default("all"),
  sortField: z.enum(["createdAt", "customerName", "totalAmount", "remainingAmount"]).default("createdAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
}).strict().superRefine((input, issue) => {
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo) {
    issue.addIssue({ code: z.ZodIssueCode.custom, path: ["dateTo"], message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية" });
  }
});
export type DebtPagedSearchInput = z.output<typeof debtPagedSearchInput>;
type Reader = Pick<typeof db, "select">;

/** Owner-only caller exposes names from this store, including former account creators. */
export async function readDebtSearchCreators(reader: Reader, storeId: string) {
  return reader.select({ creator: schema.debts.userId, name: schema.users.name }).from(schema.debts)
    .leftJoin(schema.users, and(eq(schema.users.openId, schema.debts.userId), eq(schema.users.storeId, storeId)))
    .where(eq(schema.debts.storeId, storeId)).groupBy(schema.debts.userId, schema.users.name)
    .orderBy(asc(schema.users.name), asc(schema.debts.userId));
}

export function normalizeDebtSearchPhone(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit) >= 0
    ? "٠١٢٣٤٥٦٧٨٩".indexOf(digit) : "۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[\s+()./\-\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

/** ! is the explicit LIKE escape, so %, _ and ! are literal search text. */
export function debtSearchLikePattern(value: string): string {
  return `%${value.toLowerCase().replace(/[!%_]/g, char => `!${char}`)}%`;
}

export function debtPhoneExpression(): SQL {
  let value: SQL = sql`coalesce(${schema.debts.customerPhone}, '')`;
  for (const digits of ["٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹"]) {
    for (let index = 0; index < digits.length; index++) value = sql`replace(${value}, ${digits[index]}, ${String(index)})`;
  }
  for (const separator of [" ", "\t", "\n", "\r", "+", "(", ")", ".", "/", "-", "\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069"]) {
    value = sql`replace(${value}, ${separator}, '')`;
  }
  return value;
}

/** Validate calendar strings without STR_TO_DATE on impossible legacy dates. */
export function debtSearchDueDay(): SQL<string | null> {
  const due = schema.debts.dueDate;
  return sql<string | null>`case when ${due} regexp '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and substring(${due}, 6, 2) between '01' and '12'
    and substring(${due}, 9, 2) between '01' and '31'
    then case when substring(${due}, 9, 2) <= date_format(last_day(concat(substring(${due}, 1, 7), '-01')), '%d')
      then ${due} else null end else null end`;
}

export function debtSearchAging(today: string): SQL<string> {
  const due = debtSearchDueDay();
  return sql<string>`case when ${schema.debts.status} = 'paid' then 'paid'
    when ${due} is null then 'no_due'
    when ${due} > ${today} then 'not_due'
    when ${due} = ${today} then 'today'
    when datediff(${today}, ${due}) <= 7 then '1_7'
    when datediff(${today}, ${due}) <= 30 then '8_30'
    when datediff(${today}, ${due}) <= 60 then '31_60'
    when datediff(${today}, ${due}) <= 90 then '61_90' else 'over_90' end`;
}
const directionExpression = () => sql<string>`case when ${schema.debts.direction} = 'payable' then 'payable' else 'receivable' end`;

/** Correlated existence, never joins that multiply balances or unscoped child scans. */
export function debtSearchWhere(input: DebtPagedSearchInput, storeId: string, today: string, currentCustomerName = false): SQL {
  const conditions: Array<SQL | undefined> = [eq(schema.debts.storeId, storeId)];
  if (input.direction !== "all") conditions.push(eq(directionExpression(), input.direction));
  if (input.status !== "all") conditions.push(eq(schema.debts.status, input.status));
  if (input.currency !== "all") conditions.push(eq(schema.debts.currency, input.currency));
  if (input.creator) conditions.push(eq(schema.debts.userId, input.creator));
  if (input.search) {
    const pattern = debtSearchLikePattern(input.search);
    const phone = normalizeDebtSearchPhone(input.search);
    // Caller proves the same debt-management authority as accountOptions. OFF
    // never references the undeployed profile column/table. Keep outer columns
    // qualified: Drizzle's single-table SELECT otherwise strips their table name.
    const currentName = currentCustomerName && customerDirectoryEnabled()
      ? sql`or exists (select 1 from ${storeCustomers}
          where ${storeCustomers.id} = ${sql.raw("`debts`.`customer_profile_id`")}
            and ${storeCustomers.storeId} = ${storeId}
            and ${storeCustomers.storeId} = ${sql.raw("`debts`.`store_id`")}
            and lower(${storeCustomers.name}) like ${pattern} escape '!')`
      : sql``;
    conditions.push(sql`(lower(${schema.debts.id}) like ${pattern} escape '!'
      or lower(${schema.debts.customerName}) like ${pattern} escape '!'
      or lower(${schema.debts.description}) like ${pattern} escape '!'
      or lower(${schema.debts.customerPhone}) like ${pattern} escape '!'
      ${currentName}
      ${/^[0-9]+$/.test(phone) ? sql`or ${debtPhoneExpression()} like ${debtSearchLikePattern(phone)} escape '!'` : sql``})`);
  }
  if (input.dateFrom || input.dateTo) {
    if (input.dateBasis === "due") {
      const due = debtSearchDueDay();
      if (input.dateFrom) conditions.push(gte(due, input.dateFrom));
      if (input.dateTo) conditions.push(lte(due, input.dateTo));
    } else {
      if (input.dateFrom) conditions.push(gte(schema.debts.createdAt, businessDayStartUtc(input.dateFrom)));
      if (input.dateTo) conditions.push(lt(schema.debts.createdAt, businessDayEndUtcExclusive(input.dateTo)));
    }
  }
  if (input.aging !== "all") conditions.push(eq(debtSearchAging(today), input.aging));
  if (input.document !== "all") {
    const sale = sql`exists (select 1 from ${schema.debtTransactions} where ${schema.debtTransactions.debtId} = ${schema.debts.id}
      and ${schema.debtTransactions.saleId} is not null and ${schema.debtTransactions.saleId} <> '')`;
    const repair = sql`exists (select 1 from ${schema.debtTransactions} where ${schema.debtTransactions.debtId} = ${schema.debts.id}
      and ${schema.debtTransactions.externalMaintenanceId} is not null and ${schema.debtTransactions.externalMaintenanceId} <> '')`;
    const purchase = sql`exists (select 1 from ${schema.customerPurchases} where ${schema.customerPurchases.debtId} = ${schema.debts.id}
      and ${schema.customerPurchases.storeId} = ${storeId})`;
    conditions.push(input.document === "sale" ? sale : input.document === "repair" ? repair : input.document === "purchase" ? purchase
      : sql`not ${sale} and not ${repair} and not ${purchase}`);
  }
  return and(...conditions)!;
}

export interface DebtSearchAggregateRow {
  direction: string | null;
  currency: string | null;
  aging: string;
  count: number | string;
  remaining: number | string | null;
  paid: number | string | null;
}
const blankGroup = () => ({ count: 0,
  receivable: { remainingIQD: 0, remainingUSD: 0, paidIQD: 0, paidUSD: 0 },
  payable: { remainingIQD: 0, remainingUSD: 0, paidIQD: 0, paidUSD: 0 },
});

/** SQL sums DECIMAL amounts exactly; convert only the final, currency-separated sums. */
export function summarizeDebtSearchGroups(rows: DebtSearchAggregateRow[]) {
  const total = blankGroup();
  const buckets = Object.fromEntries(DEBT_SEARCH_AGING_BUCKETS.map(key => [key, blankGroup()])) as Record<typeof DEBT_SEARCH_AGING_BUCKETS[number], ReturnType<typeof blankGroup>>;
  let unsupportedCurrencies = 0;
  for (const row of rows) {
    const bucket = buckets[row.aging as keyof typeof buckets];
    if (!bucket) throw new Error("Invalid debt aging aggregate");
    const count = Number(row.count);
    total.count += count; bucket.count += count;
    if (row.currency !== "IQD" && row.currency !== "USD") { unsupportedCurrencies += count; continue; }
    const direction = row.direction === "payable" ? "payable" : "receivable";
    const remainingKey = row.currency === "USD" ? "remainingUSD" : "remainingIQD";
    const paidKey = row.currency === "USD" ? "paidUSD" : "paidIQD";
    for (const target of [total, bucket]) {
      // Add rounded minor units instead of repeated binary decimal addition.
      target[direction][remainingKey] = (Math.round(target[direction][remainingKey] * 100) + Math.round(Number(row.remaining || 0) * 100)) / 100;
      target[direction][paidKey] = (Math.round(target[direction][paidKey] * 100) + Math.round(Number(row.paid || 0) * 100)) / 100;
    }
  }
  return { total, buckets, unsupportedCurrencies };
}

/** Caller wraps both reads in one read-only transaction/snapshot. No latest-N cap. */
export async function readDebtSearchPage(reader: Reader, input: DebtPagedSearchInput, storeId: string, today = businessDate(), currentCustomerName = false) {
  const where = debtSearchWhere(input, storeId, today, currentCustomerName);
  const direction = directionExpression();
  const aging = debtSearchAging(today);
  const grouped = await reader.select({
    direction: direction.as("debt_search_direction"), currency: schema.debts.currency,
    aging: aging.as("debt_search_aging"),
    count: sql<number>`count(*)`,
    remaining: sql<string>`coalesce(sum(${schema.debts.remainingAmount}), 0)`,
    paid: sql<string>`coalesce(sum(${schema.debts.paidAmount}), 0)`,
  }).from(schema.debts).where(where).groupBy(sql`debt_search_direction`, schema.debts.currency, sql`debt_search_aging`);
  const agingReport = summarizeDebtSearchGroups(grouped);
  const totalCount = agingReport.total.count;
  const pageCount = Math.max(1, Math.ceil(totalCount / input.pageSize));
  // A deleted last-page row or a stale bookmark must not produce a false empty state.
  const page = Math.min(input.page, pageCount);
  const order = input.sortDirection === "asc" ? asc : desc;
  const rows = totalCount === 0 ? [] : await reader.select().from(schema.debts).where(where)
    .orderBy(order(schema.debts[input.sortField]), order(schema.debts.id))
    .limit(input.pageSize).offset((page - 1) * input.pageSize);
  return {
    rows, totalCount, page, pageSize: input.pageSize, pageCount, today, agingReport,
    summary: { count: totalCount,
      receivable: { iqd: agingReport.total.receivable.remainingIQD, usd: agingReport.total.receivable.remainingUSD },
      payable: { iqd: agingReport.total.payable.remainingIQD, usd: agingReport.total.payable.remainingUSD },
    },
  };
}
