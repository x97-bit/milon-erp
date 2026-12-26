import { partyFinanceEnabled } from "./partyObligation";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { xmParties, xmPartyLinks } from "../drizzle/partyDirectory";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { customerGuestSales } from "../drizzle/customerGuests";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { customerNameKey, escapeCustomerLike } from "../shared/customerDirectory";
import { debtPhoneExpression, normalizeDebtSearchPhone } from "./debtPagedSearch";
import { db, schema } from "./db";
import { customerDirectoryEnabled } from "./customerProfileGate";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { isUnifiedOn } from "./unifiedGate";
import { statementInstallmentLinks, loadIdentityStatementInstallments } from "./customerStatementDirectory";
import { requirePermission, userHasPermission } from "./permissionMiddleware";
import { protectedProcedure, router, type TRPCContext } from "./trpc";
import type { Card } from "./statementDirectory";

export type PartyCard = {
  key: string; name: string; code: string; phone?: string;
  kind: "customer" | "supplier" | "employee" | "delivery" | "party" | "debt" | "installment" | "maintenance";
  category?: string; archived?: boolean; iqd: number | null; usd: number | null;
  metric: "due" | "pending" | "none" | "debts" | "contract" | "receivable" | "payable";
  payableIqd?: number; payableUsd?: number; debtCurrency?: "IQD" | "USD";
  debtCount?: number; contractCount?: number; repairCount?: number;
  legacyName?: string; roles?: string[]; review?: boolean;
};
export const PARTY_BROWSE_PAGE_SIZE = 48;
export const partyReviewKinds = ["customer", "debt", "installment", "maintenance"] as const;
export type PartyReviewKind = typeof partyReviewKinds[number];
export const partyBrowseInput = z.object({
  filter: z.enum(["all", "customer", "supplier", "employee", "delivery", "party", "debt", "installment", "maintenance", "review", "archived", "favorites", "recent"]),
  q: z.string().max(200), offset: z.number().int().min(0).max(1_000_000),
  keys: z.array(z.string().min(1).max(512)).max(500).optional(),
  reviewKind: z.enum(partyReviewKinds).optional(),
  includeUnlinked: z.boolean().optional(),
}).strict().refine(input => input.reviewKind === undefined || input.filter === "review", {
  message: "Review scope is only valid for review browsing", path: ["reviewKind"],
}).refine(input => !input.includeUnlinked || ["all", "favorites", "recent"].includes(input.filter), {
  message: "Combined results require a directory scope", path: ["includeUnlinked"],
});
type Input = z.infer<typeof partyBrowseInput>;
type Access = { supplier: boolean; employee: boolean; delivery: boolean; debt: boolean; installment: boolean; maintenance: boolean; phone: boolean };
async function permissions(ctx: TRPCContext): Promise<Access> {
  if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
  const [sv, pv, he, hp, ha, hr, delivery, debt, installment, maintenance, phone] = await Promise.all([
    userHasPermission(ctx.user, "suppliersView"), userHasPermission(ctx.user, "purchasesView"),
    userHasPermission(ctx.user, "hrEmployeesView"), userHasPermission(ctx.user, "hrPayrollView"),
    userHasPermission(ctx.user, "hrAdvancesView"), userHasPermission(ctx.user, "hrRewardsView"),
    userHasPermission(ctx.user, "salesView"), userHasPermission(ctx.user, "debtsView"),
    userHasPermission(ctx.user, "installmentsView"), userHasPermission(ctx.user, "maintenanceView"), userHasPermission(ctx.user, "salesAdd"),
  ]);
  return { supplier: sv && pv, employee: he && hp && ha && hr, delivery, debt, installment, maintenance, phone };
}
function activeStore(ctx: TRPCContext) {
  const id = ctx.user?.storeId;
  if (!id?.trim() || id === "default") throw new TRPCError({ code: "FORBIDDEN", message: "اختر متجراً فعّالاً" });
  return id;
}
function number(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
type Row = Record<string, unknown>;
function rows(result: unknown): Row[] {
  // mysql2 execute returns [rows, fields]; test readers may return rows directly.
  if (!Array.isArray(result)) return [];
  return (Array.isArray(result[0]) ? result[0] : result) as Row[];
}
function card(row: Row): PartyCard {
  return {
    key: String(row.key), name: String(row.name || "غير معروف"), code: String(row.code || ""),
    kind: row.kind as PartyCard["kind"], metric: row.metric as PartyCard["metric"],
    iqd: number(row.iqd), usd: number(row.usd), archived: Boolean(Number(row.archived)), review: Boolean(Number(row.review)),
    ...(row.debtCurrency === "IQD" || row.debtCurrency === "USD" ? {debtCurrency: row.debtCurrency} : {}),
    ...(number(row.payableIqd) !== null ? { payableIqd: number(row.payableIqd)! } : {}),
    ...(number(row.payableUsd) !== null ? { payableUsd: number(row.payableUsd)! } : {}),
    ...(row.phone ? { phone: String(row.phone) } : {}),
    ...(row.category ? { category: String(row.category) } : {}),
    ...(row.legacyName !== null && row.legacyName !== undefined ? { legacyName: String(row.legacyName) } : {}),
    ...(row.roles ? { roles: String(row.roles).split(",").filter(Boolean) } : {}),
    ...(number(row.debtCount) !== null ? { debtCount: number(row.debtCount)! } : {}),
    ...(number(row.contractCount) !== null ? { contractCount: number(row.contractCount)! } : {}),
    ...(number(row.repairCount) !== null ? { repairCount: number(row.repairCount)! } : {}),
  };
}
/** Lookup normalization only. It must never be used in an ownership JOIN. */
function normalized(column: SQL): SQL {
  let out = sql`LOWER(TRIM(${column}))`;
  const pairs: [string, string][] = [["أ", "ا"], ["إ", "ا"], ["آ", "ا"], ["ٱ", "ا"], ["ى", "ي"], ["ـ", ""]];
  for (const mark of "ًٌٍَُِّْٰ") pairs.push([mark, ""]);
  for (let i = 0; i < 10; i++) pairs.push([String.fromCharCode(0x660 + i), String(i)], [String.fromCharCode(0x6f0 + i), String(i)]);
  for (const [from, to] of pairs) out = sql`REPLACE(${out}, ${from}, ${to})`;
  return sql`REGEXP_REPLACE(${out}, '[[:space:]]+', ' ')`;
}

/** Physical sensitive links protect the identity even if their source is stale,
 * archived or the unified feature is off. Never use visible_links for this fence. */
function sensitivePartyScope(storeId: string, access: Access, partyId: SQL): SQL {
  const hidden = (["employee", "delivery"] as const).filter(role => !access[role]);
  return hidden.length ? sql`NOT EXISTS (SELECT 1 FROM ${xmPartyLinks} hidden_link
    WHERE hidden_link.store_id=${storeId} AND hidden_link.party_id=${partyId}
    AND hidden_link.role IN (${sql.join(hidden.map(role => sql`${role}`), sql`,`)}))` : sql`TRUE`;
}

// Match evidence, not money: callers keep every record for the selected owner.
function debtMatch(q: string, access: Access, extra: SQL[] = []): SQL {
  const d = schema.debts, digits = normalizeDebtSearchPhone(q);
  const fields = [sql`${d.customerName}`, sql`${d.id}`, sql`${d.description}`, ...extra];
  if (access.phone) fields.push(sql`${d.customerPhone}`);
  const tests = fields.map(col => sql`${normalized(col)} LIKE ${`%${escapeCustomerLike(q)}%`} ESCAPE '!'`);
  if (access.phone && /^[0-9]+$/.test(digits))
    tests.push(sql`${debtPhoneExpression()} LIKE ${`%${digits}%`} ESCAPE '!'`);
  return sql`(${sql.join(tests, sql` OR `)})`;
}

/** The debt tab is ledger-first. A missing profile changes presentation, not visibility.
 * The source-key constraint permits one party per profile. Group by stable ID only;
 * search selects whole cards, never a subset of the amounts on a linked profile. */
function debtDirectorySQL(storeId: string, access: Access, input: Input, count: boolean): SQL {
  if (!access.debt) return count ? sql`SELECT 0 AS total, 0 AS unlinkedCount` : sql`SELECT NULL AS \`key\` WHERE FALSE`;
  const d = schema.debts, profile = customerDirectoryEnabled();
  const joins = profile ? sql`LEFT JOIN ${storeCustomers} p ON p.store_id=${storeId} AND p.id=${d.customerProfileId}
    LEFT JOIN ${xmPartyLinks} l ON l.store_id=${storeId} AND l.role='customer' AND l.source_key=CONCAT('customer:',p.id)
    LEFT JOIN ${xmParties} a ON a.store_id=${storeId} AND a.id=l.party_id AND a.archived=0
      AND ${sensitivePartyScope(storeId, access, sql`a.id`)}` : sql``;
  const q = customerNameKey(input.q);
  const search = profile ? [sql`p.name`, sql`p.public_code`, sql`p.id`, sql`a.name`, sql`a.code`] : [];
  if (profile && access.phone) search.push(sql`p.phone`, sql`a.phone`);
  const match = q ? sql`CASE WHEN ${debtMatch(q, access, search)} THEN 1 ELSE 0 END` : sql`1`;
  const source = sql`SELECT ${profile ? sql`COALESCE(CONCAT('party:',a.id),CONCAT('customer:',p.id),CONCAT('debt:',${d.id}))` : sql`CONCAT('debt:',${d.id})`} AS owner_key,
    ${profile ? sql`COALESCE(a.name,p.name,${d.customerName})` : sql`${d.customerName}`} AS display_name,
    ${profile ? sql`COALESCE(a.code,p.public_code,${d.id})` : sql`${d.id}`} AS display_code,
    ${profile ? sql`a.category` : sql`NULL`} AS category,
    ${access.phone ? (profile ? sql`CASE WHEN a.id IS NOT NULL THEN a.phone WHEN p.id IS NOT NULL THEN p.phone ELSE ${d.customerPhone} END` : sql`${d.customerPhone}`) : sql`NULL`} AS phone,
    ${profile ? sql`CASE WHEN a.id IS NOT NULL THEN 'party' WHEN p.id IS NOT NULL THEN 'customer' ELSE 'debt' END` : sql`'debt'`} AS kind,
    CASE WHEN BINARY ${d.direction}='payable' THEN 'payable' ELSE 'receivable' END AS side,
    UPPER(${d.currency}) AS currency, ${d.remainingAmount} AS balance, ${match} AS matched
    FROM ${d} ${joins} WHERE ${d.storeId}=${storeId}`;
  const amount = (side: string, currency: string) => sql`SUM(CASE WHEN side=${side} AND currency=${currency} THEN balance ELSE 0 END)`;
  const cards = sql`SELECT owner_key AS \`key\`, MAX(display_name) AS name, MAX(display_code) AS code, MAX(phone) AS phone,
    MAX(category) AS category, MAX(kind) AS kind, COUNT(*) AS debtCount, MAX(side) AS standaloneSide, MAX(currency) AS standaloneCurrency,
    SUM(CASE WHEN currency NOT IN ('IQD','USD') THEN 1 ELSE 0 END) AS unsupported,
    ${amount('receivable','IQD')} AS ri, ${amount('receivable','USD')} AS ru,
    ${amount('payable','IQD')} AS pi, ${amount('payable','USD')} AS pu
    FROM debt_source GROUP BY owner_key HAVING MAX(matched)=1`;
  const projection = count ? sql`COUNT(*) AS total, COUNT(DISTINCT CASE WHEN kind='debt' THEN b.\`key\` END) AS unlinkedCount,
    COALESCE(SUM(debtCount),0) AS records,
    COALESCE(SUM(unsupported),0) AS unsupported, COALESCE(SUM(ri),0) AS ri, COALESCE(SUM(ru),0) AS ru,
    COALESCE(SUM(pi),0) AS pi, COALESCE(SUM(pu),0) AS pu` : sql`b.\`key\`, name, code, phone, category, kind, debtCount,
    IF(kind='debt',standaloneCurrency,NULL) AS debtCurrency, kind='debt' AS review, 0 AS archived, IF(kind='debt',NULL,'customer') AS roles,
    IF(kind='debt',standaloneSide,'receivable') AS metric,
    IF(unsupported>0,NULL,IF(kind='debt',ri+pi,ri)) AS iqd, IF(unsupported>0,NULL,IF(kind='debt',ru+pu,ru)) AS usd,
    IF(kind='debt' OR unsupported>0,NULL,pi) AS payableIqd, IF(kind='debt' OR unsupported>0,NULL,pu) AS payableUsd`;
  return sql`WITH debt_source AS (${source}), cards AS (${cards}) SELECT ${projection} FROM cards b
    ${count ? sql`` : sql`ORDER BY b.name,b.\`key\` LIMIT ${PARTY_BROWSE_PAGE_SIZE} OFFSET ${input.offset}`}`;
}

/** Two bounded result queries; all ownership and monetary aggregation happens in SQL.
 * Unknown currency, missing source permission, or ambiguous claims => NULL headline.
 * The headline is indicative open receivable debt + open installments, not an audited ledger.
 * No raw monetary joins, fuzzy grouping, invoice costs, salary or opaque metadata. */
export function partyBrowseSQL(storeId: string, access: Access, input: Input, count = false, readLinks = isUnifiedOn(storeId, "read")): SQL {
  if (input.filter === "debt") return debtDirectorySQL(storeId, access, input, count);
  const profile = customerDirectoryEnabled(), workflow = customerWorkflowEnabled();
  const { sales: s, debts: d, installments: i, externalMaintenance: m, suppliers: v, hrEmployees: e, deliveryCompanies: c } = schema;
  const ctes: SQL[] = [], branches: SQL[] = [];
  const add = (name: string, query: SQL) => ctes.push(sql`${sql.raw(name)} AS (${query})`);
  // Validated visible links only: unknown/foreign source pointers cannot suppress native cards.
  const linkBranches: SQL[] = [];
  if (profile) linkBranches.push(sql`SELECT l.party_id, l.source_key, 'customer' AS role, p.id AS customer_id
    FROM ${xmPartyLinks} l INNER JOIN ${xmParties} a ON a.id=l.party_id AND a.store_id=${storeId} AND a.archived=0 AND l.role='customer'
    INNER JOIN ${storeCustomers} p ON l.source_key=CONCAT('customer:',p.id) AND p.store_id=${storeId}
    WHERE l.store_id=${storeId} AND ${sensitivePartyScope(storeId, access, sql`a.id`)}`);
  if (access.supplier) linkBranches.push(sql`SELECT l.party_id,l.source_key,'supplier' AS role,NULL AS customer_id
    FROM ${xmPartyLinks} l INNER JOIN ${xmParties} a ON a.id=l.party_id AND a.store_id=${storeId} AND a.archived=0 AND l.role='supplier'
    INNER JOIN ${v} v ON l.source_key=CONCAT('supplier:',v.id) AND v.store_id=${storeId}
    WHERE l.store_id=${storeId} AND ${sensitivePartyScope(storeId, access, sql`a.id`)}`);
  if (readLinks && access.employee) linkBranches.push(sql`SELECT l.party_id,l.source_key,'employee' AS role,NULL AS customer_id
    FROM ${xmPartyLinks} l INNER JOIN ${xmParties} a ON a.id=l.party_id AND a.store_id=${storeId} AND a.archived=0
    INNER JOIN ${e} emp ON BINARY l.source_key=BINARY CONCAT('employee:',emp.id) AND emp.store_id=${storeId} AND emp.is_archived=0
    WHERE l.store_id=${storeId} AND l.role='employee' AND ${sensitivePartyScope(storeId, access, sql`a.id`)}`);
  if (readLinks && access.delivery) linkBranches.push(sql`SELECT l.party_id,l.source_key,'delivery' AS role,NULL AS customer_id
    FROM ${xmPartyLinks} l INNER JOIN ${xmParties} a ON a.id=l.party_id AND a.store_id=${storeId} AND a.archived=0
    INNER JOIN ${c} ship ON BINARY l.source_key=BINARY CONCAT('delivery:',ship.id) AND ship.store_id=${storeId} AND ship.is_active=1
    WHERE l.store_id=${storeId} AND l.role='delivery' AND ${sensitivePartyScope(storeId, access, sql`a.id`)}`);
  add("visible_links", linkBranches.length ? sql.join(linkBranches, sql` UNION ALL `) : sql`SELECT NULL AS party_id,NULL AS source_key,NULL AS role,NULL AS customer_id WHERE FALSE`);
  if (profile && access.debt) add("debt_stats", sql`SELECT ${d.customerProfileId} AS profile_id,
    SUM(CASE WHEN ${d.direction}='receivable' AND ${d.currency}='IQD' THEN ${d.remainingAmount} ELSE 0 END) AS iqd,
    SUM(CASE WHEN ${d.direction}='receivable' AND ${d.currency}='USD' THEN ${d.remainingAmount} ELSE 0 END) AS usd,
    SUM(CASE WHEN ${d.direction}='receivable' AND ${d.currency} NOT IN ('IQD','USD') THEN 1 ELSE 0 END) AS unknown_currency,
    SUM(CASE WHEN ${d.direction}='payable' AND ${d.currency}='IQD' THEN ${d.remainingAmount} ELSE 0 END) AS pi,
    SUM(CASE WHEN ${d.direction}='payable' AND ${d.currency}='USD' THEN ${d.remainingAmount} ELSE 0 END) AS pu,
    SUM(CASE WHEN ${d.direction}='payable' AND ${d.currency} NOT IN ('IQD','USD') THEN 1 ELSE 0 END) AS unknown_payable,
    COUNT(*) AS records FROM ${d} WHERE ${d.storeId}=${storeId} AND ${d.remainingAmount}>0
    AND ${d.status} IN ('active','overdue') GROUP BY ${d.customerProfileId}`);
  if (profile && access.installment) {
    const links = statementInstallmentLinks(storeId);
    add("contract_owners", sql`SELECT ${links.installmentId} AS installment_id,${links.customerProfileId} AS profile_id,
      ${links.linkedSaleCount} AS evidence_count,${links.profileLinkCount} AS profile_count,${links.validProfileLinkCount} AS valid_count FROM ${links}`);
    add("contract_stats", sql`SELECT o.profile_id,
      SUM(CASE WHEN ${i.currency}='IQD' THEN ${i.remainingAmount} ELSE 0 END) AS iqd,
      SUM(CASE WHEN ${i.currency}='USD' THEN ${i.remainingAmount} ELSE 0 END) AS usd,
      SUM(CASE WHEN ${i.currency} NOT IN ('IQD','USD') THEN 1 ELSE 0 END) AS unknown_currency,COUNT(*) AS records
      FROM ${i} INNER JOIN contract_owners o ON o.installment_id=${i.id}
      WHERE ${i.storeId}=${storeId} AND ${i.status} IN ('active','overdue')
      AND o.evidence_count=1 AND o.profile_count=1 AND o.valid_count=1 GROUP BY o.profile_id`);
    const claims = [sql`SELECT ${s.customerProfileId} AS profile_id,${s.linkedInstallmentId} AS installment_id FROM ${s}
      WHERE ${s.storeId}=${storeId} AND ${s.customerProfileId} IS NOT NULL AND ${s.linkedInstallmentId} IS NOT NULL`];
    if (workflow) claims.push(sql`SELECT ${customerContractLinks.customerProfileId},${customerContractLinks.installmentId}
      FROM ${customerContractLinks} WHERE ${customerContractLinks.storeId}=${storeId}`);
    add("unclear_claims", sql`SELECT DISTINCT claim.profile_id FROM (${sql.join(claims, sql` UNION ALL `)}) claim
      INNER JOIN ${i} ON ${i.id}=claim.installment_id AND ${i.storeId}=${storeId} AND ${i.status} IN ('active','overdue')
      INNER JOIN contract_owners o ON o.installment_id=claim.installment_id
      WHERE NOT (o.evidence_count=1 AND o.profile_count=1 AND o.valid_count=1)`);
  }
  if (profile && access.maintenance) add("repair_stats", sql`SELECT ${m.customerProfileId} AS profile_id,COUNT(*) AS records
    FROM ${m} WHERE ${m.storeId}=${storeId} GROUP BY ${m.customerProfileId}`);
  if (profile) {
    const joins = [access.debt ? sql`LEFT JOIN debt_stats ds ON ds.profile_id=p.id` : sql``,
      access.installment ? sql`LEFT JOIN contract_stats cs ON cs.profile_id=p.id LEFT JOIN unclear_claims uc ON uc.profile_id=p.id` : sql``,
      access.maintenance ? sql`LEFT JOIN repair_stats rs ON rs.profile_id=p.id` : sql``];
    const complete = access.debt && access.installment;
    const money = (currency: "iqd" | "usd") => complete
      ? sql`CASE WHEN COALESCE(ds.unknown_currency,0)>0 OR COALESCE(cs.unknown_currency,0)>0 OR uc.profile_id IS NOT NULL THEN NULL
        ELSE COALESCE(ds.${sql.raw(currency)},0)+COALESCE(cs.${sql.raw(currency)},0) END` : sql`NULL`;
    add("profile_cards", sql`SELECT CONCAT('customer:',p.id) AS \`key\`,p.name,p.public_code AS code,
      ${access.phone ? sql`p.phone` : sql`NULL`} AS phone,'customer' AS kind,NULL AS category,0 AS archived,
      ${money("iqd")} AS iqd,${money("usd")} AS usd,'due' AS metric,
      ${access.debt ? sql`COALESCE(ds.records,0)` : sql`NULL`} AS debtCount,
      ${access.installment ? sql`CASE WHEN uc.profile_id IS NOT NULL THEN NULL ELSE COALESCE(cs.records,0) END` : sql`NULL`} AS contractCount,
      ${access.maintenance ? sql`COALESCE(rs.records,0)` : sql`NULL`} AS repairCount,
      NULL AS legacyName,'customer' AS roles,0 AS review,NULL AS debtCurrency,
      ${access.debt ? sql`IF(ds.unknown_payable=0,ds.pi,NULL)` : sql`NULL`} AS payableIqd,
      ${access.debt ? sql`IF(ds.unknown_payable=0,ds.pu,NULL)` : sql`NULL`} AS payableUsd
      FROM ${storeCustomers} p ${sql.join(joins, sql` `)} WHERE p.store_id=${storeId}`);
    branches.push(sql`SELECT p.* FROM profile_cards p WHERE NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=p.\`key\`)`);
  }
  // A custom party is an independent authorized record. Its visible customer role
  // contributes receivables; a supplier role does not invent a supplier balance.
  branches.push(sql`SELECT CONCAT('party:',a.id) AS \`key\`,a.name,a.code,${access.phone ? sql`a.phone` : sql`NULL`} AS phone,
    'party' AS kind,a.category,a.archived,${profile ? sql`p.iqd` : sql`NULL`} AS iqd,${profile ? sql`p.usd` : sql`NULL`} AS usd,
    ${profile ? sql`CASE WHEN p.\`key\` IS NOT NULL THEN 'due' ELSE 'none' END` : sql`'none'`} AS metric,
    ${profile ? sql`p.debtCount` : sql`NULL`} AS debtCount,${profile ? sql`p.contractCount` : sql`NULL`} AS contractCount,
    ${profile ? sql`p.repairCount` : sql`NULL`} AS repairCount,NULL AS legacyName,
    (SELECT GROUP_CONCAT(DISTINCT l.role ORDER BY l.role) FROM visible_links l WHERE l.party_id=a.id) AS roles,0 AS review,NULL AS debtCurrency,
    ${profile ? sql`p.payableIqd` : sql`NULL`} AS payableIqd,${profile ? sql`p.payableUsd` : sql`NULL`} AS payableUsd
    FROM ${xmParties} a ${profile ? sql`LEFT JOIN visible_links cl ON cl.party_id=a.id AND cl.role='customer'
      LEFT JOIN profile_cards p ON p.\`key\`=cl.source_key` : sql``} WHERE a.store_id=${storeId}
      AND ${sensitivePartyScope(storeId, access, sql`a.id`)}`);
  if (access.supplier) branches.push(sql`SELECT CONCAT('supplier:',${v.id}) AS \`key\`,${v.name} AS name,${v.id} AS code,${v.phone} AS phone,
    'supplier' AS kind,NULL AS category,0 AS archived,NULL AS iqd,NULL AS usd,'none' AS metric,
    NULL AS debtCount,NULL AS contractCount,NULL AS repairCount,NULL AS legacyName,'supplier' AS roles,0 AS review,NULL AS debtCurrency,NULL AS payableIqd,NULL AS payableUsd
    FROM ${v} WHERE ${v.storeId}=${storeId} AND NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=CONCAT('supplier:',${v.id}))`);
  if (access.employee) branches.push(sql`SELECT CONCAT('employee:',${e.id}),${e.name},${e.id},NULL,'employee',NULL,${e.isArchived},NULL,NULL,'none',NULL,NULL,NULL,NULL,'employee',0,NULL,NULL,NULL
    FROM ${e} WHERE ${e.storeId}=${storeId} AND NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=CONCAT('employee:',${e.id}))`);
  if (access.delivery) branches.push(sql`SELECT CONCAT('delivery:',${c.id}),${c.name},${c.id},${c.phone},'delivery',NULL,NOT COALESCE(${c.isActive},0),
    ${c.pendingBalanceDinar},${c.pendingBalanceUSD},'pending',NULL,NULL,NULL,NULL,'delivery',0,NULL,NULL,NULL FROM ${c} WHERE ${c.storeId}=${storeId} AND NOT EXISTS (SELECT 1 FROM visible_links l WHERE l.source_key=CONCAT('delivery:',${c.id}))`);
  // Legacy sales are exact historical-name groups, never customer profiles.
  const guest = workflow ? sql`AND NOT EXISTS (SELECT 1 FROM ${customerGuestSales} g WHERE g.store_id=${storeId} AND g.sale_id=${s.id})` : sql``;
  branches.push(sql`SELECT CONCAT('customer:legacy:',MAX(${s.customerName})),MAX(${s.customerName}),'',NULL,'customer',NULL,0,NULL,NULL,'none',NULL,NULL,NULL,
    MAX(${s.customerName}),NULL,1,NULL,NULL,NULL FROM ${s} WHERE ${s.storeId}=${storeId} AND ${s.status}='posted'
    ${profile ? sql`AND ${s.customerProfileId} IS NULL` : sql``} ${guest} GROUP BY BINARY ${s.customerName}`);
  if (profile) branches.push(sql`SELECT CONCAT('customer:orphan:',${s.id}),${s.customerName},${s.invoiceNumber},NULL,'customer',NULL,0,NULL,NULL,'none',NULL,NULL,NULL,NULL,NULL,1,NULL,NULL,NULL
    FROM ${s} WHERE ${s.storeId}=${storeId} AND ${s.status}='posted' AND ${s.customerProfileId} IS NOT NULL ${guest}
    AND NOT EXISTS (SELECT 1 FROM ${storeCustomers} p WHERE p.store_id=${storeId} AND p.id=${s.customerProfileId})`);
  if (access.debt) branches.push(sql`SELECT CONCAT('debt:',${d.id}),${d.customerName},${d.id},${access.phone ? sql`${d.customerPhone}` : sql`NULL`},'debt',NULL,0,
    CASE WHEN ${d.currency}='IQD' THEN ${d.remainingAmount} WHEN ${d.currency}='USD' THEN 0 ELSE NULL END,
    CASE WHEN ${d.currency}='USD' THEN ${d.remainingAmount} WHEN ${d.currency}='IQD' THEN 0 ELSE NULL END,
    CASE WHEN ${d.direction} IN ('receivable','payable') THEN ${d.direction} ELSE 'none' END,1,NULL,NULL,NULL,NULL,1,UPPER(${d.currency}),NULL,NULL
    FROM ${d} WHERE ${d.storeId}=${storeId} ${profile ? sql`AND NOT EXISTS (SELECT 1 FROM ${storeCustomers} p WHERE p.store_id=${storeId} AND p.id=${d.customerProfileId})` : sql``}`);
  if (access.installment) branches.push(sql`SELECT CONCAT('installment:',${i.id}),${i.customerName},${i.id},${access.phone ? sql`${i.customerPhone}` : sql`NULL`},'installment',NULL,0,
    CASE WHEN ${i.currency}='IQD' THEN ${i.remainingAmount} WHEN ${i.currency}='USD' THEN 0 ELSE NULL END,
    CASE WHEN ${i.currency}='USD' THEN ${i.remainingAmount} WHEN ${i.currency}='IQD' THEN 0 ELSE NULL END,
    'contract',NULL,1,NULL,NULL,NULL,1,UPPER(${i.currency}),NULL,NULL FROM ${i} WHERE ${i.storeId}=${storeId}
    ${profile ? sql`AND NOT EXISTS (SELECT 1 FROM contract_owners o WHERE o.installment_id=${i.id} AND o.evidence_count=1 AND o.profile_count=1 AND o.valid_count=1)` : sql``}`);
  if (access.maintenance) branches.push(sql`SELECT CONCAT('maintenance:',${m.id}),${m.customerName},${m.id},${access.phone ? sql`${m.customerPhone}` : sql`NULL`},'maintenance',NULL,0,NULL,NULL,'none',NULL,NULL,1,NULL,NULL,1,NULL,NULL,NULL
    FROM ${m} WHERE ${m.storeId}=${storeId} ${profile ? sql`AND NOT EXISTS (SELECT 1 FROM ${storeCustomers} p WHERE p.store_id=${storeId} AND p.id=${m.customerProfileId})` : sql``}`);
  add("cards", sql.join(branches, sql` UNION ALL `));
  const predicates: SQL[] = [];
  if (input.filter === "archived") predicates.push(sql`b.archived=1`);
  else predicates.push(sql`b.archived=0`);
  if (input.filter === "review") predicates.push(sql`b.review=1`);
  else if (input.filter === "installment" || input.filter === "maintenance")
    predicates.push(sql`(b.review=0 OR (b.review=1 AND b.kind=${input.filter}))`);
  else if (!input.includeUnlinked || !["all", "favorites", "recent"].includes(input.filter)) predicates.push(sql`b.review=0`);
  if (input.filter === "review" && input.reviewKind) predicates.push(sql`b.kind=${input.reviewKind}`);
  if (input.filter === "installment") predicates.push(sql`b.contractCount>0`);
  else if (input.filter === "maintenance") predicates.push(sql`b.repairCount>0`);
  else if (["customer", "supplier", "employee", "delivery", "party"].includes(input.filter))
    predicates.push(sql`b.review=0 AND (b.kind=${input.filter} OR FIND_IN_SET(${input.filter},b.roles)>0)`);
  const selectedKeys = [...new Set(input.keys ?? [])];
  if (input.filter === "favorites" || input.filter === "recent") predicates.push(selectedKeys.length ? sql`b.\`key\` IN (${sql.join(selectedKeys.map(k => sql`${k}`), sql`,`)})` : sql`FALSE`);
  const q = customerNameKey(input.q);
  let lookup: SQL | undefined;
  if (q) {
    const pattern = `%${escapeCustomerLike(q)}%`;
    // A semi-join cannot multiply cards or narrow their full balances. A hidden
    // or archived owner falls back to the original, authorized customer profile.
    if (access.debt) add("debt_hits", sql`SELECT DISTINCT ${profile
      ? sql`COALESCE(CONCAT('party:',dl.party_id),CONCAT('customer:',dp.id),CONCAT('debt:',${d.id}))`
      : sql`CONCAT('debt:',${d.id})`} AS owner_key
      FROM ${d} ${profile ? sql`LEFT JOIN ${storeCustomers} dp ON dp.store_id=${storeId} AND dp.id=${d.customerProfileId}
        LEFT JOIN visible_links dl ON dl.role='customer' AND dl.customer_id=dp.id` : sql``}
      WHERE ${d.storeId}=${storeId} AND ${debtMatch(q, access)}`);
    lookup = sql`(${normalized(sql`b.name`)} LIKE ${pattern} ESCAPE '!' OR ${normalized(sql`b.code`)} LIKE ${pattern} ESCAPE '!'
      OR ${normalized(sql`b.\`key\``)} LIKE ${pattern} ESCAPE '!'
      ${access.phone || access.supplier || access.delivery ? sql`OR ${normalized(sql`b.phone`)} LIKE ${pattern} ESCAPE '!'` : sql``}
      ${access.debt ? sql`OR b.\`key\` IN (SELECT owner_key FROM debt_hits)` : sql``}
      OR EXISTS (SELECT 1 FROM visible_links l ${profile ? sql`LEFT JOIN profile_cards pc ON pc.\`key\`=l.source_key` : sql``}
        ${access.supplier ? sql`LEFT JOIN ${v} linked_supplier ON l.source_key=CONCAT('supplier:',linked_supplier.id) AND linked_supplier.store_id=${storeId}` : sql``}
        ${readLinks && access.employee ? sql`LEFT JOIN ${e} staff ON l.source_key=CONCAT('employee:',staff.id) AND staff.store_id=${storeId}` : sql``}
        ${readLinks && access.delivery ? sql`LEFT JOIN ${c} fleet ON l.source_key=CONCAT('delivery:',fleet.id) AND fleet.store_id=${storeId}` : sql``}
        WHERE b.\`key\`=CONCAT('party:',l.party_id) AND (${normalized(sql`l.source_key`)} LIKE ${pattern} ESCAPE '!'
        ${profile ? sql`OR ${normalized(sql`pc.code`)} LIKE ${pattern} ESCAPE '!' OR ${normalized(sql`pc.name`)} LIKE ${pattern} ESCAPE '!'
          ${access.phone ? sql`OR ${normalized(sql`pc.phone`)} LIKE ${pattern} ESCAPE '!'` : sql``}` : sql``}
        ${readLinks && access.employee ? sql`OR ${normalized(sql`staff.name`)} LIKE ${pattern} ESCAPE '!'` : sql``}
        ${readLinks && access.delivery ? sql`OR ${normalized(sql`fleet.name`)} LIKE ${pattern} ESCAPE '!' OR ${normalized(sql`fleet.phone`)} LIKE ${pattern} ESCAPE '!'` : sql``}
        ${access.supplier ? sql`OR ${normalized(sql`linked_supplier.name`)} LIKE ${pattern} ESCAPE '!'
          OR ${normalized(sql`linked_supplier.id`)} LIKE ${pattern} ESCAPE '!'
          OR ${normalized(sql`linked_supplier.phone`)} LIKE ${pattern} ESCAPE '!'` : sql``})))`;
    predicates.push(lookup);
  }
  // A separate distinct-card count, not the active-card total or debt record sum.
  // Reuse the same authorized union and lookup; never reveal an inaccessible role.
  const reviewKind = input.filter === "review" ? input.reviewKind
    : partyReviewKinds.find(kind => kind === input.filter);
  const showUnlinked = input.filter === "all" || input.filter === "review" || reviewKind !== undefined;
  const unlinked = count && input.includeUnlinked && input.filter === "all"
    ? sql`, COUNT(DISTINCT CASE WHEN b.review=1 THEN BINARY b.\`key\` END) AS unlinkedCount`
    : count && showUnlinked ? sql`, (SELECT COUNT(DISTINCT b.\`key\`) FROM cards b
    WHERE b.archived=0 AND b.review=1 ${reviewKind ? sql`AND b.kind=${reviewKind}` : sql``}
    ${lookup ? sql`AND ${lookup}` : sql``}) AS unlinkedCount` : sql``;
  const order = input.filter === "recent" && selectedKeys.length
    ? sql`FIELD(b.\`key\`,${sql.join(selectedKeys.map(k => sql`${k}`), sql`,`)}),b.\`key\`` : sql`b.name,b.\`key\``;
  return sql`WITH ${sql.join(ctes, sql`, `)} SELECT ${count ? sql`COUNT(*) AS total${unlinked}` : sql`b.*`} FROM cards b
    WHERE ${sql.join(predicates, sql` AND `)} ${count ? sql`` : sql`ORDER BY ${order} LIMIT ${PARTY_BROWSE_PAGE_SIZE} OFFSET ${input.offset}`}`;
}

function statementCurrency(currency: string, amount: unknown) {
  const n = number(amount); return currency === "IQD" ? { iqd: n, usd: 0 } : currency === "USD" ? { iqd: 0, usd: n } : { iqd: null, usd: null };
}
function statementPhone(phone: string | null, permitted: boolean) { return permitted && phone ? { phone } : {}; }

export const partyBrowseRouter = router({
  list: protectedProcedure.use(requirePermission("accountingView")).input(partyBrowseInput).query(async ({ ctx, input }) => {
    const storeId = activeStore(ctx), access = await permissions(ctx);
    const readLinks = isUnifiedOn(storeId, "read");
    const pageSql = partyBrowseSQL(storeId, access, input, false, readLinks);
    const totalSql = partyBrowseSQL(storeId, access, input, true, readLinks);
    const [page, totals] = await db.transaction(async tx => [
      await tx.execute(pageSql), await tx.execute(totalSql),
    ], { isolationLevel: "repeatable read" });
    const summary = rows(totals)[0];
    const items = rows(page).map(card), total = number(summary?.total) ?? 0;
    const debtSummary = input.filter === "debt" && access.debt && number(summary?.unsupported) === 0
      ? { records: number(summary.records), receivableIqd: number(summary.ri), receivableUsd: number(summary.ru),
          payableIqd: number(summary.pi), payableUsd: number(summary.pu) } : undefined;
    const unlinkedCount = number(summary?.unlinkedCount);
    return { items, total, more: input.offset + items.length < total,
      ...(unlinkedCount !== null ? { unlinkedCount } : {}), ...(debtSummary ? { debtSummary } : {}) };
  }),
  related: protectedProcedure.use(requirePermission("accountingView"))
    .input(z.object({ key: z.string().min(1).max(512) }).strict()).query(async ({ ctx, input }): Promise<{ items: (Card & { partyOwnerId?: string; customerProfileId?: string | null })[] }> => {
      const storeId = activeStore(ctx), access = await permissions(ctx);
      const split = input.key.indexOf(":"), kind = input.key.slice(0, split), id = input.key.slice(split + 1);
      if (split < 1 || !id || id.length > 64) throw new TRPCError({ code: "NOT_FOUND" });
      const items: (Card & { partyOwnerId?: string; customerProfileId?: string | null })[] = [], profiles: string[] = [];
      if (kind === "party" || kind === "customer") {
        if (customerWorkflowEnabled()) {
          // Preserve the established physical-link guard on workflow-on reads.
          const { requireParty } = await import("./partyAccess");
          await requireParty(db, ctx, input.key, false);
        } else {
          // Legacy browse reads survive the workflow switch, not the HR fence.
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !ctx.user?.userId ||
              storeId.trim() !== storeId || kind === "customer" && !customerDirectoryEnabled())
            throw new TRPCError({ code: "NOT_FOUND" });
          const [store] = await db.select({ id: schema.stores.id }).from(schema.stores)
            .where(and(eq(schema.stores.id, storeId), eq(schema.stores.isActive, true))).limit(1);
          if (store?.id !== storeId) throw new TRPCError({ code: "NOT_FOUND" });
          const source = kind === "party" ? xmParties : storeCustomers;
          const [identity] = await db.select({ id: source.id, name: source.name, store: source.storeId }).from(source)
            .where(and(eq(source.storeId, storeId), eq(source.id, id),
              kind === "party" ? sensitivePartyScope(storeId, access, sql`${xmParties.id}`) : undefined)).limit(1);
          if (identity?.id !== id || identity.store !== storeId || !identity.name.trim())
            throw new TRPCError({ code: "NOT_FOUND" });
        }
        if (kind === "customer") profiles.push(id);
        else {
          const links = await db.select({ key: xmPartyLinks.sourceKey, role: xmPartyLinks.role }).from(xmPartyLinks)
            .where(and(eq(xmPartyLinks.storeId, storeId), eq(xmPartyLinks.partyId, id)));
          const customerIds = links.map(l => l.key).filter(k => k.startsWith("customer:")).map(k => k.slice(9));
          if (customerDirectoryEnabled() && customerIds.length) {
            const customers = await db.select({ id: storeCustomers.id, name: storeCustomers.name, code: storeCustomers.publicCode,
              phone: access.phone ? storeCustomers.phone : sql<string | null>`NULL` })
              .from(storeCustomers).where(and(eq(storeCustomers.storeId, storeId), inArray(storeCustomers.id, customerIds)));
            // The schema allows only one role per kind. Refuse corruption rather than merge people.
            if (customers.length > 1) throw new TRPCError({ code: "CONFLICT", message: "روابط العملاء ملتبسة" });
            for (const p of customers) { profiles.push(p.id); items.push({ kind: "customer", id: p.id, name: p.name, code: p.code,
              ...statementPhone(p.phone, access.phone), iqd: null, usd: null, metric: "debts" }); }
          }
          if (access.supplier) {
            const ids = links.map(l => l.key).filter(k => k.startsWith("supplier:")).map(k => k.slice(9));
            if (ids.length) {
              const t = schema.suppliers;
              const suppliers = await db.select({ id: t.id, name: t.name, phone: t.phone }).from(t).where(and(eq(t.storeId, storeId), inArray(t.id, ids)));
              if (suppliers.length > 1) throw new TRPCError({ code: "CONFLICT", message: "روابط الموردين ملتبسة" });
              items.push(...suppliers.map(p => ({ kind: "supplier" as const, id: p.id, name: p.name, code: p.id,
                ...statementPhone(p.phone, true), iqd: null, usd: null, metric: "none" as const })));
            }
          }
          // Preserve the original statement entry for each role which the
          // permitted directory now presents under the same stable card.
          if (customerWorkflowEnabled() && isUnifiedOn(storeId, "read")) {
            for (const kind of ["employee", "delivery"] as const) {
              if (!access[kind]) continue;
              const sources = links.filter(l => l.role === kind && l.key.startsWith(`${kind}:`));
              if (sources.length > 1) throw new TRPCError({ code: "CONFLICT" });
              const sourceId = sources[0]?.key.slice(kind.length + 1);
              if (!sourceId || !/^[a-zA-Z0-9_-]{1,64}$/.test(sourceId)) continue;
              if (kind === "employee") {
                const t = schema.hrEmployees;
                const [p] = await db.select({ id: t.id, name: t.name }).from(t)
                  .where(and(eq(t.storeId, storeId), eq(t.id, sourceId), eq(t.isArchived, false))).limit(1);
                if (p?.id === sourceId) items.push({ kind, id: p.id, name: p.name, code: p.id, iqd: null, usd: null, metric: "none" });
              } else {
                const t = schema.deliveryCompanies;
                const [p] = await db.select({ id: t.id, name: t.name, iqd: t.pendingBalanceDinar, usd: t.pendingBalanceUSD }).from(t)
                  .where(and(eq(t.storeId, storeId), eq(t.id, sourceId), eq(t.isActive, true))).limit(1);
                if (p?.id === sourceId) items.push({ kind, id: p.id, name: p.name, code: p.id, iqd: number(p.iqd), usd: number(p.usd), metric: "pending" });
              }
            }
          }
        }
        if (profiles.length && customerDirectoryEnabled()) {
          const [debts, contracts, repairs] = await Promise.all([
            access.debt ? db.select({ id: schema.debts.id, name: schema.debts.customerName, currency: schema.debts.currency,
              remaining: schema.debts.remainingAmount, direction: schema.debts.direction,
              phone: access.phone ? schema.debts.customerPhone : sql<string | null>`NULL` }).from(schema.debts)
              .where(and(eq(schema.debts.storeId, storeId), inArray(schema.debts.customerProfileId, profiles))) : Promise.resolve([]),
            access.installment ? loadIdentityStatementInstallments(storeId, profiles[0], "") : Promise.resolve([]),
            access.maintenance ? db.select({ id: schema.externalMaintenance.id, name: schema.externalMaintenance.customerName,
              phone: access.phone ? schema.externalMaintenance.customerPhone : sql<string | null>`NULL` })
              .from(schema.externalMaintenance).where(and(eq(schema.externalMaintenance.storeId, storeId), inArray(schema.externalMaintenance.customerProfileId, profiles))) : Promise.resolve([]),
          ]);
          items.push(...debts.map(p => ({ kind: "debt" as const, id: p.id, name: p.name, code: p.id,
            ...statementPhone(p.phone, access.phone), ...statementCurrency(p.currency, p.remaining),
            metric: p.direction === "payable" ? "payable" as const : p.direction === "receivable" ? "receivable" as const : "none" as const })),
            ...contracts.map(p => ({ kind: "installment" as const, id: p.id, name: p.customerName, code: p.id,
              ...statementPhone(p.customerPhone, access.phone), ...statementCurrency(p.currency, p.remainingAmount), metric: "contract" as const })),
            ...repairs.map(p => ({ kind: "maintenance" as const, id: p.id, name: p.name, code: p.id,
              ...statementPhone(p.phone, access.phone), iqd: null, usd: null, metric: "none" as const })));
        }
        if (kind === "party" && partyFinanceEnabled() && access.debt) {
          const explicit = rows(await db.execute(sql`SELECT d.id,d.customer_name name,d.customer_profile_id customerProfileId,d.currency,d.remaining_amount remaining,d.direction,
            ${access.phone ? sql`d.customer_phone` : sql`NULL`} phone
            FROM debts d INNER JOIN xm_party_obligations po ON po.store_id=d.store_id AND po.debt_id=d.id
            WHERE d.store_id=${storeId} AND po.party_id=${id}
              AND (NULLIF(d.customer_profile_id,'') IS NULL OR EXISTS(SELECT 1 FROM xm_party_links pl
                WHERE pl.store_id=${storeId} AND pl.party_id=${id} AND BINARY pl.source_key=BINARY CONCAT('customer:',d.customer_profile_id)))`));
          for (const p of explicit) {
            const existing = items.find(item => item.kind === "debt" && item.id === String(p.id));
            if (existing) { existing.partyOwnerId = id; existing.customerProfileId = p.customerProfileId as string | null; continue; }
            items.push({ kind: "debt", id: String(p.id), name: String(p.name), code: String(p.id), partyOwnerId: id,
              customerProfileId: p.customerProfileId as string | null,
              ...statementPhone(p.phone as string | null, access.phone), ...statementCurrency(String(p.currency), p.remaining),
              metric: p.direction === "payable" ? "payable" : p.direction === "receivable" ? "receivable" : "none" });
          }
        }
        return { items };
      }
      // Nonparty review cards open only their own existing statement; strict role scope.
      if (kind === "debt" && access.debt) {
        const t = schema.debts;
        const [p] = await db.select({ id: t.id, name: t.customerName, currency: t.currency, remaining: t.remainingAmount, direction: t.direction, phone: t.customerPhone })
          .from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, ...statementPhone(p.phone, access.phone), ...statementCurrency(p.currency, p.remaining), metric: p.direction === "payable" ? "payable" : p.direction === "receivable" ? "receivable" : "none" }] };
      } else if (kind === "installment" && access.installment) {
        const t = schema.installments;
        const [p] = await db.select({ id: t.id, name: t.customerName, currency: t.currency, remaining: t.remainingAmount, phone: t.customerPhone })
          .from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, ...statementPhone(p.phone, access.phone), ...statementCurrency(p.currency, p.remaining), metric: "contract" }] };
      } else if (kind === "maintenance" && access.maintenance) {
        const t = schema.externalMaintenance;
        const [p] = await db.select({ id: t.id, name: t.customerName, phone: t.customerPhone }).from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, ...statementPhone(p.phone, access.phone), iqd: null, usd: null, metric: "none" }] };
      } else if (kind === "supplier" && access.supplier) {
        const t = schema.suppliers;
        const [p] = await db.select({ id: t.id, name: t.name, phone: t.phone }).from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, ...statementPhone(p.phone, true), iqd: null, usd: null, metric: "none" }] };
      } else if (kind === "employee" && access.employee) {
        const t = schema.hrEmployees;
        const [p] = await db.select({ id: t.id, name: t.name }).from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, iqd: null, usd: null, metric: "none" }] };
      } else if (kind === "delivery" && access.delivery) {
        const t = schema.deliveryCompanies;
        const [p] = await db.select({ id: t.id, name: t.name, phone: t.phone, iqd: t.pendingBalanceDinar, usd: t.pendingBalanceUSD })
          .from(t).where(and(eq(t.storeId, storeId), eq(t.id, id))).limit(1);
        if (p) return { items: [{ kind, id: p.id, name: p.name, code: p.id, ...statementPhone(p.phone, true), iqd: number(p.iqd), usd: number(p.usd), metric: "pending" }] };
      }
      throw new TRPCError({ code: "NOT_FOUND", message: "السجل غير متاح في متجرك" });
    }),
});
