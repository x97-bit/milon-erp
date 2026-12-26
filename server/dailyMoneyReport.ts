import { loadHrAdvanceMoneySources } from "./hrMoneySources";
import { withPayrollEventMoneySources } from "./hrPayrollMoneySources";
import { and, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import { CUSTOMER_PURCHASE_SUPPLIER_ID, isCustomerPurchaseNote } from "../shared/customerPurchase";
import { EXISTING_STOCK_SUPPLIER_ID } from "../shared/existingStock";
import { db, schema } from "./db";
import { businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import {
  buildDailyMoneyReport,
  sourceKey,
  type DailyMoneyReport,
  type DeferredRowInput,
  type JournalRowInput,
  type SessionInput,
  type SessionTotalsInput,
  type SourceInfo,
  type TillRowInput,
} from "../shared/dailyMoney";

/** Hard cap per source so one huge day cannot exhaust the server. */
export const DAILY_MONEY_ROW_LIMIT = 3000;
const ID_CHUNK = 400;

type Executor = typeof db;

function uniq(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0))];
}

function chunks<T>(values: T[], size = ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/** Runs `query` per chunk of ids and concatenates the rows; an empty id list returns []. */
async function byIds<T>(ids: string[], query: (part: string[]) => Promise<T[]>): Promise<T[]> {
  if (ids.length === 0) return [];
  const parts = await Promise.all(chunks(ids).map((part) => query(part)));
  return parts.flat();
}

function n(value: unknown) {
  const x = Number(value ?? 0);
  return Number.isFinite(x) ? x : 0;
}

/** Built on first use: callers that mock part of the schema must not crash at import. */
const tillColumns = () => ({
  id: schema.cashRegisterTransactions.id,
  sessionId: schema.cashRegisterTransactions.sessionId,
  userId: schema.cashRegisterTransactions.userId,
  employeeId: schema.cashRegisterTransactions.employeeId,
  transactionType: schema.cashRegisterTransactions.transactionType,
  direction: schema.cashRegisterTransactions.direction,
  amountIQD: schema.cashRegisterTransactions.amountIQD,
  amountUSD: schema.cashRegisterTransactions.amountUSD,
  currency: schema.cashRegisterTransactions.currency,
  referenceType: schema.cashRegisterTransactions.referenceType,
  referenceId: schema.cashRegisterTransactions.referenceId,
  description: schema.cashRegisterTransactions.description,
  notes: schema.cashRegisterTransactions.notes,
  createdAt: schema.cashRegisterTransactions.createdAt,
});

const journalColumns = () => ({
  id: schema.journalEntries.id,
  userId: schema.journalEntries.userId,
  employeeId: schema.journalEntries.employeeId,
  sequenceNumber: schema.journalEntries.sequenceNumber,
  entryDate: schema.journalEntries.entryDate,
  entryType: schema.journalEntries.entryType,
  description: schema.journalEntries.description,
  debitAmountIQD: schema.journalEntries.debitAmountIQD,
  creditAmountIQD: schema.journalEntries.creditAmountIQD,
  debitAmountUSD: schema.journalEntries.debitAmountUSD,
  creditAmountUSD: schema.journalEntries.creditAmountUSD,
  referenceType: schema.journalEntries.referenceType,
  referenceId: schema.journalEntries.referenceId,
  relatedParty: schema.journalEntries.relatedParty,
  createdAt: schema.journalEntries.createdAt,
});

/** Reads payment method / reference / party from the record each movement points to. */
async function loadSources(executor: Executor, storeId: string, refs: Array<{ referenceType?: string | null; referenceId?: string | null }>) {
  const sources: Record<string, SourceInfo> = {};
  const idsOf = (type: string) => uniq(refs.filter((r) => r.referenceType === type).map((r) => r.referenceId));
  const T = schema;

  const [salesRows, debtRows, installmentRows, supplierRows, payrollRows, maintenanceRows, partRows, warrantyRows, expenseRows, reversalRows, deliveryRows] = await Promise.all([
    byIds(idsOf("sale"), (ids) => executor.select({ id: T.sales.id, saleType: T.sales.saleType, method: T.sales.paymentMethod, ref: T.sales.paymentReference, invoice: T.sales.invoiceNumber, party: T.sales.customerName })
      .from(T.sales).where(and(eq(T.sales.storeId, storeId), inArray(T.sales.id, ids)))),
    byIds(idsOf("debt_payment"), (ids) => executor.select({ id: T.debtPayments.id, method: T.debtPayments.paymentMethod, party: T.debts.customerName })
      .from(T.debtPayments).innerJoin(T.debts, eq(T.debts.id, T.debtPayments.debtId))
      .where(and(eq(T.debts.storeId, storeId), inArray(T.debtPayments.id, ids)))),
    byIds(idsOf("installment_payment"), (ids) => executor.select({ id: T.installmentPayments.id, method: T.installmentPayments.paymentMethod, party: T.installments.customerName })
      .from(T.installmentPayments).innerJoin(T.installments, eq(T.installments.id, T.installmentPayments.installmentId))
      .where(and(eq(T.installments.storeId, storeId), inArray(T.installmentPayments.id, ids)))),
    byIds(idsOf("supplier_payment"), (ids) => executor.select({ id: T.supplierPayments.id, method: T.supplierPayments.paymentMethod, ref: T.supplierPayments.reference, party: T.suppliers.name })
      .from(T.supplierPayments).leftJoin(T.suppliers, eq(T.suppliers.id, T.supplierPayments.supplierId))
      .where(and(eq(T.supplierPayments.storeId, storeId), inArray(T.supplierPayments.id, ids)))),
    byIds(idsOf("payroll"), (ids) => executor.select({ id: T.hrPayroll.id, method: T.hrPayroll.paymentMethod, ref: T.hrPayroll.paymentReference, party: T.hrEmployees.name })
      .from(T.hrPayroll).leftJoin(T.hrEmployees, eq(T.hrEmployees.id, T.hrPayroll.employeeId))
      .where(and(eq(T.hrPayroll.storeId, storeId), inArray(T.hrPayroll.id, ids)))),
    byIds(idsOf("external_maintenance"), (ids) => executor.select({ id: T.externalMaintenance.id, method: T.externalMaintenance.paymentMethod, party: T.externalMaintenance.customerName, device: T.externalMaintenance.deviceModel })
      .from(T.externalMaintenance).where(and(eq(T.externalMaintenance.storeId, storeId), inArray(T.externalMaintenance.id, ids)))),
    byIds(idsOf("maintenance_part_request"), (ids) => executor.select({ id: T.maintenancePartRequests.id, method: T.maintenancePartRequests.depositPaymentMethod, ref: T.maintenancePartRequests.depositReference, refundMethod: T.maintenancePartRequests.depositRefundPaymentMethod, refundRef: T.maintenancePartRequests.depositRefundReference, description: T.maintenancePartRequests.description })
      .from(T.maintenancePartRequests).where(and(eq(T.maintenancePartRequests.storeId, storeId), inArray(T.maintenancePartRequests.id, ids)))),
    byIds(idsOf("warranty_claim"), (ids) => executor.select({ id: T.warrantyClaims.id, method: T.warrantyClaims.refundPaymentMethod, ref: T.warrantyClaims.refundReference, claim: T.warrantyClaims.claimNumber })
      .from(T.warrantyClaims).where(and(eq(T.warrantyClaims.storeId, storeId), inArray(T.warrantyClaims.id, ids)))),
    byIds(idsOf("expense"), (ids) => executor.select({ id: T.expenses.id, method: T.expenses.paymentMethod, ref: T.expenses.reference, category: T.expenses.category })
      .from(T.expenses).where(and(eq(T.expenses.storeId, storeId), inArray(T.expenses.id, ids)))),
    byIds(idsOf("financial_reversal"), (ids) => executor.select({ id: T.financialReversals.id, cashTx: T.financialReversals.reversalCashTransactionId })
      .from(T.financialReversals).where(and(eq(T.financialReversals.storeId, storeId), inArray(T.financialReversals.id, ids)))),
    byIds(idsOf("delivery_settlement"), (ids) => executor.select({ id: T.deliveryTransactions.id, ref: T.deliveryTransactions.reference, party: T.deliveryCompanies.name })
      .from(T.deliveryTransactions).leftJoin(T.deliveryCompanies, and(eq(T.deliveryCompanies.id, T.deliveryTransactions.deliveryCompanyId), eq(T.deliveryCompanies.storeId, storeId)))
      .where(and(eq(T.deliveryTransactions.storeId, storeId), inArray(T.deliveryTransactions.id, ids)))),
  ]);

  for (const r of salesRows) {
    const ref = r.ref?.trim();
    sources[sourceKey("sale", r.id)] = { method: r.method, saleType: r.saleType, party: r.party, reference: ref ? `فاتورة ${r.invoice} · مرجع ${ref}` : `فاتورة ${r.invoice}` };
  }
  for (const r of debtRows) sources[sourceKey("debt_payment", r.id)] = { method: r.method, party: r.party };
  for (const r of installmentRows) sources[sourceKey("installment_payment", r.id)] = { method: r.method, party: r.party };
  for (const r of supplierRows) sources[sourceKey("supplier_payment", r.id)] = { method: r.method, reference: r.ref || null, party: r.party || null };
  for (const r of payrollRows) sources[sourceKey("payroll", r.id)] = { method: r.method, reference: r.ref || null, party: r.party || null };
  for (const r of maintenanceRows) sources[sourceKey("external_maintenance", r.id)] = { method: r.method, party: r.party, reference: r.device || null };
  for (const r of partRows) {
    const key = sourceKey("maintenance_part_request", r.id);
    sources[`maintenance_part_deposit@${key}`] = { method: r.method, reference: r.ref || r.description || null };
    sources[`maintenance_part_deposit_refund@${key}`] = { method: r.refundMethod, reference: r.refundRef || r.description || null };
  }
  for (const r of warrantyRows) sources[sourceKey("warranty_claim", r.id)] = { method: r.method, reference: r.ref ? `مطالبة ${r.claim} · مرجع ${r.ref}` : `مطالبة ${r.claim}` };
  for (const r of expenseRows) sources[sourceKey("expense", r.id)] = { method: r.method, reference: r.ref || null, party: r.category || null };
  for (const r of reversalRows) sources[sourceKey("financial_reversal", r.id)] = { reversalHasCash: Boolean(r.cashTx) };
  for (const r of deliveryRows) sources[sourceKey("delivery_settlement", r.id)] = { method: "cash", reference: r.ref || null, party: r.party || null };
  Object.assign(sources, await loadHrAdvanceMoneySources(executor, storeId, refs));
  return sources;
}

async function loadDeferred(executor: Executor, storeId: string, date: string, dayStart: Date, dayEnd: Date): Promise<DeferredRowInput[]> {
  const T = schema;
  const [debtRows, installmentRows, deliveryRows, purchaseRows, advanceRows] = await Promise.all([
    executor.select({ id: T.debtTransactions.id, type: T.debtTransactions.type, amount: T.debtTransactions.amount, description: T.debtTransactions.description, notes: T.debtTransactions.notes, saleId: T.debtTransactions.saleId, maintenanceId: T.debtTransactions.externalMaintenanceId, createdAt: T.debtTransactions.createdAt, currency: T.debts.currency, direction: T.debts.direction, party: T.debts.customerName })
      .from(T.debtTransactions).innerJoin(T.debts, eq(T.debts.id, T.debtTransactions.debtId))
      .where(and(eq(T.debts.storeId, storeId), eq(T.debtTransactions.transactionDate, date), inArray(T.debtTransactions.type, ["purchase", "manual_correction"])))
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
    executor.select({ id: T.installments.id, total: T.installments.totalPrice, down: T.installments.downPayment, currency: T.installments.currency, party: T.installments.customerName, item: T.installments.itemDescription, status: T.installments.status, createdAt: T.installments.createdAt })
      .from(T.installments).where(and(eq(T.installments.storeId, storeId), eq(T.installments.startDate, date)))
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
    executor.select({ id: T.deliveryTransactions.id, iqd: T.deliveryTransactions.amountDinar, usd: T.deliveryTransactions.amountUSD, fee: T.deliveryTransactions.deliveryFee, ref: T.deliveryTransactions.reference, notes: T.deliveryTransactions.notes, party: T.deliveryCompanies.name, createdAt: T.deliveryTransactions.createdAt })
      .from(T.deliveryTransactions).leftJoin(T.deliveryCompanies, and(eq(T.deliveryCompanies.id, T.deliveryTransactions.deliveryCompanyId), eq(T.deliveryCompanies.storeId, storeId)))
      .where(and(eq(T.deliveryTransactions.storeId, storeId), eq(T.deliveryTransactions.transactionDate, date), eq(T.deliveryTransactions.transactionType, "sale")))
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
    executor.select({ id: T.supplierPurchases.id, name: T.supplierPurchases.name, model: T.supplierPurchases.model, qty: T.supplierPurchases.quantity, currency: T.supplierPurchases.purchaseCurrency, priceIQD: T.supplierPurchases.priceIQD, priceUSD: T.supplierPurchases.priceUSD, party: T.suppliers.name, createdAt: T.supplierPurchases.createdAt })
      .from(T.supplierPurchases).leftJoin(T.suppliers, and(eq(T.suppliers.id, T.supplierPurchases.supplierId), eq(T.suppliers.storeId, storeId)))
      // Customer buys are settled in cash (till) or as a payable debt (listed via debt rows), never on a supplier account.
      .where(and(eq(T.supplierPurchases.storeId, storeId), eq(T.supplierPurchases.purchaseDate, date), ne(T.supplierPurchases.supplierId, CUSTOMER_PURCHASE_SUPPLIER_ID), ne(T.supplierPurchases.supplierId, EXISTING_STOCK_SUPPLIER_ID), ne(T.supplierPurchases.status, "voided")))
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
    executor.select({ id: T.hrAdvances.id, amount: T.hrAdvances.amount, currency: T.hrAdvances.currency, reason: T.hrAdvances.reason, party: T.hrEmployees.name, approvedAt: T.hrAdvances.approvedAt })
      .from(T.hrAdvances).leftJoin(T.hrEmployees, and(eq(T.hrEmployees.id, T.hrAdvances.employeeId), eq(T.hrEmployees.storeId, storeId)))
      .where(and(eq(T.hrAdvances.storeId, storeId), gte(T.hrAdvances.approvedAt, dayStart), lt(T.hrAdvances.approvedAt, dayEnd), inArray(T.hrAdvances.status, ["approved", "deducted"])))
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
  ]);

  if ([debtRows,installmentRows,deliveryRows,purchaseRows,advanceRows].some(list => list.length > DAILY_MONEY_ROW_LIMIT)) {
    throw new Error("تجاوزت التزامات اليوم حد العرض؛ لا يمكن اعتماد تقرير ناقص");
  }
  const saleIds = uniq(debtRows.map((r) => r.saleId));
  const saleRows = await byIds(saleIds, (ids) => executor.select({ id: T.sales.id, invoice: T.sales.invoiceNumber, status: T.sales.status, saleType: T.sales.saleType })
    .from(T.sales).where(and(eq(T.sales.storeId, storeId), inArray(T.sales.id, ids))));
  const saleById = new Map(saleRows.map((r) => [r.id, r]));

  const out: DeferredRowInput[] = [];
  for (const r of debtRows) {
    const amount = n(r.amount);
    const isUsd = (r.currency || "IQD").toUpperCase() === "USD";
    const sale = r.saleId ? saleById.get(r.saleId) : undefined;
    out.push({
      id: `debt:${r.id}`,
      kind: r.type === "manual_correction" ? "debt_correction" : r.saleId ? (sale?.saleType === "partial" ? "partial_sale" : "credit_sale") : r.maintenanceId ? "maintenance_credit" : r.direction === "payable" ? (isCustomerPurchaseNote(r.notes) ? "customer_purchase_payable" : "manual_payable") : "manual_debt",
      amountIQD: isUsd ? 0 : amount,
      amountUSD: isUsd ? amount : 0,
      party: r.party,
      reference: r.type === "manual_correction" ? null : sale ? `فاتورة ${sale.invoice}` : r.notes || null,
      description: r.description || null,
      note: r.type === "manual_correction" ? (r.direction === "payable" ? "تصحيح دين علينا؛ السالب يخفض الالتزام" : "تصحيح دين لنا؛ السالب يخفض المستحق") : sale?.status === "voided" ? "أُلغيت الفاتورة لاحقاً" : null,
      at: r.createdAt,
    });
  }
  for (const r of installmentRows) {
    const financed = Math.max(0, n(r.total) - n(r.down));
    const isUsd = (r.currency || "IQD").toUpperCase() === "USD";
    out.push({
      id: `inst:${r.id}`,
      kind: "installment_sale",
      amountIQD: isUsd ? 0 : financed,
      amountUSD: isUsd ? financed : 0,
      party: r.party,
      reference: null,
      description: r.item || null,
      note: n(r.down) > 0 ? `المقدّم ${n(r.down).toLocaleString("en-US")} يظهر في حركات الأموال إن دُفع` : r.status === "cancelled" ? "العقد ملغى" : null,
      at: r.createdAt,
    });
  }
  for (const r of deliveryRows) {
    out.push({
      id: `dlv:${r.id}`,
      kind: "delivery_sale",
      amountIQD: n(r.iqd),
      amountUSD: n(r.usd),
      party: r.party || null,
      reference: r.ref || null,
      description: r.notes || null,
      note: n(r.fee) > 0 ? `أجرة التوصيل ${n(r.fee).toLocaleString("en-US")}` : null,
      at: r.createdAt,
    });
  }
  for (const r of purchaseRows) {
    const qty = Math.max(1, n(r.qty));
    const isIqd = (r.currency || "USD").toUpperCase() === "IQD";
    out.push({
      id: `pur:${r.id}`,
      kind: "supplier_purchase",
      amountIQD: isIqd ? n(r.priceIQD) * qty : 0,
      amountUSD: isIqd ? 0 : Math.round(n(r.priceUSD) * qty * 100) / 100,
      party: r.party || null,
      reference: null,
      description: [r.name, r.model].filter(Boolean).join(" ") + (qty > 1 ? ` × ${qty}` : ""),
      note: null,
      at: r.createdAt,
    });
  }
  for (const r of advanceRows) {
    const isUsd = (r.currency || "IQD").toUpperCase() === "USD";
    out.push({
      id: `adv:${r.id}`,
      kind: "employee_advance",
      amountIQD: isUsd ? 0 : n(r.amount),
      amountUSD: isUsd ? n(r.amount) : 0,
      party: r.party || null,
      reference: null,
      description: r.reason || null,
      note: null,
      at: r.approvedAt,
    });
  }
  return out;
}

export async function loadDailyMoneyReport(params: { storeId: string; date: string; storeName: string; executor?: Executor; now?: Date }): Promise<DailyMoneyReport> {
  const executor = params.executor ?? db;
  const { storeId, date } = params;
  const now = params.now ?? new Date();
  // TIMESTAMP transport/session is UTC (db.ts). Convert Baghdad midnight
  // exactly once, use an exclusive end, and leave business DATE fields below
  // as calendar strings. Do not add +03:00 again in SQL or driver settings.
  const dayStart = businessDayStartUtc(date);
  const dayEnd = businessDayEndUtcExclusive(date);
  const today = businessDate(now);
  const T = schema;

  const [tillDayRaw, journalDayRaw] = await Promise.all([
    executor.select(tillColumns()).from(T.cashRegisterTransactions)
      .where(and(eq(T.cashRegisterTransactions.storeId, storeId), gte(T.cashRegisterTransactions.createdAt, dayStart), lt(T.cashRegisterTransactions.createdAt, dayEnd)))
      .orderBy(T.cashRegisterTransactions.createdAt, T.cashRegisterTransactions.id)
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
    executor.select(journalColumns()).from(T.journalEntries)
      .where(and(eq(T.journalEntries.storeId, storeId), eq(T.journalEntries.entryDate, date)))
      .orderBy(T.journalEntries.sequenceNumber)
      .limit(DAILY_MONEY_ROW_LIMIT + 1),
  ]);
  const truncated = { till: tillDayRaw.length > DAILY_MONEY_ROW_LIMIT, journal: journalDayRaw.length > DAILY_MONEY_ROW_LIMIT };
  const tillDay = tillDayRaw.slice(0, DAILY_MONEY_ROW_LIMIT) as TillRowInput[];
  const journalDay = journalDayRaw.slice(0, DAILY_MONEY_ROW_LIMIT) as JournalRowInput[];

  // Counterparts on other days: a cash row today may have a journal entry
  // dated earlier (back-dated payment), and the reverse.
  const tillRefIds = uniq([...tillDay.map((r) => r.referenceId), ...tillDay.map((r) => r.id)]);
  const journalRefIds = uniq(journalDay.map((r) => r.referenceId));
  const [journalForTill, tillForJournal] = await Promise.all([
    byIds(tillRefIds, (ids) => executor.select(journalColumns()).from(T.journalEntries)
      .where(and(eq(T.journalEntries.storeId, storeId), inArray(T.journalEntries.referenceId, ids)))) as Promise<JournalRowInput[]>,
    byIds(journalRefIds, (ids) => executor.select(tillColumns()).from(T.cashRegisterTransactions)
      .where(and(eq(T.cashRegisterTransactions.storeId, storeId), or(inArray(T.cashRegisterTransactions.referenceId, ids), inArray(T.cashRegisterTransactions.id, ids))))) as Promise<TillRowInput[]>,
  ]);

  const sessionIdsFromTill = uniq(tillDay.map((r) => r.sessionId));
  const sessionFilters = [eq(T.cashRegisterSessions.sessionDate, date)];
  if (sessionIdsFromTill.length > 0) sessionFilters.push(inArray(T.cashRegisterSessions.id, sessionIdsFromTill));
  // Sessions left open from earlier days matter for today's report.
  if (date <= today) sessionFilters.push(and(eq(T.cashRegisterSessions.status, "open"), lt(T.cashRegisterSessions.sessionDate, date))!);

  const [sources, sessionsRaw, deferred, storeRows] = await Promise.all([
    loadSources(executor, storeId, [...tillDay, ...journalDay]),
    executor.select({
      id: T.cashRegisterSessions.id,
      sessionDate: T.cashRegisterSessions.sessionDate,
      status: T.cashRegisterSessions.status,
      openedBy: T.cashRegisterSessions.openedBy,
      openedByUserId: T.cashRegisterSessions.openedByUserId,
      openedByEmployeeId: T.cashRegisterSessions.openedByEmployeeId,
      closedBy: T.cashRegisterSessions.closedBy,
      closedByUserId: T.cashRegisterSessions.closedByUserId,
      closedByEmployeeId: T.cashRegisterSessions.closedByEmployeeId,
      openingBalanceIQD: T.cashRegisterSessions.openingBalanceIQD,
      openingBalanceUSD: T.cashRegisterSessions.openingBalanceUSD,
      closingBalanceIQD: T.cashRegisterSessions.closingBalanceIQD,
      closingBalanceUSD: T.cashRegisterSessions.closingBalanceUSD,
      differenceIQD: T.cashRegisterSessions.differenceIQD,
      differenceUSD: T.cashRegisterSessions.differenceUSD,
      openedAt: T.cashRegisterSessions.openedAt,
      closedAt: T.cashRegisterSessions.closedAt,
    }).from(T.cashRegisterSessions)
      .where(and(eq(T.cashRegisterSessions.storeId, storeId), or(...sessionFilters)))
      .limit(51),
    loadDeferred(executor, storeId, date, dayStart, dayEnd),
    executor.select({ name: T.stores.name }).from(T.stores).where(eq(T.stores.id, storeId)).limit(1),
  ]);
  if (sessionsRaw.length > 50) throw new Error("تجاوز عدد جلسات القاصة حد العرض؛ لا يمكن اعتماد تقرير ناقص");
  const sessions = sessionsRaw as SessionInput[];

  const sessionTotals = await byIds(uniq(sessions.map((s) => s.id)), (ids) => executor.select({
    sessionId: T.cashRegisterTransactions.sessionId,
    inIQD: sql<number>`COALESCE(SUM(CASE WHEN ${T.cashRegisterTransactions.direction} = 'in' THEN ${T.cashRegisterTransactions.amountIQD} ELSE 0 END), 0)`,
    outIQD: sql<number>`COALESCE(SUM(CASE WHEN ${T.cashRegisterTransactions.direction} = 'out' THEN ${T.cashRegisterTransactions.amountIQD} ELSE 0 END), 0)`,
    inUSD: sql<number>`COALESCE(SUM(CASE WHEN ${T.cashRegisterTransactions.direction} = 'in' THEN ${T.cashRegisterTransactions.amountUSD} ELSE 0 END), 0)`,
    outUSD: sql<number>`COALESCE(SUM(CASE WHEN ${T.cashRegisterTransactions.direction} = 'out' THEN ${T.cashRegisterTransactions.amountUSD} ELSE 0 END), 0)`,
    count: sql<number>`COUNT(*)`,
  }).from(T.cashRegisterTransactions)
    .where(and(eq(T.cashRegisterTransactions.storeId, storeId), inArray(T.cashRegisterTransactions.sessionId, ids)))
    .groupBy(T.cashRegisterTransactions.sessionId)) as SessionTotalsInput[];

  const userIds = uniq([
    ...tillDay.map((r) => r.userId), ...journalDay.map((r) => r.userId),
    ...sessions.flatMap((s) => [s.openedByUserId, s.closedByUserId]),
  ]);
  const employeeIds = uniq([
    ...tillDay.map((r) => r.employeeId), ...journalDay.map((r) => r.employeeId),
    ...sessions.flatMap((s) => [s.openedByEmployeeId, s.closedByEmployeeId]),
  ]);
  const [userRows, employeeRows] = await Promise.all([
    byIds(userIds, (ids) => executor.select({ openId: T.users.openId, displayName: T.users.displayName, name: T.users.name, username: T.users.username })
      .from(T.users).where(and(eq(T.users.storeId, storeId), inArray(T.users.openId, ids)))),
    byIds(employeeIds, (ids) => executor.select({ id: T.hrEmployees.id, name: T.hrEmployees.name })
      .from(T.hrEmployees).where(and(eq(T.hrEmployees.storeId, storeId), inArray(T.hrEmployees.id, ids)))),
  ]);
  const names: Record<string, string> = {};
  for (const u of userRows) {
    const label = (u.displayName || u.name || u.username || "").trim();
    if (u.openId && label) names[`u:${u.openId}`] = label;
  }
  for (const e of employeeRows) if (e.name?.trim()) names[`e:${e.id}`] = e.name.trim();

  return buildDailyMoneyReport(withPayrollEventMoneySources({
    date,
    today,
    generatedAt: now.toISOString(),
    storeName: storeRows[0]?.name || params.storeName,
    tillDay,
    journalDay,
    journalForTill,
    tillForJournal,
    sources,
    sessions,
    sessionTotals,
    names,
    deferred,
    truncated,
  }));
}
