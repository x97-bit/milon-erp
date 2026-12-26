import { sql, type SQL } from "drizzle-orm";
import { isUnifiedOn } from "./unifiedGate";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { escapeCustomerLike } from "../shared/customerDirectory";
import { unifiedViews } from "../shared/unified";
import type {
  UnifiedLine,
  UnifiedReport,
  UnifiedScope,
  UnifiedSection,
  UnifiedTotals,
} from "../shared/unified";
import {
  authorized,
  byId,
  identityId,
  pagination,
  rows,
  type Tx,
} from "./unifiedDirectory";
import { docs } from "./unifieddocs";
import { claims } from "./unifiedclaims";
import { sup } from "./unifiedsup";
import { courier } from "./unifiedcourier";
import type { TRPCContext } from "./trpc";
import { requireParty, partyDenied } from "./partyAccess";
import { partyFinanceEnabled } from "./partyObligation";

export const UNIFIED_FULL_EXPORT_MAX = 5000;
const date = z.string().refine(isCanonicalBusinessDate).optional();
export const statementSchema = z
  .object({
    id: identityId,
    fullExport: z.literal(true).optional(),
    ...pagination,
    view: z.enum(unifiedViews).optional(),
    currency: z.enum(["IQD", "USD"]).optional(),
    from: date,
    to: date,
    section: z
      .enum([
        "sale",
        "maintenance",
        "debt",
        "installment",
        "purchase",
        "supplier",
        "delivery",
        "voucher",
        "document",
        "activity",
      ])
      .optional(),
  })
  .strict()
  .refine(x => !x.from || !x.to || x.from <= x.to)
  .refine(x => !x.fullExport || x.page === 1);
type Filters = z.output<typeof statementSchema>;
function vouchers(scope: UnifiedScope, keys: string[]): SQL[] {
  if (!scope.can.voucher) return [];
  return [
    sql`SELECT CONCAT('voucher:',v.id) AS eventKey, 'voucher' AS section, v.id AS sourceId, v.id AS ref, v.effective_date AS eventDate, CONCAT(v.kind,': ',v.direction,' · ',v.description) AS label, v.currency AS currency, v.amount AS amount, NULL AS remaining,NULL AS side,NULL AS due,NULL AS paid,'cash' AS method,CONCAT('voucher:',v.reversal_of) AS reversalOf,
 CASE WHEN v.currency NOT IN ('IQD','USD') OR (v.kind='reversal' AND origin.id IS NULL) OR v.cash_transaction_id IS NULL OR v.journal_entry_id IS NULL THEN 1 ELSE 0 END AS incomplete
 FROM xm_party_vouchers v LEFT JOIN xm_party_vouchers origin ON origin.store_id=v.store_id AND origin.id=v.reversal_of AND origin.party_key=v.party_key
 WHERE v.store_id=${scope.storeId} AND v.party_key IN (${sql.join(
   keys.map(k => sql`${k}`),
   sql`, `
 )})`,
  ];
}
// Legacy tables have several collations. Identity comparisons are exact; amount columns
// are fixed point. Never collapse equal dates/amounts. Suppress ambiguous balance rows.
function standardize(branch: SQL) {
  const text = (name: string) =>
    sql`CONVERT(x.${sql.identifier(name)} USING utf8mb4) COLLATE utf8mb4_bin AS ${sql.identifier(name)}`;
  return sql`SELECT ${sql.join(["eventKey", "section", "sourceId", "ref", "eventDate", "label", "currency"].map(text), sql`, `)}, CAST(x.amount AS DECIMAL(36,2)) AS amount,CAST(x.remaining AS DECIMAL(36,2)) AS remaining, ${text("side")},${text("due")},CAST(x.paid AS DECIMAL(36,2)) AS paid,${text("method")},${text("reversalOf")},x.incomplete AS incomplete FROM (${branch}) x`;
}
function filtered(input: Filters) {
  const pattern = "%" + escapeCustomerLike(input.q.toLowerCase()) + "%";
  const view = input.view;
  const match =
    view === "receivable" || view === "payable"
      ? sql`side=${view} AND remaining>0`
      : view === "late" || view === "undated"
        ? sql`dueState=${view}`
        : view === "payments"
          ? sql`(eventKey LIKE 'debt-payment:%' OR eventKey LIKE 'installment-payment:%' OR eventKey LIKE 'supplier-payment:%' OR eventKey LIKE 'supplier-payment-reversal:%' OR (section='delivery' AND paid IS NOT NULL))`
          : view === "reversals"
            ? sql`reversalOf IS NOT NULL`
            : view === "incomplete"
              ? sql`incomplete=1`
              : sql`1=1`;
  return sql`${match} ${input.currency ? sql`AND currency=${input.currency}` : sql``} ${input.section ? sql`AND section=${input.section}` : sql``} ${input.from ? sql`AND eventDate>=${input.from}` : sql``} ${input.to ? sql`AND eventDate<=${input.to}` : sql``} ${input.q ? sql`AND (LOWER(ref) LIKE ${pattern} ESCAPE '!' OR LOWER(sourceId) LIKE ${pattern} ESCAPE '!' OR LOWER(label) LIKE ${pattern} ESCAPE '!')` : sql``}`;
}
export async function readStatement(
  tx: Tx,
  ctx: TRPCContext,
  input: Filters
): Promise<UnifiedReport> {
  const { storeId, rights } = await authorized(tx, ctx);
  const party = await byId(tx, storeId, rights, input.id);
  await requireParty(tx, ctx, "party:" + party.id, false);
  const [meta] = await rows<{
    email: string | null;
    secondaryPhone: string | null;
    address: string | null;
    note: string | null;
    createdAt: string;
  }>(
    tx,
    sql`SELECT ${rights.phone && isUnifiedOn() ? sql`email` : sql`NULL`} AS email,${rights.phone && isUnifiedOn() ? sql`secondary_phone` : sql`NULL`} AS secondaryPhone,${rights.phone ? sql`address` : sql`NULL`} address,${rights.write ? sql`note` : sql`NULL`} note,DATE_FORMAT(DATE_ADD('1970-01-01 03:00:00',INTERVAL UNIX_TIMESTAMP(created_at) SECOND),'%Y-%m-%d') createdAt FROM xm_parties WHERE store_id=${storeId} AND id=${party.id}`
  );
  const scope: UnifiedScope = { storeId, partyId: party.id, can: rights.can };
  for (const link of party.links)
    scope[link.role] = link.sourceKey.slice(link.role.length + 1);
  const sections: UnifiedSection[] = [];
  if (scope.customer)
    for (const k of ["sale", "maintenance", "debt", "installment"] as const)
      if (scope.can[k]) sections.push(k);
  if (partyFinanceEnabled() && scope.can.debt && !sections.includes("debt")) sections.push("debt");
  if (scope.supplier && scope.can.supplier)
    sections.push("purchase", "supplier");
  if (scope.delivery && scope.can.delivery) sections.push("delivery");
  if (scope.can.voucher) sections.push("voucher");
  sections.push("document");
  if (rights.write) sections.push("activity");
  if (input.section && !sections.includes(input.section)) return partyDenied();
  const branches = [
    ...docs(scope),
    ...claims(scope),
    ...sup(scope),
    ...courier(scope),
    ...vouchers(scope, [
      "party:" + party.id,
      ...party.links.map(l => l.sourceKey),
    ]),
  ];
  if (partyFinanceEnabled() && scope.can.voucher) {
    branches.push(sql`SELECT CONCAT('advance:',a.id) eventKey,'voucher' section,a.id sourceId,a.voucher_id ref,
      a.effective_date eventDate,CONCAT('advance:',a.direction) label,a.currency currency,a.amount amount,
      CASE WHEN a.remaining>=0 AND a.remaining<=a.amount THEN a.remaining END remaining,
      CASE WHEN a.remaining>=0 AND a.remaining<=a.amount THEN IF(a.direction='in','payable','receivable') END side,
      NULL due,NULL paid,'advance' method,NULL reversalOf,
      IF(a.currency NOT IN ('IQD','USD') OR a.direction NOT IN ('in','out') OR a.remaining<0 OR a.remaining>a.amount,1,0) incomplete
      FROM xm_party_advances a WHERE a.store_id=${storeId} AND a.party_id=${party.id}`);
    branches.push(sql`SELECT CONCAT('allocation:',s.id) eventKey,'voucher' section,s.id sourceId,s.id ref,
      s.effective_date eventDate,CONCAT(s.kind,': ',s.reason) label,s.currency currency,s.amount amount,
      NULL remaining,NULL side,NULL due,NULL paid,'noncash_allocation' method,
      IF(s.reversal_of IS NULL,NULL,CONCAT('allocation:',s.reversal_of)) reversalOf,0 incomplete
      FROM xm_party_settlements s WHERE s.store_id=${storeId} AND s.party_id=${party.id}`);
  }
  const partyKeys = sql.join(
    ["party:" + party.id, ...party.links.map(l => l.sourceKey)].map(
      k => sql`${k}`
    ),
    sql`, `
  );
  branches.push(sql`SELECT CONCAT('document:',x.id) eventKey,'document' section,x.source_id sourceId,x.source_id ref,
 CASE WHEN x.kind='expense' THEN e.expense_date ELSE DATE_FORMAT(TIMESTAMPADD(SECOND, UNIX_TIMESTAMP(x.created_at),'1970-01-01 03:00:00'),'%Y-%m-%d') END eventDate,
 CONCAT(x.kind,': ',x.note) label,NULL currency,NULL amount,NULL remaining,NULL side,NULL due,NULL paid,NULL method,NULL reversalOf,
 IF(x.kind='expense' AND e.id IS NULL,1,0) incomplete FROM xm_party_docs x LEFT JOIN expenses e ON e.store_id=x.store_id AND e.id=x.source_id AND x.kind='expense' WHERE x.store_id=${storeId} AND x.party_key IN (${partyKeys})`);
  if (rights.write)
    branches.push(
      sql`SELECT CONCAT('activity:',a.id) eventKey,'activity' section,a.id sourceId,a.id ref,DATE_FORMAT(TIMESTAMPADD(SECOND, UNIX_TIMESTAMP(a.created_at),'1970-01-01 03:00:00'),'%Y-%m-%d') eventDate,a.action label,NULL currency,NULL amount,NULL remaining,NULL side,NULL due,NULL paid,NULL method,NULL reversalOf,0 incomplete FROM xm_party_events a WHERE a.store_id=${storeId} AND a.party_key IN (${partyKeys}) AND (JSON_EXTRACT(a.details,'$.sourceKey') IS NULL OR JSON_UNQUOTE(JSON_EXTRACT(a.details,'$.sourceKey')) IN (${partyKeys}))`
    );
  const today = businessDate();
  const dueState = sql`CASE WHEN side IS NULL OR section NOT IN ('debt','installment') THEN NULL
 WHEN remaining=0 THEN 'settled' WHEN due IS NULL THEN CASE WHEN section='debt' AND EXISTS(SELECT 1 FROM debts dd WHERE dd.store_id=${storeId} AND dd.id=raw_events.sourceId AND NULLIF(TRIM(dd.due_date),'') IS NULL) THEN 'undated' ELSE 'invalid' END
 WHEN due<${today} THEN 'late' WHEN due=${today} THEN 'today' ELSE 'future' END`;
  const base = sql`WITH raw_events AS (${sql.join(branches.map(standardize), sql` UNION ALL `)}), events AS (SELECT raw_events.*, ${dueState} AS dueState, COUNT(*) OVER(PARTITION BY eventKey) AS copies FROM raw_events)`;
  const valid = sql`copies=1 AND side IN ('receivable','payable') AND remaining>=0 AND (currency='USD' OR (currency='IQD' AND remaining=FLOOR(remaining)))`;
  const sum = (cond: SQL) =>
    sql`CAST(SUM(CASE WHEN ${valid} AND ${cond} THEN remaining ELSE 0 END) AS CHAR)`;
  const counts = await rows<
    UnifiedTotals & {
      n: string;
      bad: number;
      known: number;
      deliveryNet: string | null;
    }
  >(
    tx,
    sql`${base} SELECT currency,COUNT(CASE WHEN ${filtered(input)} THEN 1 END) n,
 CASE WHEN MAX(CASE WHEN section='delivery' AND incomplete=1 THEN 1 ELSE 0 END)=0 THEN CAST(SUM(CASE WHEN (eventKey LIKE 'delivery:tx:%' OR eventKey LIKE 'delivery:reversal:%') AND ${filtered(input)} THEN amount END) AS CHAR) END deliveryNet,
 MAX(CASE WHEN incomplete<>0 OR copies<>1 OR (currency IS NULL AND section NOT IN ('document','activity')) OR (side IS NOT NULL AND NOT (${valid})) THEN 1 ELSE 0 END) bad,
 COUNT(CASE WHEN ${valid} THEN 1 END) known,
 ${sum(sql`side='receivable'`)} receivable,${sum(sql`side='payable'`)} payable,
 CAST(SUM(CASE WHEN ${valid} THEN IF(side='receivable',remaining,-remaining) ELSE 0 END) AS CHAR) net,
 ${sum(sql`section IN ('debt','installment') AND due<${today}`)} late,
 ${sum(sql`dueState='undated'`)} undated,
 ${sum(sql`section='installment'`)} contracts FROM events GROUP BY currency`
  );
  const totals: UnifiedTotals[] = [],
    incomplete = counts.some(c => Number(c.bad) > 0);
  let total = 0;
  for (const c of counts) {
    total += Number(c.n);
    if ((c.currency === "IQD" || c.currency === "USD") && Number(c.known) > 0) {
      const { currency, receivable, payable, net, late, undated, contracts } =
        c;
      totals.push({
        currency,
        receivable,
        payable,
        net,
        late,
        undated,
        contracts,
        incomplete: !!Number(c.bad),
      });
    }
  }
  if (!Number.isSafeInteger(total) || total < 0) throw Error("Invalid row count");
  if (input.fullExport && total > UNIFIED_FULL_EXPORT_MAX)
    throw new TRPCError({ code: "BAD_REQUEST", message: "UNIFIED_EXPORT_TOO_LARGE" });
  const rowLimit = input.fullExport ? UNIFIED_FULL_EXPORT_MAX : input.limit;
  const offset = input.fullExport ? 0 : (input.page - 1) * input.limit;
  const page = total
    ? await rows<UnifiedLine & { copies: number }>(
        tx,
        sql`${base} SELECT eventKey AS \`key\`,section,sourceId,ref,eventDate AS \`date\`,label,currency,CAST(amount AS CHAR) amount,CAST(remaining AS CHAR) remaining,side,due,dueState,CASE WHEN dueState='late' THEN DATEDIFF(${today},due) ELSE NULL END lateDays,CAST(paid AS CHAR) paid,method,reversalOf,incomplete,copies FROM events WHERE ${filtered(input)} ORDER BY eventDate DESC,eventKey LIMIT ${rowLimit} OFFSET ${offset}`
      )
    : [];
  if (input.fullExport && page.length !== total)
    throw Error("Conflicting financial evidence");
  if (page.some(l => Number(l.copies) !== 1 || !sections.includes(l.section)))
    throw Error("Conflicting financial evidence");
  const lines = page.map(({ copies, ...l }) => ({
    ...l,
    incomplete: !!Number(l.incomplete),
  }));
  const deliveryPeriod = counts
    .filter(c => c.deliveryNet != null)
    .map(c => ({ currency: c.currency, net: c.deliveryNet }));
  return {
    ...(input.fullExport ? { fullExport: true as const } : {}),
    party,
    ...meta,
    deliveryPeriod,
    totals,
    lines,
    total,
    sections,
    incomplete,
    restricted: !Object.values(rights.can).every(Boolean),
  };
}
