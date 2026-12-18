/**
 * Debt direction: who owes whom.
 *
 * - "receivable" (لنا): the party owes the store. Credit sales, credit repairs
 *   and manual debts recorded "لنا". Collecting a payment brings money IN.
 * - "payable" (علينا): the store owes the party (goods or cash taken on
 *   credit from a person or shop). Paying it takes money OUT.
 *
 * Rows created before the column existed are receivables (DB default).
 * IQD and USD are tracked separately and never added together.
 */
export const DEBT_DIRECTIONS = ["receivable", "payable"] as const;
export type DebtDirection = (typeof DEBT_DIRECTIONS)[number];

export function normalizeDebtDirection(value: unknown): DebtDirection {
  return value === "payable" ? "payable" : "receivable";
}

export const DEBT_DIRECTION_LABELS: Record<
  DebtDirection,
  {
    /** Short tag shown on cards and tabs. */
    short: string;
    /** Full name of the kind of debt. */
    title: string;
    /** One-line explanation used in the create dialog. */
    hint: string;
    /** Label for the other party's name field. */
    party: string;
    /** Button/dialog title for a payment against this debt. */
    paymentAction: string;
    /** Success message after a payment. */
    paymentDone: string;
    /** Word for the amount already settled. */
    settled: string;
    /** Default description of a new manual debt. */
    defaultDescription: string;
    /** Default description when more is added to an existing debt. */
    addMoreDescription: string;
  }
> = {
  receivable: {
    short: "لنا",
    title: "دين لنا",
    hint: "شخص أخذ منا بضاعة أو مبلغاً وسيدفع لنا لاحقاً",
    party: "اسم المدين (الزبون)",
    paymentAction: "تحصيل دفعة",
    paymentDone: "تم تحصيل الدفعة",
    settled: "المحصّل",
    defaultDescription: "دين جديد لنا",
    addMoreDescription: "شراء إضافي بالدين",
  },
  payable: {
    short: "علينا",
    title: "دين علينا",
    hint: "أخذنا من شخص أو محل بضاعة أو مبلغاً وسندفع له لاحقاً",
    party: "اسم الدائن (لمن ندين)",
    paymentAction: "سداد دفعة",
    paymentDone: "تم سداد الدفعة",
    settled: "المسدَّد",
    defaultDescription: "دين جديد علينا",
    addMoreDescription: "مبلغ إضافي علينا",
  },
};

/** Till / journal movement type for a payment against a debt. */
export function debtPaymentMoneyType(direction: DebtDirection): "debt_collection" | "debt_repayment" {
  return direction === "payable" ? "debt_repayment" : "debt_collection";
}

export interface DebtBalanceRow {
  direction?: string | null;
  currency?: string | null;
  status?: string | null;
  totalAmount?: string | number | null;
  paidAmount?: string | number | null;
  remainingAmount?: string | number | null;
}

export interface DebtDirectionTotals {
  count: number;
  active: number;
  paid: number;
  totalIQD: number;
  paidIQD: number;
  remainingIQD: number;
  totalUSD: number;
  paidUSD: number;
  remainingUSD: number;
}

const toMinor = (value: unknown) => Math.round((Number(value) || 0) * 100);

/**
 * Totals per direction and currency, computed in minor units so that
 * decimal(14,2) amounts add up exactly. `net*` = لنا − علينا per currency.
 */
export function summarizeDebts(rows: DebtBalanceRow[]): {
  receivable: DebtDirectionTotals;
  payable: DebtDirectionTotals;
  netIQD: number;
  netUSD: number;
} {
  const blank = () => ({ count: 0, active: 0, paid: 0, totalIQD: 0, paidIQD: 0, remainingIQD: 0, totalUSD: 0, paidUSD: 0, remainingUSD: 0 });
  const minor = { receivable: blank(), payable: blank() };
  for (const row of rows) {
    const bucket = minor[normalizeDebtDirection(row.direction)];
    bucket.count += 1;
    if (row.status === "paid") bucket.paid += 1;
    else bucket.active += 1;
    const usd = (row.currency || "IQD").toUpperCase() === "USD";
    if (usd) {
      bucket.totalUSD += toMinor(row.totalAmount);
      bucket.paidUSD += toMinor(row.paidAmount);
      bucket.remainingUSD += toMinor(row.remainingAmount);
    } else {
      bucket.totalIQD += toMinor(row.totalAmount);
      bucket.paidIQD += toMinor(row.paidAmount);
      bucket.remainingIQD += toMinor(row.remainingAmount);
    }
  }
  const fromMinor = (t: DebtDirectionTotals): DebtDirectionTotals => ({
    count: t.count,
    active: t.active,
    paid: t.paid,
    totalIQD: t.totalIQD / 100,
    paidIQD: t.paidIQD / 100,
    remainingIQD: t.remainingIQD / 100,
    totalUSD: t.totalUSD / 100,
    paidUSD: t.paidUSD / 100,
    remainingUSD: t.remainingUSD / 100,
  });
  return {
    receivable: fromMinor(minor.receivable),
    payable: fromMinor(minor.payable),
    netIQD: (minor.receivable.remainingIQD - minor.payable.remainingIQD) / 100,
    netUSD: (minor.receivable.remainingUSD - minor.payable.remainingUSD) / 100,
  };
}
