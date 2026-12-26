import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { nanoid } from "nanoid";
import { db, schema } from "./db";
import { partyAdvances, partyAllocationLegs, partySettlements } from "../drizzle/rem24party";
import { partyVouchers } from "../drizzle/partyVouchers";
import { authorizeFinancialParty, attachPartyObligation } from "./partyObligation";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { userHasPermission, requirePermission } from "./permissionMiddleware";
import { protectedProcedure, type TRPCContext } from "./trpc";
import { operationRequestId, withOperation } from "./operationReceipt";
import { formatMinor, ledgerMinor, parseVoucherAmount, postPartyVoucher } from "./partyVouchers";
import { claims } from "./unifiedclaims";
import { sup } from "./unifiedsup";
import type { UnifiedScope } from "../shared/unified";

type Currency = "IQD" | "USD";
type Source = "debt" | "supplier";
type Side = "receivable" | "payable";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const date = z.string().refine(isCanonicalBusinessDate);
const base = z.object({ partyId: id, requestId: operationRequestId.optional(), effectiveDate: date, reason: z.string().trim().min(3).max(500) });
export const allocationTarget = z.object({ sourceType: z.enum(["debt", "supplier"]), sourceId: id,
  currency: z.enum(["IQD", "USD"]), expectedRemaining: z.string().max(24), amount: z.string().max(24) }).strict();
export const allocateAdvanceInput = base.extend({ advanceId: id, targets: z.array(allocationTarget).min(1).max(50), approved: z.literal(true) }).strict();
export const setoffInput = base.extend({ receivable: allocationTarget, payable: allocationTarget, approved: z.literal(true) }).strict();
export const reverseAllocationInput = base.extend({ settlementId: id, approved: z.literal(true) }).strict();
export const refundAdvanceInput = base.extend({ advanceId: id, amount: z.string().max(24), approved: z.literal(true) }).strict();
type Target = z.infer<typeof allocationTarget>;
type Claim = { sourceType: Source; sourceId: string; side: Side; currency: Currency; remaining: bigint; paid: bigint; total: bigint; row: any };
const deny = (message: string): never => { throw new TRPCError({ code: "CONFLICT", message }); };

async function permission(ctx: TRPCContext, source: Source) {
  const needed = source === "debt" ? ["debtsView", "debtsManage"] as const : ["suppliersView", "purchasesView", "suppliersManage"] as const;
  for (const key of needed) if (!(await userHasPermission(ctx.user, key)))
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية تعديل دفتر مصدر المطالبة" });
}
async function rows(tx: any, query: any): Promise<any[]> {
  const [data] = await tx.execute(query);
  if (!Array.isArray(data)) throw Error("Invalid financial query result");
  return data;
}
async function loadClaim(tx: any, ctx: TRPCContext, partyId: string, target: Target, checkVersion = true): Promise<Claim> {
  await permission(ctx, target.sourceType);
  const storeId = ctx.user!.storeId;
  if (target.sourceType === "supplier") {
    const linked = await rows(tx, sql`SELECT source_key FROM xm_party_links WHERE store_id=${storeId} AND party_id=${partyId}
      AND role='supplier' AND BINARY source_key=BINARY ${`supplier:${target.sourceId}`} FOR UPDATE`);
    if (linked.length !== 1 || target.sourceId === "__existing_stock__") return deny("المورد لا يملك رابطاً وحيداً لهذا الطرف");
    const [row] = await tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId, storeId), eq(schema.suppliers.id, target.sourceId))).limit(1).for("update");
    if (!row || row.storeId !== storeId || row.id !== target.sourceId) return deny("المورد غير موجود في المتجر");
    const balance = ledgerMinor(target.currency === "IQD" ? row.balanceIQD : row.balanceUSD, target.currency);
    // A supplier is an aggregate claim. Purchase documents are never accepted as targets.
    if (balance < 0n) return deny("رصيد المورد السالب ليس التزاماً قابلاً للتخصيص");
    const supplierScope: UnifiedScope = { storeId, partyId, supplier: target.sourceId,
      can: { debt: false, supplier: true, sale: false, maintenance: false, installment: false, delivery: false, voucher: false } };
    const [supplierBranch] = sup(supplierScope).slice(-1);
    const proof = await rows(tx, sql`SELECT e.* FROM (${supplierBranch}) e WHERE e.currency=${target.currency}`);
    if (proof.length !== 1 || Number(proof[0].incomplete) !== 0 || proof[0].side !== "payable" || ledgerMinor(proof[0].remaining, target.currency) !== balance)
      return deny("رصيد المورد لا يطابق المستندات؛ لا تخصيص إلى فرق مجهول");
    if (checkVersion && ledgerMinor(target.expectedRemaining, target.currency) !== balance) return deny("تغير رصيد المورد؛ راجع المعاينة");
    return { sourceType: "supplier", sourceId: target.sourceId, side: "payable", currency: target.currency, remaining: balance, total: balance, paid: 0n, row };
  }
  const [row] = await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId, storeId), eq(schema.debts.id, target.sourceId))).limit(1).for("update");
  if (!row || row.storeId !== storeId || row.id !== target.sourceId || !["active", "overdue", "paid"].includes(row.status)) return deny("الدين غير متاح في المتجر");
  const owners = await rows(tx, sql`SELECT party_id FROM xm_party_obligations WHERE store_id=${storeId} AND debt_id=${row.id} FOR UPDATE`);
  const profiles = row.customerProfileId ? await rows(tx, sql`SELECT party_id FROM xm_party_links WHERE store_id=${storeId}
    AND BINARY source_key=BINARY ${`customer:${row.customerProfileId}`} FOR UPDATE`) : [];
  if (owners.length > 1 || profiles.length > 1 || (!owners.length && !profiles.length) ||
      [...owners, ...profiles].some(o => o.party_id !== partyId)) return deny("ملكية الدين غير مؤكدة للطرف المحدد");
  if (row.currency !== target.currency || !["receivable", "payable"].includes(row.direction)) return deny("عملة المطالبة أو اتجاهها غير متوافق");
  // Reuse the statement's canonical overlap/evidence guard. Reject ambiguous sale/contract coverage.
  const scope: UnifiedScope = { storeId, partyId, customer: row.customerProfileId || undefined,
    can: { debt: true, installment: false, sale: false, maintenance: false, supplier: false, delivery: false, voucher: false } };
  const branch = claims(scope)[0];
  if (!branch) return deny("تعذر إثبات المطالبة");
  const evidence = await rows(tx, sql`SELECT e.* FROM (${branch}) e WHERE e.sourceId=${row.id}`);
  if (evidence.length !== 1 || Number(evidence[0].incomplete) !== 0 || evidence[0].side !== row.direction ||
      (evidence[0].remaining !== undefined && ledgerMinor(evidence[0].remaining, target.currency) !== ledgerMinor(row.remainingAmount, target.currency))) return deny("أدلة المطالبة غير مكتملة أو متداخلة؛ يلزم مراجعة المصدر");
  const remaining = ledgerMinor(row.remainingAmount, target.currency), paid = ledgerMinor(row.paidAmount, target.currency), total = ledgerMinor(row.totalAmount, target.currency);
  if (remaining < 0n || paid < 0n || paid + remaining !== total) return deny("رصيد الدين لا يطابق أدلته");
  if (checkVersion && ledgerMinor(target.expectedRemaining, target.currency) !== remaining) return deny("تغير رصيد الدين؛ راجع المعاينة");
  return { sourceType: "debt", sourceId: row.id, currency: target.currency, side: row.direction, remaining, paid, total, row };
}

/** Input source IDs, not document names or amount/date similarities, define coverage. */
export function planPartyAllocation(advance: { direction: string; currency: Currency; remaining: bigint }, claims: { sourceType: string; sourceId: string; side: Side; currency: Currency; remaining: bigint; amount: bigint }[]) {
  let total = 0n; const seen = new Set<string>();
  for (const claim of claims) {
    const key = `${claim.sourceType}:${claim.sourceId}`;
    if (seen.has(key)) return deny("تكررت المطالبة في التخصيص");
    seen.add(key);
    if (claim.currency !== advance.currency || claim.side !== (advance.direction === "in" ? "receivable" : "payable")) return deny("لا يمكن خلط اتجاهات الذمة أو العملات");
    if (claim.amount <= 0n || claim.amount > claim.remaining) return deny("التخصيص يتجاوز المطالبة");
    total += claim.amount;
  }
  if (total <= 0n || total > advance.remaining) return deny("التخصيص يتجاوز المقدم المتاح");
  return total;
}
async function applyClaim(tx: any, ctx: TRPCContext, claim: Claim, amount: bigint, settlementId: string, effectiveDate: string, reversalOf?: string, originalPaymentId?: string) {
  const storeId = ctx.user!.storeId, paymentId = nanoid();
  const notes = JSON.stringify({ kind: reversalOf ? "party_allocation_reversal" : "party_allocation", settlementId, reversalOf: reversalOf ?? null, originalPaymentId: originalPaymentId ?? null, cashEffect: "0" });
  if (claim.sourceType === "debt") {
    const paid = claim.paid + amount, remaining = claim.remaining - amount;
    if (paid < 0n || remaining < 0n || paid + remaining !== claim.total) return deny("العكس يتجاوز المدفوع المثبت");
    await tx.insert(schema.debtPayments).values({ id: paymentId, debtId: claim.sourceId, amount: formatMinor(amount, claim.currency), paymentDate: effectiveDate, paymentMethod: "party_allocation", notes });
    await tx.update(schema.debts).set({ paidAmount: formatMinor(paid, claim.currency), remainingAmount: formatMinor(remaining, claim.currency),
      status: remaining === 0n ? "paid" : claim.row.dueDate && claim.row.dueDate < businessDate() ? "overdue" : "active", updatedAt: new Date() })
      .where(and(eq(schema.debts.storeId, storeId), eq(schema.debts.id, claim.sourceId)));
  } else {
    const balance = claim.remaining - amount;
    if (balance < 0n) return deny("التخصيص يتجاوز رصيد المورد");
    if (amount < 0n) {
      if (!originalPaymentId || !reversalOf) return deny("مرجع أصل تخصيص المورد مفقود");
      if (balance > (claim.currency === "IQD" ? 2147483647n : 999999999999n)) return deny("رصيد المورد بعد العكس يتجاوز سعة الدفتر");
      await tx.insert(schema.financialReversals).values({ id: paymentId, storeId, sourceType: "supplier_payment", sourceId: originalPaymentId,
        reversalDate: effectiveDate, reason: notes, amountIQD: claim.currency === "IQD" ? Number(-amount) : 0,
        amountUSD: claim.currency === "USD" ? formatMinor(-amount, "USD") : "0.00", reversedBy: ctx.user!.userId });
      await tx.update(schema.suppliers).set(claim.currency === "IQD" ? { balanceIQD: Number(balance), updatedAt: new Date() } : { balanceUSD: formatMinor(balance, "USD"), updatedAt: new Date() })
        .where(and(eq(schema.suppliers.storeId, storeId), eq(schema.suppliers.id, claim.sourceId)));
      return paymentId;
    }
    // Append to the actual supplier ledger, no cash/journal adapter is called.
    await tx.insert(schema.supplierPayments).values({ id: paymentId, storeId, supplierId: claim.sourceId,
      paymentDate: effectiveDate, paymentCurrency: claim.currency, amountOriginal: formatMinor(amount, claim.currency),
      amountUSD: claim.currency === "USD" ? formatMinor(amount, claim.currency) : "0.00", exchangeRateAtPayment: "1", exchangeRateDifference: 0,
      paymentMethod: "party_allocation", reference: settlementId, notes });
    await tx.update(schema.suppliers).set(claim.currency === "IQD" ? { balanceIQD: Number(balance), updatedAt: new Date() } : { balanceUSD: formatMinor(balance, "USD"), updatedAt: new Date() })
      .where(and(eq(schema.suppliers.storeId, storeId), eq(schema.suppliers.id, claim.sourceId)));
  }
  return paymentId;
}
async function advanceRow(tx: any, storeId: string, partyId: string, advanceId: string): Promise<any> {
  const [row] = await tx.select().from(partyAdvances).where(and(eq(partyAdvances.storeId, storeId), eq(partyAdvances.partyId, partyId), eq(partyAdvances.id, advanceId))).limit(1).for("update");
  if (!row || row.storeId !== storeId || row.partyId !== partyId || !["IQD", "USD"].includes(row.currency)) return deny("المقدم غير موجود للطرف في المتجر");
  if (!["in", "out"].includes(row.direction) || ledgerMinor(row.remaining, row.currency) < 0n || ledgerMinor(row.remaining, row.currency) > ledgerMinor(row.amount, row.currency)) return deny("أدلة المقدم غير متوافقة");
  const [voucher] = await tx.select().from(partyVouchers)
    .where(and(eq(partyVouchers.storeId, storeId),
      eq(partyVouchers.id, row.voucherId))).limit(1).for("update");
  // Main vouchers retain the original receipt/payment CHECK. The unique advance
  // link establishes purpose; also read earlier expanded-schema advance records.
  const cashKind = row.direction === "in" ? "receipt" : "payment";
  if (!voucher || ![cashKind, "advance"].includes(voucher.kind) || voucher.reversalOf || voucher.partyKey !== `party:${partyId}` || voucher.currency !== row.currency ||
      voucher.direction !== row.direction || ledgerMinor(voucher.amount, row.currency) !== ledgerMinor(row.amount, row.currency))
    return deny("أدلة سند المقدم لا تطابق الرصيد");
  return row;
}
const write = protectedProcedure.use(requirePermission("accountingView", "accountingManage"));
async function command(tx: any, ctx: TRPCContext, input: { partyId: string; requestId?: string; effectiveDate: string }, path: string, run: () => Promise<any>) {
  await lockStoreFinance(ctx.user!.storeId, tx);
  await authorizeFinancialParty(tx, ctx, input.partyId);
  // Replays retain source permissions, not only the account-directory permission.
  const supplied = input as any;
  const sources: { sourceType: Source }[] = supplied.targets ?? (supplied.receivable ? [supplied.receivable, supplied.payable] : []);
  for (const target of sources) await permission(ctx, target.sourceType);
  if (path === "unified.linkObligation") await permission(ctx, "debt");
  if (path === "unified.reverseAllocation") {
    const [source] = await tx.select().from(partySettlements).where(and(eq(partySettlements.storeId, ctx.user!.storeId),
      eq(partySettlements.partyId, input.partyId), eq(partySettlements.id, supplied.settlementId))).limit(1).for("update");
    if (!source) return deny("التخصيص غير موجود للطرف في المتجر");
    const legs = await tx.select().from(partyAllocationLegs).where(and(eq(partyAllocationLegs.storeId, ctx.user!.storeId), eq(partyAllocationLegs.settlementId, source.id)));
    for (const leg of legs) {
      if (!["debt", "supplier"].includes(leg.sourceType)) return deny("مصدر تخصيص غير معروف");
      await permission(ctx, leg.sourceType as Source);
    }
  }
  return withOperation(tx, ctx.user!, path, input, async () => {
    await assertAccountingPeriodOpen({ storeId: ctx.user!.storeId, effectiveDate: input.effectiveDate, executor: tx });
    return run();
  });
}
export const allocateAdvanceProcedure = write.input(allocateAdvanceInput).mutation(({ ctx, input }) => db.transaction(tx => command(tx, ctx, input, "unified.allocateAdvance", async () => {
  const advance = await advanceRow(tx, ctx.user.storeId, input.partyId, input.advanceId);
  const resolved: { claim: Claim; amount: bigint }[] = [];
  for (const target of input.targets) resolved.push({ claim: await loadClaim(tx, ctx, input.partyId, target), amount: parseVoucherAmount(target.amount, target.currency).minor });
  const total = planPartyAllocation({ ...advance, remaining: ledgerMinor(advance.remaining, advance.currency) }, resolved.map(r => ({ ...r.claim, amount: r.amount })));
  const settlementId = nanoid();
  await tx.insert(partySettlements).values({ id: settlementId, storeId: ctx.user.storeId, partyId: input.partyId, kind: "advance_allocation", advanceId: advance.id,
    currency: advance.currency, amount: formatMinor(total, advance.currency), effectiveDate: input.effectiveDate, reason: input.reason, userId: ctx.user.userId });
  for (const { claim, amount } of resolved) {
    const paymentId = await applyClaim(tx, ctx, claim, amount, settlementId, input.effectiveDate);
    await tx.insert(partyAllocationLegs).values({ id: nanoid(), storeId: ctx.user.storeId, settlementId, sourceType: claim.sourceType, sourceId: claim.sourceId, side: claim.side,
      amount: formatMinor(amount, claim.currency), paymentId });
  }
  const remaining = formatMinor(ledgerMinor(advance.remaining, advance.currency) - total, advance.currency);
  await tx.update(partyAdvances).set({ remaining }).where(and(eq(partyAdvances.storeId, ctx.user.storeId), eq(partyAdvances.id, advance.id)));
  return { id: settlementId, state: "committed", currency: advance.currency, amount: formatMinor(total, advance.currency), remaining, cashEffect: "0" };
})));
export const setoffProcedure = write.input(setoffInput).mutation(({ ctx, input }) => db.transaction(tx => command(tx, ctx, input, "unified.setoff", async () => {
  const receivable = await loadClaim(tx, ctx, input.partyId, input.receivable), payable = await loadClaim(tx, ctx, input.partyId, input.payable);
  const amount = parseVoucherAmount(input.receivable.amount, receivable.currency).minor;
  if (receivable.side !== "receivable" || payable.side !== "payable" || receivable.currency !== payable.currency ||
      amount !== parseVoucherAmount(input.payable.amount, payable.currency).minor || amount > receivable.remaining || amount > payable.remaining ||
      receivable.sourceType === payable.sourceType && receivable.sourceId === payable.sourceId) return deny("المقاصة تتطلب مطالبتين مستقلتين متقابلتين بالعملة والمبلغ نفسيهما");
  const settlementId = nanoid();
  await tx.insert(partySettlements).values({ id: settlementId, storeId: ctx.user.storeId, partyId: input.partyId, kind: "setoff", currency: receivable.currency,
    amount: formatMinor(amount, receivable.currency), effectiveDate: input.effectiveDate, reason: input.reason, userId: ctx.user.userId });
  for (const claim of [receivable, payable]) {
    const paymentId = await applyClaim(tx, ctx, claim, amount, settlementId, input.effectiveDate);
    await tx.insert(partyAllocationLegs).values({ id: nanoid(), storeId: ctx.user.storeId, settlementId, sourceType: claim.sourceType, sourceId: claim.sourceId, side: claim.side, amount: formatMinor(amount, claim.currency), paymentId });
  }
  return { id: settlementId, state: "committed", amount: formatMinor(amount, receivable.currency), currency: receivable.currency, cashEffect: "0" };
})));
export const reverseAllocationProcedure = write.input(reverseAllocationInput).mutation(({ ctx, input }) => db.transaction(tx => command(tx, ctx, input, "unified.reverseAllocation", async () => {
  const storeId = ctx.user.storeId;
  const [source] = await tx.select().from(partySettlements).where(and(eq(partySettlements.storeId, storeId), eq(partySettlements.partyId, input.partyId), eq(partySettlements.id, input.settlementId))).limit(1).for("update");
  if (!source || source.reversalOf || !["advance_allocation", "setoff"].includes(source.kind)) return deny("هذه العملية غير قابلة لعكس التخصيص");
  const [already] = await tx.select().from(partySettlements).where(and(eq(partySettlements.storeId, storeId), eq(partySettlements.reversalOf, source.id))).limit(1).for("update");
  if (already) return deny("سبق عكس التخصيص");
  const legs = await tx.select().from(partyAllocationLegs).where(and(eq(partyAllocationLegs.storeId, storeId), eq(partyAllocationLegs.settlementId, source.id)));
  if (!legs.length) return deny("تفاصيل التخصيص مفقودة");
  const originalAmount = ledgerMinor(source.amount, source.currency as Currency);
  const receivableSum = legs.filter((l: any) => l.side === "receivable").reduce((s: bigint, l: any) => s + ledgerMinor(l.amount, source.currency as Currency), 0n);
  const payableSum = legs.filter((l: any) => l.side === "payable").reduce((s: bigint, l: any) => s + ledgerMinor(l.amount, source.currency as Currency), 0n);
  if (originalAmount <= 0n || (source.kind === "setoff" ? receivableSum !== originalAmount || payableSum !== originalAmount : receivableSum + payableSum !== originalAmount))
    return deny("تفاصيل التخصيص لا تطابق أصله");

  const settlementId = nanoid();
  const resolved: { claim: Claim; leg: any; amount: bigint }[] = [];
  for (const leg of legs) {
    if (!["debt", "supplier"].includes(leg.sourceType) || !leg.paymentId) return deny("لا يوجد دليل مصدر صالح لعكس التخصيص");
    if (leg.sourceType !== "debt" && leg.sourceType !== "supplier") return deny("نوع التخصيص غير صالح");
    const claim = await loadClaim(tx, ctx, input.partyId, { sourceType: leg.sourceType, sourceId: leg.sourceId, currency: source.currency as Currency, expectedRemaining: "0", amount: leg.amount }, false);
    if (claim.side !== leg.side) return deny("تغير اتجاه المطالبة");
    const amount = ledgerMinor(leg.amount, source.currency as Currency);
    if (amount <= 0n) return deny("مبلغ التخصيص غير صالح للعكس");
    const [payment] = claim.sourceType === "debt"
      ? await tx.select().from(schema.debtPayments).where(and(eq(schema.debtPayments.id, leg.paymentId), eq(schema.debtPayments.debtId, claim.sourceId))).limit(1).for("update")
      : await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId, storeId), eq(schema.supplierPayments.id, leg.paymentId), eq(schema.supplierPayments.supplierId, claim.sourceId))).limit(1).for("update");
    let audit: any; try { audit = JSON.parse(payment?.notes ?? "{}"); } catch { return deny("بيان التخصيص غير صالح"); }
    if (!payment || payment.paymentMethod !== "party_allocation" || ledgerMinor("amount" in payment ? payment.amount : payment.amountOriginal, claim.currency) !== amount ||
        audit.kind !== "party_allocation" || audit.settlementId !== source.id || audit.cashEffect !== "0") return deny("أدلة دفعة التخصيص تغيرت؛ لا عكس تلقائي");
    if (claim.sourceType === "supplier") {
      const [reversed] = await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId, storeId),
        eq(schema.financialReversals.sourceType, "supplier_payment"), eq(schema.financialReversals.sourceId, leg.paymentId))).limit(1).for("update");
      if (reversed || !("cashTransactionId" in payment) || payment.cashTransactionId || payment.journalEntryId) return deny("دفعة المورد معكوسة أو مرتبطة بالنقد؛ راجع أصل العملية");
    }
    resolved.push({ claim, leg, amount });
  }
  if (source.advanceId) {
    const advance = await advanceRow(tx, storeId, input.partyId, source.advanceId);
    const restored = ledgerMinor(advance.remaining, source.currency as Currency) + ledgerMinor(source.amount, source.currency as Currency);
    if (restored > ledgerMinor(advance.amount, source.currency as Currency)) return deny("العكس يتجاوز أصل المقدم");
    await tx.update(partyAdvances).set({ remaining: formatMinor(restored, source.currency as Currency) }).where(and(eq(partyAdvances.storeId, storeId), eq(partyAdvances.id, advance.id)));
  }
  await tx.insert(partySettlements).values({ id: settlementId, storeId, partyId: input.partyId, kind: "allocation_reversal", advanceId: source.advanceId, reversalOf: source.id,
    currency: source.currency, amount: source.amount, effectiveDate: input.effectiveDate, reason: input.reason, userId: ctx.user.userId });
  for (const { claim, leg, amount } of resolved) {
    const paymentId = await applyClaim(tx, ctx, claim, -amount, settlementId, input.effectiveDate, source.id, leg.paymentId);
    await tx.insert(partyAllocationLegs).values({ id: nanoid(), storeId, settlementId, sourceType: claim.sourceType, sourceId: claim.sourceId, side: claim.side, amount: formatMinor(-amount, claim.currency), paymentId });
  }
  return { id: settlementId, state: "committed", reversalOf: source.id, cashEffect: "0" };
})));
export const refundAdvanceProcedure = write.input(refundAdvanceInput).mutation(({ ctx, input }) => db.transaction(tx => command(tx, ctx, input, "unified.refundAdvance", async () => {
  const party = await authorizeFinancialParty(tx, ctx, input.partyId);
  const advance = await advanceRow(tx, ctx.user.storeId, input.partyId, input.advanceId);
  const parsed = parseVoucherAmount(input.amount, advance.currency), available = ledgerMinor(advance.remaining, advance.currency);
  if (parsed.minor > available) return deny("الرد يتجاوز المقدم غير المخصص");
  if (input.effectiveDate !== businessDate()) return deny("رد المقدم النقدي يتطلب تاريخ بغداد اليوم");
  const id = nanoid();
  const voucher = await postPartyVoucher(tx, ctx, { partyKey: `party:${input.partyId}`, partyName: party.name, idempotencyKey: `refund-${id}`,
    requestHash: id, direction: advance.direction === "in" ? "out" : "in", currency: advance.currency, amount: parsed.canonical, effectiveDate: input.effectiveDate, description: input.reason, purpose: "advance_refund" });
  const remaining = formatMinor(available - parsed.minor, advance.currency);
  await tx.update(partyAdvances).set({ remaining }).where(and(eq(partyAdvances.storeId, ctx.user.storeId), eq(partyAdvances.id, advance.id)));
  await tx.insert(partySettlements).values({ id, storeId: ctx.user.storeId, partyId: input.partyId, kind: "advance_refund", advanceId: advance.id, voucherId: voucher.id,
    currency: advance.currency, amount: parsed.canonical, effectiveDate: input.effectiveDate, reason: input.reason, userId: ctx.user.userId });
  return { id, state: "committed", voucherId: voucher.id, amount: parsed.canonical, remaining, currency: advance.currency };
})));
export const linkObligationProcedure = write.input(base.extend({ debtId: id, expectedCustomerProfileId: id.nullable(), relationship: z.enum(["creditor", "debtor", "service_provider"]), sourceReference: z.string().trim().min(1).max(128), approved: z.literal(true) }).strict())
  .mutation(({ ctx, input }) => db.transaction(tx => command(tx, ctx, input, "unified.linkObligation", async () => {
    await permission(ctx, "debt");
    const [debt] = await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId, ctx.user.storeId), eq(schema.debts.id, input.debtId))).limit(1).for("update");
    if (!debt || debt.storeId !== ctx.user.storeId || (debt.customerProfileId || null) !== input.expectedCustomerProfileId) return deny("تغيرت ملكية الدين؛ أعد مراجعته");
    const id = await attachPartyObligation(tx, ctx, { ...input, customerProfileId: debt.customerProfileId });
    return { id, state: "committed", debtId: debt.id, partyId: input.partyId, cashEffect: "0" };
  })));
export const partyFinanceBalancesProcedure = protectedProcedure.use(requirePermission("accountingView")).input(z.object({ partyId: id }).strict()).query(({ ctx, input }) => db.transaction(async tx => {
  await authorizeFinancialParty(tx, ctx, input.partyId, false);
  const advances = await tx.select().from(partyAdvances).where(and(eq(partyAdvances.storeId, ctx.user.storeId), eq(partyAdvances.partyId, input.partyId))).limit(201);
  const settlements = await tx.select().from(partySettlements).where(and(eq(partySettlements.storeId, ctx.user.storeId), eq(partySettlements.partyId, input.partyId))).limit(201);
  return { hasMoreAdvances: advances.length > 200, advances: advances.slice(0, 200).map(a => ({ id: a.id, direction: a.direction, currency: a.currency, amount: a.amount, remaining: a.remaining, voucherId: a.voucherId, effectiveDate: a.effectiveDate })),
    hasMoreSettlements: settlements.length > 200, settlements: settlements.slice(0, 200).map(s => ({ id: s.id, kind: s.kind, currency: s.currency, amount: s.amount, advanceId: s.advanceId, reversalOf: s.reversalOf, effectiveDate: s.effectiveDate })) };
}));

/** Selection list only: live writer re-locks and verifies each remaining/version. */
export const partyFinanceClaimsProcedure = protectedProcedure.use(requirePermission("accountingView")).input(z.object({ partyId: id }).strict()).query(({ ctx, input }) => db.transaction(async tx => {
  await authorizeFinancialParty(tx, ctx, input.partyId, false);
  const storeId = ctx.user.storeId;
  const links = await rows(tx, sql`SELECT role,source_key FROM xm_party_links WHERE store_id=${storeId} AND party_id=${input.partyId} AND role IN ('customer','supplier')`);
  if (links.some((l: any, i: number) => links.some((r: any, j: number) => i !== j && l.role === r.role))) return deny("روابط الطرف ملتبسة");
  const canDebt = await userHasPermission(ctx.user, "debtsView") && await userHasPermission(ctx.user, "debtsManage");
  const canSupplier = await userHasPermission(ctx.user, "suppliersView") && await userHasPermission(ctx.user, "purchasesView") && await userHasPermission(ctx.user, "suppliersManage");
  const scope: UnifiedScope = { storeId, partyId: input.partyId,
    customer: links.find((l: any) => l.role === "customer")?.source_key.slice(9),
    supplier: links.find((l: any) => l.role === "supplier")?.source_key.slice(9),
    can: { debt: canDebt, supplier: canSupplier, sale: false, maintenance: false, installment: false, delivery: false, voucher: false } };
  const branches = [...claims(scope).slice(0, canDebt ? 1 : 0), ...sup(scope).slice(-1)];
  if (!branches.length) return { items: [], hasMore: false };
  const items = await rows(tx, sql`SELECT e.section sourceType,e.sourceId,e.side,e.currency,CAST(e.remaining AS CHAR) remaining,e.ref
    FROM (${sql.join(branches, sql` UNION ALL `)}) e WHERE e.side IN ('receivable','payable') AND e.remaining>0 AND e.incomplete=0
    ORDER BY e.section,e.sourceId,e.currency LIMIT 201`);
  return { items: items.slice(0, 200) as { sourceType: Source; sourceId: string; side: Side; currency: Currency; remaining: string; ref: string }[], hasMore: items.length > 200 };
}));
