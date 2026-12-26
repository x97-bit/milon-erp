import { createHash } from "node:crypto";
import { nanoid } from "nanoid";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, eq, desc, asc, gte, lte, inArray, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { partyVouchers, type PartyVoucher } from "../drizzle/partyVouchers";
import { router, protectedProcedure, type TRPCContext } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { requireParty } from "./partyAccess";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { assertSalesTillOpen, reserveJournalSequence } from "./financePostingService";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { businessDate } from "../shared/businessDate";
import { partyAdvances, partySettlements } from "../drizzle/rem24party";
import { authorizeFinancialParty, partyFinanceEnabled } from "./partyObligation";
import { operationRequestId, withOperation } from "./operationReceipt";

export const voucherPartyKey = z.string().max(128).regex(/^(customer|supplier|party|employee|delivery):[A-Za-z0-9_-]+$/);
const requestKey = z.string().min(16).max(96).regex(/^[A-Za-z0-9_-]+$/);
const date = z.string().refine((s) => { try { parseCanonicalBusinessDate(s); return true; } catch { return false; } }, "Invalid Baghdad business date");
const currency = z.enum(["IQD", "USD"]);
const amount = z.string().max(24);
export const createVoucherInput = z.object({
  partyKey: voucherPartyKey, idempotencyKey: requestKey, requestId: operationRequestId.optional(),
  direction: z.enum(["in", "out"]), currency, amount,
  effectiveDate: date, description: z.string().trim().min(3).max(500),
}).strict();
export const reverseVoucherInput = z.object({
  partyKey: voucherPartyKey, voucherId: z.string().min(1).max(64), idempotencyKey: requestKey, requestId: operationRequestId.optional(),
  effectiveDate: date, reason: z.string().trim().min(3).max(500),
}).strict();
const rangeInput = z.object({ partyKey: voucherPartyKey, from: date.optional(), to: date.optional(), asOf: date.optional() }).strict()
  .refine((v) => !v.from || !v.to || v.from <= v.to, "Invalid date range");
const historyInput = rangeInput.safeExtend({ limit: z.number().int().min(1).max(100).default(25), offset: z.number().int().min(0).max(100000).default(0) });
type CreateInput = z.infer<typeof createVoucherInput>;
type ReverseInput = z.infer<typeof reverseVoucherInput>;
type RangeInput = z.infer<typeof rangeInput>;

/** Minor-unit arithmetic only. The IQD ledger is signed INT; USD is DECIMAL(12,2). */
export function parseVoucherAmount(value: string, denomination: "IQD" | "USD"): { minor: bigint; canonical: string } {
  const valid = denomination === "IQD" ? /^(0|[1-9]\d*)$/ : /^(0|[1-9]\d*)(\.\d{1,2})?$/;
  if (!valid.test(value) || value.length > 24) throw new TRPCError({ code: "BAD_REQUEST", message: "Use a positive plain amount; IQD whole dinars, USD at most two decimals" });
  const [whole, fraction = ""] = value.split(".");
  const minor = denomination === "IQD" ? BigInt(whole) : BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const max = denomination === "IQD" ? 2147483647n : 999999999999n;
  if (minor <= 0n || minor > max) throw new TRPCError({ code: "BAD_REQUEST", message: "Voucher amount is outside the supported ledger range" });
  return { minor, canonical: denomination === "IQD" ? minor.toString() : formatMinor(minor, "USD") };
}
export function formatMinor(value: bigint, denomination: "IQD" | "USD"): string {
  if (denomination === "IQD") return value.toString();
  const negative = value < 0n; const abs = negative ? -value : value;
  return `${negative ? "-" : ""}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}
/** Exact conversion of database DECIMAL values (never Number() for dollars). */
export function ledgerMinor(value: string | number | null | undefined, denomination: "IQD" | "USD"): bigint {
  const text = String(value ?? "0");
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Invalid ledger amount" });
  const negative = text.startsWith("-"); const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  if (denomination === "IQD" && fraction && BigInt(fraction) !== 0n) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Fractional IQD ledger amount" });
  const result = denomination === "IQD" ? BigInt(whole) : BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return negative ? -result : result;
}
export function voucherRequestHash(operation: "create" | "reverse", input: CreateInput | ReverseInput): string {
  const canonical = operation === "create"
    ? (() => { const i = input as CreateInput; return ["v1", operation, i.partyKey, i.direction, i.currency, parseVoucherAmount(i.amount, i.currency).canonical, i.effectiveDate, i.description.trim()]; })()
    : (() => { const i = input as ReverseInput; return ["v1", operation, i.partyKey, i.voucherId, i.effectiveDate, i.reason.trim()]; })();
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
function storeOf(ctx: TRPCContext): string {
  if (!ctx.user?.storeId) throw new TRPCError({ code: "NOT_FOUND", message: "Store access required" });
  return ctx.user.storeId;
}
async function verifiedParty(tx: any, ctx: TRPCContext, partyKey: string, write: boolean, lock?: boolean) {
  const storeId = storeOf(ctx);
  const party = lock === undefined ? await requireParty(tx, ctx, partyKey, write) : await requireParty(tx, ctx, partyKey, write, lock);
  if (party.storeId !== storeId) throw new TRPCError({ code: "NOT_FOUND", message: "Party not found" });
  return party;
}
async function replay(tx: any, storeId: string, key: string, hash: string): Promise<PartyVoucher | undefined> {
  const [existing] = await tx.select().from(partyVouchers).where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.idempotencyKey, key))).limit(1).for("update");
  if (existing && existing.requestHash !== hash) throw new TRPCError({ code: "CONFLICT", message: "Idempotency key already belongs to a different request" });
  return existing;
}
function receipt(voucher: PartyVoucher, replayed = false) { return { state: "committed" as const, replayed, voucher: { ...voucher, createdAt: new Date(voucher.createdAt).toISOString() } }; }
function currentDate(effectiveDate: string) {
  if (effectiveDate !== businessDate()) throw new TRPCError({ code: "BAD_REQUEST", message: "Immediate cash vouchers must use today's Asia/Baghdad date" });
}
async function requireBalance(tx: any, storeId: string, sessionId: string, direction: string, denomination: "IQD" | "USD", minor: bigint) {
  if (direction !== "out") return;
  const [session] = await tx.select().from(schema.cashRegisterSessions).where(and(eq(schema.cashRegisterSessions.storeId, storeId), eq(schema.cashRegisterSessions.id, sessionId))).limit(1);
  if (!session) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Till unavailable" });
  // Current locking reads are essential under MySQL REPEATABLE READ: the period
  // lookup may already have established an older snapshot before a cash writer
  // finishes and releases the session lock. Never compute balance from that snapshot.
  const movements = await tx.select({ direction: schema.cashRegisterTransactions.direction,
    amountIQD: schema.cashRegisterTransactions.amountIQD, amountUSD: schema.cashRegisterTransactions.amountUSD,
  }).from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.sessionId, sessionId))).for("update");
  let available = ledgerMinor(denomination === "IQD" ? session.openingBalanceIQD : session.openingBalanceUSD, denomination);
  for (const movement of movements) {
    if (!["in", "out"].includes(movement.direction)) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Invalid cash direction" });
    available += (movement.direction === "in" ? 1n : -1n) * ledgerMinor(denomination === "IQD" ? movement.amountIQD : movement.amountUSD, denomination);
  }
  if (available < minor) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Insufficient till balance (${denomination})` });
}
export async function postPartyVoucher(tx: any, ctx: TRPCContext, input: {
  partyKey: string; partyName: string; idempotencyKey: string; requestHash: string; direction: "in" | "out";
  currency: "IQD" | "USD"; amount: string; effectiveDate: string; description: string; reversalOf?: string; purpose?: "advance" | "advance_refund";
}, voucherTable: any = partyVouchers): Promise<PartyVoucher> {
  const storeId = storeOf(ctx);
  currentDate(input.effectiveDate);
  await assertAccountingPeriodOpen({ storeId, effectiveDate: input.effectiveDate, executor: tx });
  const { sessionId } = await assertSalesTillOpen(storeId, tx); // current Baghdad session, FOR UPDATE
  const parsed = parseVoucherAmount(input.amount, input.currency);
  await requireBalance(tx, storeId, sessionId, input.direction, input.currency, parsed.minor);
  const attribution = await resolveOperationalAttribution({ storeId, userId: ctx.user!.userId, executor: tx });
  const sequenceNumber = await reserveJournalSequence(storeId, tx);
  const id = nanoid(); const cashTransactionId = nanoid(); const journalEntryId = nanoid();
  // The immutable main-table CHECK describes cash direction, not business purpose.
  // Advance ownership/purpose is recorded atomically in the linked finance tables.
  // The separate v2 voucher generation keeps its existing purpose contract.
  const cashKind = input.direction === "in" ? "receipt" : "payment";
  const kind = input.reversalOf ? "reversal" : voucherTable === partyVouchers ? cashKind : input.purpose || cashKind;
  const referenceType = input.reversalOf ? "party_voucher_reversal" : "party_voucher";
  const transactionType = input.reversalOf ? "party_voucher_reversal" : input.direction === "in" ? "party_receipt" : "party_payment";
  const iqd = input.currency === "IQD" ? Number(parsed.minor) : 0; // bounded INT, exact
  const usd = input.currency === "USD" ? parsed.canonical : "0.00";
  await tx.insert(schema.cashRegisterTransactions).values({ id: cashTransactionId, storeId, sessionId, userId: ctx.user!.userId, employeeId: attribution.employeeId,
    transactionType, direction: input.direction, currency: input.currency, amountIQD: iqd, amountUSD: usd,
    referenceType, referenceId: id, description: input.description });
  await tx.insert(schema.journalEntries).values({ id: journalEntryId, storeId, userId: ctx.user!.userId, employeeId: attribution.employeeId,
    sequenceNumber, entryDate: input.effectiveDate, entryType: transactionType, description: input.description,
    debitAmountIQD: input.direction === "in" ? iqd : 0, creditAmountIQD: input.direction === "out" ? iqd : 0,
    debitAmountUSD: input.direction === "in" ? usd : "0.00", creditAmountUSD: input.direction === "out" ? usd : "0.00",
    referenceType, referenceId: id, relatedParty: input.partyName });
  const voucher: PartyVoucher = { id, storeId, partyKey: input.partyKey, partyName: input.partyName, idempotencyKey: input.idempotencyKey, requestHash: input.requestHash,
    kind, reversalOf: input.reversalOf ?? null, direction: input.direction, currency: input.currency, amount: parsed.canonical,
    effectiveDate: input.effectiveDate, description: input.description, userId: ctx.user!.userId, sessionId, cashTransactionId, journalEntryId, journalSequence: sequenceNumber, createdAt: new Date() };
  await tx.insert(voucherTable).values(voucher);
  return voucher;
}
function rangeWhere(storeId: string, input: RangeInput) {
  return and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, input.partyKey),
    input.from ? gte(partyVouchers.effectiveDate, input.from) : undefined,
    input.to ? lte(partyVouchers.effectiveDate, input.to) : undefined,
    input.asOf ? lte(partyVouchers.effectiveDate, input.asOf) : undefined);
}
export function checkVoucherEvidence(v: PartyVoucher, cash: any[], journals: any[]): string[] {
  const expected = parseVoucherAmount(v.currency === "IQD" ? String(ledgerMinor(v.amount, "IQD")) : v.amount, v.currency as "IQD" | "USD");
  const iqd = v.currency === "IQD" ? expected.minor : 0n; const usd = v.currency === "USD" ? expected.minor : 0n;
  const ref = v.kind === "reversal" ? "party_voucher_reversal" : "party_voucher";
  const issues: string[] = [];
  const c = cash[0]; const j = journals[0];
  if (cash.length !== 1) issues.push(cash.length ? "duplicate_cash" : "missing_cash");
  if (journals.length !== 1) issues.push(journals.length ? "duplicate_journal" : "missing_journal");
  if (c && (c.id !== v.cashTransactionId || c.storeId !== v.storeId || c.sessionId !== v.sessionId || c.userId !== v.userId || c.referenceId !== v.id || c.referenceType !== ref || c.currency !== v.currency || c.direction !== v.direction || ledgerMinor(c.amountIQD, "IQD") !== iqd || ledgerMinor(c.amountUSD, "USD") !== usd)) issues.push("cash_mismatch");
  if (j && (j.id !== v.journalEntryId || j.storeId !== v.storeId || j.userId !== v.userId || j.referenceId !== v.id || j.referenceType !== ref || j.entryDate !== v.effectiveDate || j.sequenceNumber !== v.journalSequence || ledgerMinor(j.debitAmountIQD, "IQD") !== (v.direction === "in" ? iqd : 0n) || ledgerMinor(j.creditAmountIQD, "IQD") !== (v.direction === "out" ? iqd : 0n) || ledgerMinor(j.debitAmountUSD, "USD") !== (v.direction === "in" ? usd : 0n) || ledgerMinor(j.creditAmountUSD, "USD") !== (v.direction === "out" ? usd : 0n))) issues.push("journal_mismatch");
  return issues;
}
async function evidence(tx: any, storeId: string, vouchers: PartyVoucher[]) {
  if (!vouchers.length) return { cash: [] as any[], journals: [] as any[] };
  const ids = vouchers.map((v) => v.id);
  const cash: any[] = []; const journals: any[] = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    const chunk = ids.slice(offset, offset + 500);
    cash.push(...await tx.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, storeId), inArray(schema.cashRegisterTransactions.referenceType, ["party_voucher", "party_voucher_reversal"]), inArray(schema.cashRegisterTransactions.referenceId, chunk))));
    journals.push(...await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, storeId), inArray(schema.journalEntries.referenceType, ["party_voucher", "party_voucher_reversal"]), inArray(schema.journalEntries.referenceId, chunk))));
  }
  return { cash, journals };
}
const read = protectedProcedure.use(requirePermission("accountingView"));
const write = protectedProcedure.use(requirePermission("accountingView", "accountingManage"));
export const partyVouchersRouter = router({
  permissions: read.input(z.object({ partyKey: voucherPartyKey }).strict()).query(({ ctx, input }) => db.transaction(async (tx) => {
    await verifiedParty(tx, ctx, input.partyKey, false);
    let canWrite = true;
    try {
      // Same accounting, store, linked-role and active-party guards as posting,
      // but a capability read neither posts money nor takes posting locks.
      await verifiedParty(tx, ctx, input.partyKey, true, false);
    } catch (error) {
      if (!(error instanceof TRPCError) || error.code !== "FORBIDDEN") throw error;
      canWrite = false;
    }
    return { canWrite, financeEnabled: partyFinanceEnabled() && input.partyKey.startsWith("party:"), today: businessDate(), timeZone: "Asia/Baghdad" as const };
  })),
  createAdvance: write.input(createVoucherInput.extend({ approved: z.literal(true) }).strict()).mutation(({ ctx, input }) => db.transaction(async tx => {
    const match = /^party:([A-Za-z0-9_-]{1,64})$/.exec(input.partyKey);
    if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر هوية طرف محفوظة للمقدم" });
    const storeId = storeOf(ctx); await lockStoreFinance(storeId, tx);
    const party = await authorizeFinancialParty(tx, ctx, match[1]);
    return withOperation(tx, ctx.user!, "partyVouchers.createAdvance", input, async () => {
      const hash = createHash("sha256").update("party-advance-v1:" + voucherRequestHash("create", input)).digest("hex");
      const existing = await replay(tx, storeId, input.idempotencyKey, hash);
      if (existing) {
        const [advance] = await tx.select().from(partyAdvances).where(and(eq(partyAdvances.storeId, storeId), eq(partyAdvances.partyId, match[1]), eq(partyAdvances.voucherId, existing.id))).limit(1).for("update");
        if (!advance) throw new TRPCError({ code: "CONFLICT", message: "مرجع الطلب يخص سنداً مستقلاً وليس مقدماً" });
        return { ...receipt(existing, true), advanceId: advance.id, remaining: advance.remaining };
      }
      const voucher = await postPartyVoucher(tx, ctx, { ...input, partyName: party.name, requestHash: hash, purpose: "advance" });
      const id = nanoid();
      await tx.insert(partyAdvances).values({ id, storeId, partyId: match[1], direction: input.direction, currency: input.currency,
        amount: voucher.amount, remaining: voucher.amount, voucherId: voucher.id, effectiveDate: input.effectiveDate, userId: ctx.user!.userId });
      return { ...receipt(voucher), advanceId: id, remaining: voucher.amount };
    });
  })),
  create: write.input(createVoucherInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const storeId = storeOf(ctx); await lockStoreFinance(storeId, tx);
    const party = await verifiedParty(tx, ctx, input.partyKey, true);
    return withOperation(tx, ctx.user!, "partyVouchers.create", input, async () => {
      const hash = voucherRequestHash("create", input); const existing = await replay(tx, storeId, input.idempotencyKey, hash);
      if (existing) return receipt(existing, true); // BEFORE date, session, period or balance checks
      return receipt(await postPartyVoucher(tx, ctx, { ...input, partyName: party.name, requestHash: hash }));
    });
  })),
  reverse: write.input(reverseVoucherInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const storeId = storeOf(ctx); await lockStoreFinance(storeId, tx);
    const party = await verifiedParty(tx, ctx, input.partyKey, true);
    return withOperation(tx, ctx.user!, "partyVouchers.reverse", input, async () => {
    const hash = voucherRequestHash("reverse", input); const existing = await replay(tx, storeId, input.idempotencyKey, hash);
    if (existing) return receipt(existing, true);
    const [source] = await tx.select().from(partyVouchers).where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, input.partyKey), eq(partyVouchers.id, input.voucherId))).limit(1).for("update");
    if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Voucher not found" });
    if (["advance", "advance_refund"].includes(source.kind)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "سند مقدم أو رد مقدم؛ استخدم دورة المقدم الموثقة ولا تعكس النقد مستقلاً" });
    // A disabled feature does not erase retained advance ownership. Discover the
    // additive tables read-only so the original voucher-only schema still works.
    const [financeTables] = await tx.execute(sql`SELECT table_name FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('xm_party_advances','xm_party_settlements')`);
    if (!Array.isArray(financeTables) || financeTables.length === 1 || (partyFinanceEnabled() && financeTables.length !== 2))
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "مخطط دورة المقدم غير مكتمل؛ لا يمكن عكس النقد مستقلاً" });
    if (financeTables.length === 2) {
      const [advance] = await tx.select().from(partyAdvances).where(and(eq(partyAdvances.storeId, storeId), eq(partyAdvances.voucherId, source.id))).limit(1).for("update");
      const [refund] = await tx.select().from(partySettlements).where(and(eq(partySettlements.storeId, storeId), eq(partySettlements.voucherId, source.id))).limit(1).for("update");
      if (advance || refund) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "السند مرتبط بمقدم؛ استخدم رد المقدم أو عكس تخصيصه لمنع ازدواج النقد" });
    }
    if (source.kind === "reversal") throw new TRPCError({ code: "BAD_REQUEST", message: "A reversal cannot be reversed" });
    const [reversed] = await tx.select({ id: partyVouchers.id }).from(partyVouchers).where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.reversalOf, source.id))).limit(1).for("update");
    if (reversed) throw new TRPCError({ code: "CONFLICT", message: "Voucher has already been reversed" });
    const originalEvidence = await evidence(tx, storeId, [source]);
    if (checkVoucherEvidence(source, originalEvidence.cash, originalEvidence.journals).length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Source evidence is inconsistent; reconcile before reversal" });
    // Do not reopen/alter the original period; reversal posts in today's open period.
    return receipt(await postPartyVoucher(tx, ctx, { partyKey: input.partyKey, partyName: party.name, idempotencyKey: input.idempotencyKey, requestHash: hash,
      direction: source.direction === "in" ? "out" : "in", currency: source.currency as "IQD" | "USD",
      amount: source.currency === "IQD" ? ledgerMinor(source.amount, "IQD").toString() : source.amount,
      effectiveDate: input.effectiveDate, description: input.reason, reversalOf: source.id }));
    });
  })),
  status: read.input(z.object({ partyKey: voucherPartyKey, idempotencyKey: requestKey }).strict()).query(({ ctx, input }) => db.transaction(async (tx) => {
    const storeId = storeOf(ctx); await lockStoreFinance(storeId, tx); // wait for any in-flight write before answering not_found
    await verifiedParty(tx, ctx, input.partyKey, false);
    const [v] = await tx.select().from(partyVouchers).where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, input.partyKey), eq(partyVouchers.idempotencyKey, input.idempotencyKey))).limit(1).for("update");
    return v ? receipt(v) : { state: "not_found" as const };
  })),
  history: read.input(historyInput).query(({ ctx, input }) => db.transaction(async (tx) => {
    const storeId = storeOf(ctx); await verifiedParty(tx, ctx, input.partyKey, false);
    const rows: PartyVoucher[] = await tx.select().from(partyVouchers).where(rangeWhere(storeId, input)).orderBy(desc(partyVouchers.effectiveDate), desc(partyVouchers.createdAt), desc(partyVouchers.id)).limit(input.limit + 1).offset(input.offset);
    const page = rows.slice(0, input.limit); const ledger = await evidence(tx, storeId, page);
    const reversals: PartyVoucher[] = page.length ? await tx.select().from(partyVouchers).where(and(eq(partyVouchers.storeId, storeId), eq(partyVouchers.partyKey, input.partyKey), inArray(partyVouchers.reversalOf, page.map((v) => v.id)), input.asOf ? lte(partyVouchers.effectiveDate, input.asOf) : undefined)) : [];
    return { rows: page.map((v) => ({ ...v, reversal: reversals.find((r) => r.reversalOf === v.id) ?? null,
      issues: checkVoucherEvidence(v, ledger.cash.filter((c) => c.referenceId === v.id), ledger.journals.filter((j) => j.referenceId === v.id)) })), hasMore: rows.length > input.limit, timeZone: "Asia/Baghdad" as const };
  })),
  reconciliation: read.input(rangeInput).query(({ ctx, input }) => db.transaction(async (tx) => {
    const storeId = storeOf(ctx); await verifiedParty(tx, ctx, input.partyKey, false);
    const rows: PartyVoucher[] = await tx.select().from(partyVouchers).where(rangeWhere(storeId, input)).orderBy(asc(partyVouchers.effectiveDate), asc(partyVouchers.id));
    const ledger = await evidence(tx, storeId, rows);
    let iqd = 0n; let usd = 0n; let ciqd = 0n; let cusd = 0n; let jiqd = 0n; let jusd = 0n;
    const issues: { voucherId: string; issues: string[] }[] = [];
    for (const v of rows) {
      const sign = v.direction === "in" ? 1n : -1n;
      if (v.currency === "IQD") iqd += sign * ledgerMinor(v.amount, "IQD"); else usd += sign * ledgerMinor(v.amount, "USD");
      const found = checkVoucherEvidence(v, ledger.cash.filter((c) => c.referenceId === v.id), ledger.journals.filter((j) => j.referenceId === v.id));
      if (found.length) issues.push({ voucherId: v.id, issues: found });
    }
    for (const c of ledger.cash) { const sign = c.direction === "in" ? 1n : -1n; ciqd += sign * ledgerMinor(c.amountIQD, "IQD"); cusd += sign * ledgerMinor(c.amountUSD, "USD"); }
    for (const j of ledger.journals) { jiqd += ledgerMinor(j.debitAmountIQD, "IQD") - ledgerMinor(j.creditAmountIQD, "IQD"); jusd += ledgerMinor(j.debitAmountUSD, "USD") - ledgerMinor(j.creditAmountUSD, "USD"); }
    return { count: rows.length, matched: issues.length === 0, issueCount: issues.length, issues: issues.slice(0, 100),
      totals: { IQD: { voucher: formatMinor(iqd, "IQD"), cash: formatMinor(ciqd, "IQD"), journal: formatMinor(jiqd, "IQD") },
        USD: { voucher: formatMinor(usd, "USD"), cash: formatMinor(cusd, "USD"), journal: formatMinor(jusd, "USD") } }, timeZone: "Asia/Baghdad" as const };
  })),
});
