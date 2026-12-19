import { statementOrder } from "./statementOrder";
import { debtReceiptDisplay } from "../shared/debtReceiptDisplay";
import {
  calculateFinancialStatement,
  isCanonicalFinancialDate,
  moneyToMinor,
  minorToMajor,
  type StatementMovement,
} from "../shared/financialStatementCalculations";

/** Pure, read-only reconciliation. Identity/tenant authorization belongs to the loader. */
export type StatementCurrency = "IQD" | "USD";
export type StatementAuditStatus = "matched" | "review" | "legacy" | "incomplete";
export type StatementWarning = {
  code: "legacy_opening" | "installment_paid_evidence_mismatch"
    | "debt_paid_evidence_mismatch" | "registered_total_evidence_mismatch"
    | "remaining_evidence_mismatch" | "ambiguous_duplicate" | "incomplete_evidence";
  currency: StatementCurrency;
  amount: number;
  referenceId: string;
  message: string;
};
export type StatementEntry = {
  id: string;
  date: string;
  currency: StatementCurrency;
  type: string;
  description: string;
  debit: number;
  credit: number;
  referenceId: string;
};

type Input = {
  debts: any[];
  installments: any[];
  debtHistory: any[];
  debtCollections: Array<{ payment: any; debt?: any; installment?: any }>;
  installmentHistory: any[];
  installmentCollections: Array<{ payment: any; debt?: any; installment?: any }>;
  dateFrom?: string;
  dateTo?: string;
};
const severity: Record<StatementAuditStatus, number> = { matched: 0, legacy: 1, review: 2, incomplete: 3 };
const currencyOf = (row: any): StatementCurrency => row?.currency === "USD" ? "USD" : "IQD";
const legacyMessage = "الرصيد السابق غير مفصل في حركات الدين ومصدر تاريخه غير معروف؛ عُرض كبداية غير مؤرخة دون إنشاء حركة وهمية.";
const sum = (values: number[]) => values.reduce((total, value) => total + (moneyToMinor(value) ?? 0n), 0n);

export function buildCustomerStatement(input: Input) {
  if ((input.dateFrom !== undefined && !isCanonicalFinancialDate(input.dateFrom))
    || (input.dateTo !== undefined && !isCanonicalFinancialDate(input.dateTo))
    || (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo)) {
    throw new Error("فترة الكشف غير صالحة؛ يجب استخدام تواريخ صحيحة وألا تسبق النهاية البداية.");
  }
  const warnings: StatementWarning[] = [];
  let auditStatus: StatementAuditStatus = "matched";
  const escalate = (status: StatementAuditStatus) => {
    if (severity[status] > severity[auditStatus]) auditStatus = status;
  };
  const warn = (code: StatementWarning["code"], referenceId: string, currency: StatementCurrency, message: string, amount = 0) => {
    warnings.push({ code, referenceId, currency, message, amount });
  };
  const incomplete = (referenceId: string, currency: StatementCurrency, message: string) => {
    escalate("incomplete");
    warn("incomplete_evidence", referenceId, currency, message);
  };
  // Duplicate source IDs are ambiguous even if amounts agree. Exclude every
  // claimant, rather than arbitrarily choosing one or multiplying its value.
  const unique = <T,>(rows: T[], record: (row: T) => any, reference: (row: any) => string,
    warningCurrency: (row: any) => StatementCurrency = currencyOf): T[] => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const source = record(row);
      if (typeof source?.id === "string" && source.id) counts.set(source.id, (counts.get(source.id) ?? 0) + 1);
    }
    const reported = new Set<string>();
    return rows.filter(row => {
      const source = record(row);
      if (typeof source?.id !== "string" || !source.id) {
        incomplete(reference(source) || "", warningCurrency(source), "تم استبعاد سجل بلا معرّف مصدر صالح؛ أدلة الكشف غير مكتملة.");
        return false;
      }
      if (counts.get(source.id)! > 1) {
        const claim = `${source.id}:${reference(source)}`;
        if (!reported.has(claim)) {
          reported.add(claim);
          escalate("review");
          warn("ambiguous_duplicate", reference(source), warningCurrency(source), "معرّف مصدر مكرر؛ استُبعدت الأدلة الملتبسة دون اختيار سجل أو إنشاء حركة تسوية.");
        }
        return false;
      }
      return true;
    });
  };
  const debts = unique(input.debts, row => row, row => row?.id);
  const installments = unique(input.installments, row => row, row => row?.id);
  const debtById = new Map(debts.map(row => [row.id, row]));
  const installmentById = new Map(installments.map(row => [row.id, row]));
  const grouped = <T,>(rows: T[], source: (row: T) => any, field: string, parents: Map<string, any>) => {
    const groups = new Map<string, T[]>();
    for (const row of unique(rows, source, record => record?.[field], record => currencyOf(parents.get(record?.[field]) ?? record))) {
      const record = source(row);
      const parent = parents.get(record[field]);
      if (!parent) {
        incomplete(record[field] || "", currencyOf(record), "تم استبعاد حركة بلا سجل أصل مصرح به؛ أدلة الكشف غير مكتملة.");
        continue;
      }
      // A joined parent or explicit evidence currency must agree with the
      // authorized source. Never move contradictory evidence to another currency.
      const joined = (row as any).debt ?? (row as any).installment;
      if ((record.currency != null && record.currency !== parent.currency)
        || (joined && (joined.id !== parent.id || joined.currency !== parent.currency))) {
        incomplete(parent.id, currencyOf(parent), "تم استبعاد دليل لا يطابق سجل الأصل أو عملته؛ لا تُدمج العملات.");
        continue;
      }
      const group = groups.get(parent.id) ?? [];
      group.push(row);
      groups.set(parent.id, group);
    }
    return groups;
  };
  const debtHistory = grouped(input.debtHistory, row => row, "debtId", debtById);
  const debtReceipts = grouped(input.debtCollections, row => row.payment, "debtId", debtById);
  const installmentHistory = grouped(input.installmentHistory, row => row, "installmentId", installmentById);
  const installmentReceipts = grouped(input.installmentCollections, row => row.payment, "installmentId", installmentById);
  const entries: StatementEntry[] = [];
  const order = statementOrder<StatementEntry>();
  const seeds: Record<StatementCurrency, bigint> = { IQD: 0n, USD: 0n };
  const debtsWithRawHistory = new Set(input.debtHistory.map(row => row.debtId));

  const reconcile = (record: any, kind: "debt" | "installment", history: any[], collections: Array<{ payment: any }>) => {
    const currency = currencyOf(record);
    let validEvidence = true;
    if (record.currency !== "IQD" && record.currency !== "USD") {
      incomplete(record.id, currency, "عملة سجل الأصل غير صالحة أو مفقودة؛ لا يمكن اعتماد المطابقة.");
      // Preserve historical undefined-IQD compatibility, but do not silently
      // convert an explicitly unsupported currency into IQD.
      if (record.currency != null) return;
      validEvidence = false;
    }
    const total = moneyToMinor(kind === "debt" ? record.totalAmount : record.totalPrice);
    const paid = moneyToMinor(record.paidAmount);
    const remaining = moneyToMinor(record.remainingAmount);
    if (total === null || paid === null || remaining === null) {
      incomplete(record.id, currency, "الإجمالي أو المدفوع أو المتبقي المسجل مفقود أو غير صالح؛ لا يمكن اعتماد المطابقة.");
      validEvidence = false;
    }
    const metadata = new Map<string, { type: string; sequence: any }>();
    const movements: StatementMovement[] = [];
    const movement = (source: any, id: string, date: string, amount: unknown, type: string, description: string, movementKind: StatementMovement["kind"]) => {
      if (!isCanonicalFinancialDate(date) || moneyToMinor(amount as any) === null) {
        incomplete(record.id, currency, "تم استبعاد حركة بتاريخ أو مبلغ غير صالح؛ أدلة الكشف غير مكتملة.");
        validEvidence = false;
        return;
      }
      metadata.set(id, { type, sequence: source.createdAt });
      movements.push({ id, date, amount: amount as string | number, description, kind: movementKind, sequence: source.createdAt });
    };
    for (const row of history) {
      movement(row, `${kind}-${row.id}`, row.transactionDate, row.amount, row.type,
        kind === "debt" ? row.description || "حركة دين" : row.notes || "تعديل عقد أقساط",
        kind === "debt" ? "totalChange" : "adjustment");
    }
    for (const { payment } of collections) {
      const amount = moneyToMinor(payment.amount);
      const negative = amount !== null && amount < 0n;
      const reversal = negative && kind === "debt" && /^dpay-reversal-[a-f0-9]{40}$/.test(payment.id);
      const display = kind === "debt" ? debtReceiptDisplay(payment) : null;
      const description = display?.label ? [display.label, display.note].filter(Boolean).join(" · ")
        : payment.notes || (negative ? kind === "debt" ? "رد دفعة زائدة" : "رد دفعة قسط زائدة" : kind === "debt" ? "سداد دين" : "سداد قسط");
      movement(payment, `${kind}-payment-${payment.id}`, payment.paymentDate,
        amount === null ? undefined : minorToMajor(-amount),
        reversal ? "debt_payment_reversal" : negative ? `${kind}_refund` : `${kind}_payment`, description, "payment");
    }
    const marker = record.legacyOpeningTotalAmount;
    const hasMarker = kind === "debt" && marker !== null && marker !== undefined && marker !== "";
    // Raw history presence matters: malformed/duplicate history must never be
    // reinterpreted as a genuine legacy debt with an invented opening.
    const rawHasHistory = kind === "debt" && debtsWithRawHistory.has(record.id);
    const legacy = kind === "debt" && (hasMarker || !rawHasHistory);
    const opening = legacy ? hasMarker ? moneyToMinor(marker) : total : 0n;
    if (legacy && opening === null) {
      incomplete(record.id, currency, "الرصيد السابق غير صالح؛ لا يمكن اعتماد المطابقة.");
      validEvidence = false;
    }
    if (legacy) {
      escalate("legacy");
      if (opening !== null && opening > 0n) warn("legacy_opening", record.id, currency, legacyMessage, minorToMajor(opening));
    }
    const registrationId = `installment-${record.id}`;
    if (kind === "installment") metadata.set(registrationId, { type: "installment_opened", sequence: record.createdAt });
    const statement = calculateFinancialStatement({
      kind, id: record.id, title: "كشف حساب عميل", storeName: "", storePhone: null, storeAddress: null,
      partyName: "", partyPhone: null, description: null, direction: "receivable", currency,
      status: record.status || "", issuedAt: "", period: {},
      registeredTotal: total === null ? undefined : minorToMajor(total),
      registeredPaid: paid === null ? undefined : minorToMajor(paid),
      currentBalance: remaining === null ? undefined : minorToMajor(remaining),
      ...(legacy && opening !== null ? { openingBalance: minorToMajor(opening) } : {}),
      movements,
      ...(kind === "installment" && total !== null ? { derivedInitialRegistration: {
        id: registrationId, date: record.startDate, description: record.itemDescription || "عقد أقساط", sequence: record.createdAt,
      } } : {}),
      reconcileRegisteredTotalWithTotalChanges: true, reconcileRegisteredPaidWithPayments: true, schedule: null,
    });
    // Invalid/negative derived registrations must not disappear behind an audit
    // match. The shared calculator excludes them without fabricating a row.
    if (kind === "installment" && !statement.rows.some(row => row.id === registrationId)) {
      incomplete(record.id, currency, "تعذر اشتقاق تسجيل عقد صالح من تاريخ البدء والإجمالي والتعديلات.");
      validEvidence = false;
    }
    const ownSeed = legacy && opening !== null ? opening : 0n;
    seeds[currency] += ownSeed;
    for (const row of statement.rows) {
      const meta = metadata.get(row.id)!;
      entries.push(order.record({ id: row.id, date: row.date, currency, type: meta.type,
        description: row.description, debit: row.increase, credit: row.decrease, referenceId: record.id }, meta.sequence));
    }
    const paymentEvidence = sum(movements.filter(row => row.kind === "payment").map(row => -minorToMajor(moneyToMinor(row.amount)!)));
    const ambiguous = warnings.some(row => row.code === "ambiguous_duplicate" && row.referenceId === record.id);
    if (!ambiguous && paid !== null && paid !== 0n && !movements.some(row => row.kind === "payment")) {
      incomplete(record.id, currency, "المبلغ المدفوع المسجل بلا إيصالات دفع صالحة محفوظة؛ لم تُنشأ دفعة افتراضية.");
      validEvidence = false;
    }
    // Keep the established installment warning fields and signed gap, even
    // when incomplete evidence prevents describing the gap as confirmed.
    if (paid !== null && paymentEvidence !== paid) {
      warn(kind === "installment" ? "installment_paid_evidence_mismatch" : "debt_paid_evidence_mismatch",
        record.id, currency, kind === "installment"
          ? "المبلغ المدفوع المسجل في العقد لا يطابق إيصالات الدفع المحفوظة؛ الفرق غير مدرج في الكشف."
          : "المبلغ المدفوع المسجل لا يطابق إيصالات الدفع المحفوظة؛ الفرق غير مدرج في الكشف.", minorToMajor(paid - paymentEvidence));
    }
    const missing = warnings.some(row => row.code === "incomplete_evidence" && row.referenceId === record.id);
    // Only complete, unambiguous evidence confirms a numerical discrepancy.
    if (validEvidence && !ambiguous && !missing && total !== null && paid !== null && remaining !== null) {
      const totalEvidence = ownSeed + sum(statement.rows.map(row => row.increase - row.decrease)) + paymentEvidence;
      const reconstructed = totalEvidence - paymentEvidence;
      if (totalEvidence !== total) {
        escalate("review");
        warn("registered_total_evidence_mismatch", record.id, currency, "إجمالي الحركات لا يطابق الإجمالي المسجل؛ لم تُضف حركة تسوية افتراضية.", minorToMajor(total - totalEvidence));
      }
      if (paymentEvidence !== paid) escalate("review");
      if (reconstructed !== remaining || total - paid !== remaining) {
        escalate("review");
        warn("remaining_evidence_mismatch", record.id, currency, "الرصيد المتبقي المسجل لا يطابق أدلة الحركات أو الإجمالي ناقص المدفوع؛ عُرض الفرق دون حركة مطابقة.", minorToMajor(remaining - reconstructed));
      }
    }
  };
  for (const debt of debts) reconcile(debt, "debt", debtHistory.get(debt.id) ?? [], debtReceipts.get(debt.id) ?? []);
  for (const installment of installments) reconcile(installment, "installment", installmentHistory.get(installment.id) ?? [], installmentReceipts.get(installment.id) ?? []);
  order.sort(entries, row => {
    switch (row.type) {
      case "installment_opened": case "purchase": return 0;
      case "debt_payment": case "installment_payment": return 2;
      case "debt_payment_reversal": case "debt_refund": case "installment_refund": return 3;
      default: return 1;
    }
  });
  const running = { ...seeds };
  const ledger = entries.map(entry => {
    running[entry.currency] += (moneyToMinor(entry.debit) ?? 0n) - (moneyToMinor(entry.credit) ?? 0n);
    return { ...entry, runningBalance: minorToMajor(running[entry.currency]) };
  });
  const totalsByCurrency = {} as Record<StatementCurrency, { opening: number; closing: number; current: number }>;
  for (const currency of ["IQD", "USD"] as const) {
    const own = ledger.filter(entry => entry.currency === currency);
    const before = input.dateFrom ? own.filter(entry => entry.date < input.dateFrom!) : [];
    const through = own.filter(entry => !input.dateTo || entry.date <= input.dateTo);
    const base = minorToMajor(seeds[currency]);
    totalsByCurrency[currency] = {
      opening: before.length ? before[before.length - 1].runningBalance : base,
      closing: through.length ? through[through.length - 1].runningBalance : base,
      current: own.length ? own[own.length - 1].runningBalance : base,
    };
  }
  return {
    entries: ledger.filter(entry => (!input.dateFrom || entry.date >= input.dateFrom) && (!input.dateTo || entry.date <= input.dateTo)),
    totalsByCurrency, warnings, auditStatus: auditStatus as StatementAuditStatus,
    // Compatibility scalars describe IQD only, and remain reconstructed balances.
    openingBalance: totalsByCurrency.IQD.opening,
    closingBalance: totalsByCurrency.IQD.closing,
    currentBalance: totalsByCurrency.IQD.current,
  };
}
