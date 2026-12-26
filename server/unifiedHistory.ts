import { sql } from "drizzle-orm";
import { partyFinanceEnabled } from "./partyObligation";
import { z } from "zod";
import { isCanonicalBusinessDate, BUSINESS_TIME_ZONE } from "../shared/businessDate";
import { authorized, byId, identityId, rows, type Tx } from "./unifiedDirectory";
import { partyDenied, requireParty } from "./partyAccess";
import type { TRPCContext } from "./trpc";

const date = z.string().refine(isCanonicalBusinessDate).optional();
export const historySchema = z.object({
  id: identityId,
  debtId: identityId,
  from: date,
  to: date,
}).strict().refine(x => !x.from || !x.to || x.from <= x.to);

type DebtEvidence = {
  id: string;
  storeId: string;
  customerProfileId: string | null;
  currency: string;
  direction: string;
  total: string;
  paid: string;
  remaining: string;
  legacyOpening: string | null;
};
type Movement = { id: string; date: string; amount: string; kind: string };
type Reason = "legacy_opening" | "missing_movements" | "invalid_evidence" | "unreconciled";
export type UnifiedHistory = {
  id: string;
  debtId: string;
  currency: "IQD" | "USD" | null;
  direction: "receivable" | "payable" | null;
  from?: string;
  to?: string;
  timeZone: typeof BUSINESS_TIME_ZONE;
  complete: boolean;
  reason: Reason | null;
  opening: string | null;
  period: { increases: string; payments: string; net: string } | null;
  closing: string | null;
};

// Accept only exact decimal strings from CAST(... AS CHAR); never round numbers.
function minor(value: string, currency: string): bigint | null {
  if (typeof value !== "string" || !/^-?\d{1,36}(?:\.\d{1,2})?$/.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (currency === "IQD" && result % 100n !== 0n) return null;
  return negative ? -result : result;
}
function decimal(value: bigint): string {
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, "0")}`;
}

/** One snapshot, SELECT-only. No statements, inferred opening seeds or other ledgers. */
export async function readHistory(
  tx: Tx,
  ctx: TRPCContext,
  input: z.output<typeof historySchema>,
): Promise<UnifiedHistory> {
  historySchema.parse(input);
  const { storeId, rights } = await authorized(tx, ctx);
  const party = await byId(tx, storeId, rights, input.id);
  await requireParty(tx, ctx, "party:" + party.id, false);
  if (!rights.can.debt) return partyDenied(); // debtsView, not sales or accounting alone.
  const links = party.links.filter(link => link.role === "customer");
  if (links.length > 1 || (links.length === 1 && !links[0].sourceKey.startsWith("customer:"))) return partyDenied();
  const profile = links[0]?.sourceKey.slice(9);
  if (profile && !identityId.safeParse(profile).success || !profile && !partyFinanceEnabled()) return partyDenied();
  const owner = partyFinanceEnabled() ? sql`(
    (${profile ? sql`BINARY d.customer_profile_id=BINARY ${profile}` : sql`FALSE`}) OR
    EXISTS(SELECT 1 FROM xm_party_obligations po WHERE po.store_id=${storeId} AND po.debt_id=d.id AND po.party_id=${party.id}
      AND (NULLIF(d.customer_profile_id,'') IS NULL OR EXISTS(SELECT 1 FROM xm_party_links pl WHERE pl.store_id=${storeId}
        AND pl.party_id=${party.id} AND BINARY pl.source_key=BINARY CONCAT('customer:',d.customer_profile_id)))))
    AND NOT EXISTS(SELECT 1 FROM xm_party_obligations conflicting WHERE conflicting.store_id=${storeId}
      AND conflicting.debt_id=d.id AND conflicting.party_id<>${party.id})` : sql`BINARY d.customer_profile_id=BINARY ${profile}`;
  const debts = await rows<DebtEvidence>(tx, sql`SELECT d.id,d.store_id storeId,
    d.customer_profile_id customerProfileId,d.currency,d.direction,
    CAST(d.total_amount AS CHAR) total,CAST(d.paid_amount AS CHAR) paid,
    CAST(d.remaining_amount AS CHAR) remaining,
    CAST(d.legacy_opening_total_amount AS CHAR) legacyOpening
    FROM debts d WHERE d.store_id=${storeId} AND BINARY d.store_id=BINARY ${storeId}
      AND d.id=${input.debtId} AND BINARY d.id=BINARY ${input.debtId}
      AND ${owner}`);
  const debt = debts[0];
  if (debts.length !== 1 || debt.id !== input.debtId || debt.storeId !== storeId || (!partyFinanceEnabled() && debt.customerProfileId !== profile)) return partyDenied();
  const base = {
    id: party.id, debtId: debt.id, from: input.from, to: input.to,
    timeZone: BUSINESS_TIME_ZONE,
    currency: debt.currency === "IQD" || debt.currency === "USD" ? debt.currency : null,
    direction: debt.direction === "receivable" || debt.direction === "payable" ? debt.direction : null,
  } satisfies Pick<UnifiedHistory, "id" | "debtId" | "from" | "to" | "timeZone" | "currency" | "direction">;
  const incomplete = (reason: Reason): UnifiedHistory => ({
    ...base, complete: false, reason, opening: null, period: null, closing: null,
  });
  if (!base.currency || !base.direction) return incomplete("invalid_evidence");
  // Even a reconciled undated seed cannot be placed before/inside a dated period.
  if (debt.legacyOpening !== null) return incomplete("legacy_opening");
  const movements = await rows<Movement>(tx, sql`SELECT t.id,t.transaction_date date,
    CAST(t.amount AS CHAR) amount,t.type kind FROM debt_transactions t
    INNER JOIN debts d ON BINARY d.id=BINARY t.debt_id
    WHERE BINARY d.store_id=BINARY ${storeId} AND BINARY d.id=BINARY ${debt.id}
      AND ${owner}`);
  const payments = await rows<Movement>(tx, sql`SELECT p.id,p.payment_date date,
    CAST(p.amount AS CHAR) amount,'payment' kind FROM debt_payments p
    INNER JOIN debts d ON BINARY d.id=BINARY p.debt_id
    WHERE BINARY d.store_id=BINARY ${storeId} AND BINARY d.id=BINARY ${debt.id}
      AND ${owner}`);
  if (!movements.length) return incomplete("missing_movements");
  const total = minor(debt.total, debt.currency), paid = minor(debt.paid, debt.currency), remaining = minor(debt.remaining, debt.currency);
  if (total === null || paid === null || remaining === null || total < 0n || paid < 0n || remaining < 0n) return incomplete("invalid_evidence");
  let allIncreases = 0n, allPayments = 0n, opening = 0n, increases = 0n, periodPayments = 0n;
  const keys = new Set<string>();
  for (const [kind, entries] of [["transaction", movements], ["payment", payments]] as const) {
    for (const entry of entries) {
      const key = `${kind}:${entry.id}`;
      const amount = minor(entry.amount, debt.currency);
      if (!identityId.safeParse(entry.id).success || keys.has(key) || amount === null || !isCanonicalBusinessDate(entry.date) ||
        (kind === "transaction" && !["purchase", "addition", "adjustment", "manual_correction"].includes(entry.kind))) return incomplete("invalid_evidence");
      keys.add(key);
      if (kind === "transaction") allIncreases += amount;
      else allPayments += amount;
      const delta = kind === "transaction" ? amount : -amount;
      if (input.from && entry.date < input.from) opening += delta;
      else if (!input.to || entry.date <= input.to) {
        if (kind === "transaction") increases += amount;
        else periodPayments += amount;
      }
    }
  }
  // Validate the entire ledger, including evidence outside the requested range.
  // A clamped overpayment balance is not an exact historical rollforward.
  if (allIncreases !== total || allPayments !== paid || total - paid !== remaining) return incomplete("unreconciled");
  const net = increases - periodPayments;
  return { ...base, complete: true, reason: null, opening: decimal(opening),
    period: { increases: decimal(increases), payments: decimal(periodPayments), net: decimal(net) },
    closing: decimal(opening + net) };
}
