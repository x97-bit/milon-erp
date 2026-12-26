import { and, eq, asc } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'node:crypto';
import { bankAccounts, bankMovements, bankOperations } from '../drizzle/v2bank';
import { cashMinor } from '../shared/cashMoney';
import { formatUnits, type Currency } from '../shared/operationMoney';
import { requireV2 } from './v2Gate';
import { isCanonicalBusinessDate } from '../shared/businessDate';

const fail = (message: string): never => { throw new TRPCError({ code: 'CONFLICT', message }); };
export function projectPreturnBank(account: any, movements: any[], signed: bigint, date: string) {
  if (!['IQD','USD'].includes(account.currency) || !isCanonicalBusinessDate(account.openingDate) || !isCanonicalBusinessDate(date) || !['forbid','allow'].includes(account.overdraftPolicy)) return fail('دليل حساب البنك أو تاريخه غير صالح');
  if (date < account.openingDate) return fail('تاريخ الاسترداد يسبق افتتاح الحساب');
  const currency = account.currency as Currency;
  const cap = currency === 'IQD' ? 999999999999n : 99999999999999n;
  const days = new Map<string, bigint>();
  for (const m of movements) {
    if (m.storeId !== account.storeId || m.accountId !== account.id || !isCanonicalBusinessDate(m.effectiveDate) || m.effectiveDate < account.openingDate) return fail('حركة بنك خارج نطاق الحساب أو تاريخ افتتاحه');
    days.set(m.effectiveDate, (days.get(m.effectiveDate) ?? 0n) + cashMinor(m.signedAmount, currency));
  }
  days.set(date, (days.get(date) ?? 0n) + signed);
  let balance = cashMinor(account.openingAmount, currency);
  if (balance > cap || balance < -cap || (account.overdraftPolicy === 'forbid' && balance < 0n)) return fail('رصيد افتتاح البنك غير صالح');
  for (const day of [...days.keys()].sort()) {
    balance += days.get(day)!;
    if (account.overdraftPolicy === 'forbid' && balance < 0n) return fail('عكس الاسترداد يسبب رصيد بنك سالباً');
    if (balance > cap || balance < -cap) return fail('رصيد البنك يتجاوز سعة الحساب');
  }
  return balance;
}

/** Store finance lock is held by the caller before bank rows; no till or second journal. */
export async function postPreturnBank(tx: any, actor: any, args: {
  postingId: string; accountId: string; currency: Currency; units: bigint; effectiveDate: string;
  reference: string; reason: string; journalId: string; reversalOf?: string; originalJournalId?: string; originalMovementId?: string;
}) {
  requireV2(actor.storeId, 'bank');
  if (args.units <= 0n || !args.postingId || !args.journalId || !args.reference.trim() || (args.reversalOf && args.reversalOf === args.postingId)) return fail('دليل مصدر استرداد البنك أو مبلغه غير صالح');
  const [account] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.storeId, actor.storeId), eq(bankAccounts.id, args.accountId))).limit(1).for('update');
  if (!account || account.storeId !== actor.storeId || account.id !== args.accountId || account.currency !== args.currency) return fail('حساب الاسترداد لا يطابق المتجر والعملة');
  const [duplicate] = await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId, actor.storeId), eq(bankOperations.reference, args.reference))).limit(1).for('update');
  if (duplicate) return fail('مرجع الاسترداد البنكي مستخدم؛ استرجع إيصال الطلب الأصلي');
  if (args.reversalOf) {
    const [original] = await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId, actor.storeId), eq(bankOperations.id, args.reversalOf))).limit(1).for('update');
    const [reversed] = await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId, actor.storeId), eq(bankOperations.reversalOf, args.reversalOf))).limit(1).for('update');
    const legs = await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId, actor.storeId), eq(bankMovements.operationId, args.reversalOf))).for('update');
    const originalDate=original?.effectiveDate??legs[0]?.effectiveDate;
    if (!original || reversed || original.id !== args.reversalOf || original.kind !== 'supplier_return_refund' || original.sourceType !== 'preturn' || original.sourceId !== original.id || original.journalEntryId !== args.originalJournalId || original.currency !== args.currency || cashMinor(original.amount, args.currency) !== args.units || legs.length !== 1 || legs[0].accountId !== account.id || (args.originalMovementId && legs[0].id !== args.originalMovementId) || cashMinor(legs[0].signedAmount, args.currency) !== args.units || !isCanonicalBusinessDate(originalDate) || args.effectiveDate < originalDate || legs[0].effectiveDate !== originalDate) return fail('دليل استرداد البنك الأصلي غير متصالح أو معكوس');
  }
  const movements = await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId, actor.storeId), eq(bankMovements.accountId, account.id))).orderBy(asc(bankMovements.effectiveDate), asc(bankMovements.id)).for('update');
  const signed = args.reversalOf ? -args.units : args.units;
  projectPreturnBank(account, movements, signed, args.effectiveDate);
  // The operation ID deliberately equals the return posting ID for one reliable source.
  await tx.insert(bankOperations).values({ id: args.postingId, storeId: actor.storeId, kind: args.reversalOf ? 'preturn_bank_reversal' : 'supplier_return_refund', currency: args.currency, amount: formatUnits(args.units, args.currency), effectiveDate: args.effectiveDate, reference: args.reference, sourceType: 'preturn', sourceId: args.postingId, journalEntryId: args.journalId, reversalOf: args.reversalOf, reason: args.reason, actorId: actor.userId });
  const movementId = randomUUID();
  await tx.insert(bankMovements).values({ id: movementId, storeId: actor.storeId, accountId: account.id, operationId: args.postingId, signedAmount: formatUnits(signed, args.currency), effectiveDate: args.effectiveDate });
  return { operationId: args.postingId, movementId, accountId: account.id };
}
