import type {
  FinancialStatement,
  FinancialStatementRow,
  StatementCurrency,
  StatementKind,
} from "./financialStatement";

export type StatementMoney = string | number | null | undefined;
export type StatementMovementKind = "totalChange" | "adjustment" | "payment";

export type StatementMovement = {
  id: string;
  date: string;
  description: string;
  reference?: string | null;
  /** Positive increases the balance; negative decreases it. */
  amount: StatementMoney;
  paymentMethod?: string | null;
  notes?: string | null;
  kind: StatementMovementKind;
  /** Stable source ordering for events that share a business date. */
  sequence?: string | number | Date | null;
};

export type StatementScheduleInput = {
  startDate: string;
  numberOfMonths: number;
  monthlyPayment: StatementMoney;
  downPayment: StatementMoney;
  nextPaymentDate: string | null;
};

export type FinancialStatementCalculationInput = {
  kind: StatementKind;
  id: string;
  title: string;
  storeName: string;
  storePhone: string | null;
  storeAddress: string | null;
  partyName: string;
  partyPhone: string | null;
  description: string | null;
  direction: "receivable" | "payable";
  currency: StatementCurrency;
  status: string;
  issuedAt: string;
  period: { dateFrom?: string; dateTo?: string };
  registeredTotal: StatementMoney;
  registeredPaid: StatementMoney;
  currentBalance: StatementMoney;
  /** A known old balance, deliberately not emitted as an invented row. */
  openingBalance?: StatementMoney;
  openingWarning?: string;
  movements: StatementMovement[];
  /**
   * A contract registration is a record source, not a fabricated payment. Its
   * amount is derived as the current registered total less signed adjustments.
   */
  derivedInitialRegistration?: Omit<StatementMovement, "amount" | "kind">;
  reconcileRegisteredTotalWithTotalChanges?: boolean;
  reconcileRegisteredPaidWithPayments?: boolean;
  warnings?: string[];
  schedule: StatementScheduleInput | null;
};

type NormalizedMovement = Omit<StatementMovement, "amount"> & {
  amountMinor: bigint;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HUNDRED = 100n;

/** Returns true only for real Gregorian dates in canonical YYYY-MM-DD form. */
export function isCanonicalFinancialDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function moneyToMinor(value: StatementMoney): bigint | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    // Database decimals arrive as strings. Number input is retained for pure
    // callers/tests, while toFixed prevents binary float tails from becoming
    // false precision in the parser below.
    value = value.toFixed(2);
  }
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^([+-]?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = BigInt(match[2]);
  const fractional = BigInt((match[3] || "").padEnd(2, "0") || "0");
  return sign * (whole * HUNDRED + fractional);
}

export function minorToMajor(value: bigint): number {
  // FinancialStatement is intentionally a JSON/numeric public contract. All
  // arithmetic up to this boundary remains exact in integer minor units.
  const result = Number(value) / 100;
  return Object.is(result, -0) ? 0 : result;
}

function readMoney(value: StatementMoney, field: string, warnings: string[]): bigint {
  const minor = moneyToMinor(value);
  if (minor !== null) return minor;
  warnings.push(`قيمة ${field} غير صالحة في السجل؛ عُرضت كصفر دون تعديل السجل.`);
  return 0n;
}

function sequenceKey(value: StatementMovement["sequence"]): string {
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined) return "";
  return String(value);
}

function normalizedMovements(
  movements: StatementMovement[],
  warnings: string[],
): NormalizedMovement[] {
  const normalized: NormalizedMovement[] = [];
  for (const movement of movements) {
    if (!isCanonicalFinancialDate(movement.date)) {
      warnings.push(`تم استبعاد حركة ${movement.id} لأن تاريخها غير صالح.`);
      continue;
    }
    const amountMinor = moneyToMinor(movement.amount);
    if (amountMinor === null) {
      warnings.push(`تم استبعاد حركة ${movement.id} لأن مبلغها غير صالح.`);
      continue;
    }
    normalized.push({ ...movement, amountMinor });
  }
  return normalized.sort((left, right) => (
    left.date.localeCompare(right.date)
    || sequenceKey(left.sequence).localeCompare(sequenceKey(right.sequence))
    || left.id.localeCompare(right.id)
  ));
}

function withinPeriod(
  date: string,
  period: { dateFrom?: string; dateTo?: string },
): boolean {
  return (!period.dateFrom || date >= period.dateFrom)
    && (!period.dateTo || date <= period.dateTo);
}

function rowForMovement(movement: NormalizedMovement, balanceMinor: bigint): FinancialStatementRow {
  const increase = movement.amountMinor > 0n ? movement.amountMinor : 0n;
  const decrease = movement.amountMinor < 0n ? -movement.amountMinor : 0n;
  return {
    id: movement.id,
    date: movement.date,
    description: movement.description,
    reference: movement.reference || null,
    increase: minorToMajor(increase),
    decrease: minorToMajor(decrease),
    balance: minorToMajor(balanceMinor),
    paymentMethod: movement.paymentMethod || null,
    notes: movement.notes || null,
  };
}

/**
 * Creates a FinancialStatement from already-authorized record data. It never
 * changes a persisted total to force reconciliation: reconstructed closing
 * balances and record-side current balances deliberately remain separate.
 */
export function calculateFinancialStatement(
  input: FinancialStatementCalculationInput,
): FinancialStatement {
  const warnings = [...(input.warnings || [])];
  const registeredTotalMinor = readMoney(input.registeredTotal, "الإجمالي المسجل", warnings);
  const registeredPaidMinor = readMoney(input.registeredPaid, "المدفوع المسجل", warnings);
  const currentBalanceMinor = readMoney(input.currentBalance, "الرصيد الحالي المسجل", warnings);
  const openingSeedMinor = input.openingBalance === undefined
    ? 0n
    : readMoney(input.openingBalance, "الرصيد السابق", warnings);
  if (input.openingBalance !== undefined && input.openingWarning) {
    warnings.push(input.openingWarning);
  }

  const events = normalizedMovements(input.movements, warnings);
  if (input.derivedInitialRegistration) {
    const adjustmentTotal = events
      .filter(event => event.kind === "adjustment")
      .reduce((sum, event) => sum + event.amountMinor, 0n);
    const derivedInitialMinor = registeredTotalMinor - adjustmentTotal;
    const registration = input.derivedInitialRegistration;
    if (derivedInitialMinor < 0n) {
      warnings.push("لا يمكن اشتقاق مبلغ تسجيل العقد من الإجمالي والتعديلات لأن النتيجة سالبة.");
    } else if (!isCanonicalFinancialDate(registration.date)) {
      warnings.push("لا يمكن إظهار تسجيل العقد لأن تاريخ بدء العقد غير صالح.");
    } else {
      events.push({
        ...registration,
        kind: "totalChange",
        amountMinor: derivedInitialMinor,
      });
      events.sort((left, right) => (
        left.date.localeCompare(right.date)
        || sequenceKey(left.sequence).localeCompare(sequenceKey(right.sequence))
        || left.id.localeCompare(right.id)
      ));
    }
  }

  const totalEvidenceMinor = events
    .filter(event => event.kind !== "payment")
    .reduce((sum, event) => sum + event.amountMinor, 0n);
  if (input.reconcileRegisteredTotalWithTotalChanges && openingSeedMinor + totalEvidenceMinor !== registeredTotalMinor) {
    warnings.push("إجمالي الحركات المسجل لا يطابق الإجمالي الحالي؛ لم تُضف حركة تسوية افتراضية.");
  }

  const paymentEvidenceMinor = events
    .filter(event => event.kind === "payment")
    .reduce((sum, event) => sum - event.amountMinor, 0n);
  if (input.reconcileRegisteredPaidWithPayments && paymentEvidenceMinor !== registeredPaidMinor) {
    warnings.push("إجمالي سندات الدفعات لا يطابق المدفوع الحالي؛ لم تُضف دفعة أو استرداداً افتراضياً.");
  }

  let openingMinor = openingSeedMinor;
  if (input.period.dateFrom) {
    for (const event of events) {
      if (event.date < input.period.dateFrom) openingMinor += event.amountMinor;
    }
  }

  let runningMinor = openingMinor;
  let increasesMinor = 0n;
  let decreasesMinor = 0n;
  const rows: FinancialStatementRow[] = [];
  for (const event of events) {
    if (!withinPeriod(event.date, input.period)) continue;
    runningMinor += event.amountMinor;
    if (event.amountMinor >= 0n) increasesMinor += event.amountMinor;
    else decreasesMinor -= event.amountMinor;
    rows.push(rowForMovement(event, runningMinor));
  }

  const reconstructedCurrentMinor = openingSeedMinor
    + events.reduce((sum, event) => sum + event.amountMinor, 0n);
  if (reconstructedCurrentMinor !== currentBalanceMinor) {
    warnings.push("رصيد سجل الحركات لا يطابق الرصيد الحالي المسجل؛ عُرض الفرق كما هو دون اختراع حركة مطابقة.");
  }

  const schedule = input.schedule
    ? {
        startDate: input.schedule.startDate,
        numberOfMonths: input.schedule.numberOfMonths,
        monthlyPayment: minorToMajor(readMoney(input.schedule.monthlyPayment, "القسط الشهري", warnings)),
        downPayment: minorToMajor(readMoney(input.schedule.downPayment, "الدفعة الأولى", warnings)),
        nextPaymentDate: input.schedule.nextPaymentDate,
      }
    : null;

  return {
    kind: input.kind,
    id: input.id,
    title: input.title,
    storeName: input.storeName,
    storePhone: input.storePhone,
    storeAddress: input.storeAddress,
    partyName: input.partyName,
    partyPhone: input.partyPhone,
    description: input.description,
    direction: input.direction,
    currency: input.currency,
    status: input.status,
    issuedAt: input.issuedAt,
    period: {
      dateFrom: input.period.dateFrom || null,
      dateTo: input.period.dateTo || null,
    },
    openingBalance: minorToMajor(openingMinor),
    periodIncreases: minorToMajor(increasesMinor),
    periodDecreases: minorToMajor(decreasesMinor),
    closingBalance: minorToMajor(runningMinor),
    currentBalance: minorToMajor(currentBalanceMinor),
    registeredTotal: minorToMajor(registeredTotalMinor),
    registeredPaid: minorToMajor(registeredPaidMinor),
    warnings,
    rows,
    schedule,
  };
}
