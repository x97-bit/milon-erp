import { describe, expect, it } from "vitest";
import { calculateFinancialStatement, isCanonicalFinancialDate } from "../shared/financialStatementCalculations";

function base(overrides: Partial<Parameters<typeof calculateFinancialStatement>[0]> = {}) {
  return {
    kind: "debt" as const,
    id: "record-1",
    title: "كشف",
    storeName: "المتجر",
    storePhone: null,
    storeAddress: null,
    partyName: "الطرف",
    partyPhone: null,
    description: null,
    direction: "receivable" as const,
    currency: "USD" as const,
    status: "active",
    issuedAt: "2026-10-02T00:00:00.000Z",
    period: {},
    registeredTotal: "0",
    registeredPaid: "0",
    currentBalance: "0",
    movements: [],
    schedule: null,
    ...overrides,
  };
}

describe("financial statement calculations", () => {
  it("uses USD cents exactly and represents receivable/payable with the same signed ledger", () => {
    const receivable = calculateFinancialStatement(base({
      registeredTotal: "150.50",
      registeredPaid: "20.25",
      currentBalance: "130.25",
      movements: [
        { id: "p", date: "2026-10-01", description: "زيادة", amount: "150.50", kind: "totalChange" },
        { id: "r", date: "2026-10-02", description: "دفع", amount: "-20.25", kind: "payment" },
      ],
      reconcileRegisteredTotalWithTotalChanges: true,
      reconcileRegisteredPaidWithPayments: true,
    }));
    const payable = calculateFinancialStatement(base({
      direction: "payable",
      registeredTotal: "150.50",
      registeredPaid: "20.25",
      currentBalance: "130.25",
      movements: [
        { id: "p", date: "2026-10-01", description: "زيادة", amount: "150.50", kind: "totalChange" },
        { id: "r", date: "2026-10-02", description: "سداد", amount: "-20.25", kind: "payment" },
      ],
      reconcileRegisteredTotalWithTotalChanges: true,
      reconcileRegisteredPaidWithPayments: true,
    }));
    expect(receivable.closingBalance).toBe(130.25);
    expect(payable.closingBalance).toBe(130.25);
    expect(payable.direction).toBe("payable");
    expect(payable.warnings).toEqual([]);
  });

  it("keeps a balance before the selected period and includes the ending business day", () => {
    const statement = calculateFinancialStatement(base({
      currency: "IQD",
      registeredTotal: "150000",
      registeredPaid: "70000",
      currentBalance: "80000",
      period: { dateFrom: "2026-10-02", dateTo: "2026-10-02" },
      movements: [
        { id: "first", date: "2026-10-01", description: "أصل", amount: "100000", kind: "totalChange" },
        { id: "paid", date: "2026-10-02", description: "دفعة", amount: "-20000", kind: "payment" },
        { id: "added", date: "2026-10-03", description: "زيادة", amount: "50000", kind: "totalChange" },
        { id: "later", date: "2026-10-04", description: "دفعة", amount: "-50000", kind: "payment" },
      ],
    }));
    expect(statement.openingBalance).toBe(100000);
    expect(statement.periodDecreases).toBe(20000);
    expect(statement.closingBalance).toBe(80000);
    expect(statement.rows.map(row => row.id)).toEqual(["paid"]);
    expect(statement.currentBalance).toBe(80000);
  });

  it("does not add a second down payment when persisted month zero already exists", () => {
    const statement = calculateFinancialStatement(base({
      kind: "installment",
      currency: "IQD",
      registeredTotal: "600000",
      registeredPaid: "200000",
      currentBalance: "400000",
      movements: [
        { id: "month-zero", date: "2026-10-01", description: "دفعة أولى", amount: "-100000", kind: "payment" },
        { id: "month-one", date: "2026-10-02", description: "قسط", amount: "-100000", kind: "payment" },
      ],
      derivedInitialRegistration: { id: "contract", date: "2026-10-01", description: "تسجيل عقد" },
      reconcileRegisteredTotalWithTotalChanges: true,
      reconcileRegisteredPaidWithPayments: true,
      schedule: { startDate: "2026-10-01", numberOfMonths: 5, monthlyPayment: "100000", downPayment: "100000", nextPaymentDate: "2026-11-01" },
    }));
    expect(statement.rows.filter(row => row.decrease === 100000)).toHaveLength(2);
    expect(statement.periodDecreases).toBe(200000);
    expect(statement.closingBalance).toBe(400000);
    expect(statement.schedule?.downPayment).toBe(100000);
  });

  it("retains signed return, exchange and void adjustments rather than hiding them", () => {
    const statement = calculateFinancialStatement(base({
      kind: "installment",
      currency: "IQD",
      registeredTotal: "75000",
      registeredPaid: "10000",
      currentBalance: "65000",
      movements: [
        { id: "return", date: "2026-10-02", description: "مرتجع", amount: "-30000", kind: "adjustment" },
        { id: "exchange", date: "2026-10-03", description: "استبدال", amount: "10000", kind: "adjustment" },
        { id: "void", date: "2026-10-04", description: "إلغاء", amount: "-5000", kind: "adjustment" },
        { id: "payment", date: "2026-10-05", description: "دفعة", amount: "-10000", kind: "payment" },
      ],
      derivedInitialRegistration: { id: "contract", date: "2026-10-01", description: "تسجيل" },
      reconcileRegisteredTotalWithTotalChanges: true,
      reconcileRegisteredPaidWithPayments: true,
    }));
    expect(statement.periodIncreases).toBe(110000);
    expect(statement.periodDecreases).toBe(45000);
    expect(statement.closingBalance).toBe(65000);
    expect(statement.rows.map(row => row.description)).toEqual(["تسجيل", "مرتجع", "استبدال", "إلغاء", "دفعة"]);
  });

  it("uses an explained previous balance for a legacy debt and reports mismatches without a fake row", () => {
    const statement = calculateFinancialStatement(base({
      registeredTotal: "100",
      registeredPaid: "50",
      currentBalance: "40",
      openingBalance: "100",
      openingWarning: "سجل قديم بلا حركات زيادة.",
      movements: [{ id: "legacy-payment", date: "2026-10-03", description: "دفعة", amount: "-50", kind: "payment" }],
      reconcileRegisteredPaidWithPayments: true,
    }));
    expect(statement.rows).toHaveLength(1);
    expect(statement.closingBalance).toBe(50);
    expect(statement.currentBalance).toBe(40);
    expect(statement.warnings).toEqual(expect.arrayContaining([
      "سجل قديم بلا حركات زيادة.",
      "رصيد سجل الحركات لا يطابق الرصيد الحالي المسجل؛ عُرض الفرق كما هو دون اختراع حركة مطابقة.",
    ]));
  });

  it("keeps a captured legacy opening after additions and payments without fabricating rows", () => {
    const input = base({
      registeredTotal: "150.50", registeredPaid: "20.25", currentBalance: "130.25",
      openingBalance: "100.50", openingWarning: "رصيد سابق غير مفصل، بلا تاريخ مخترع.",
      movements: [
        { id: "add", date: "2026-10-02", description: "إضافة جديدة", amount: "50", kind: "totalChange" },
        { id: "paid", date: "2026-10-03", description: "تسديد", amount: "-20.25", kind: "payment" },
      ],
      reconcileRegisteredTotalWithTotalChanges: true, reconcileRegisteredPaidWithPayments: true,
    });
    const all = calculateFinancialStatement(input);
    expect(all.openingBalance).toBe(100.5);
    expect(all.rows.map(row => row.balance)).toEqual([150.5, 130.25]);
    expect(all.warnings).toEqual(["رصيد سابق غير مفصل، بلا تاريخ مخترع."]);
    const period = calculateFinancialStatement({ ...input, period: { dateFrom: "2026-10-03", dateTo: "2026-10-03" } });
    expect(period.openingBalance).toBe(150.5);
    expect(period.rows).toHaveLength(1);
    expect(period.closingBalance).toBe(130.25);
    const broken = calculateFinancialStatement({ ...input, registeredTotal: "151.50" });
    expect(broken.warnings).toContain("إجمالي الحركات المسجل لا يطابق الإجمالي الحالي؛ لم تُضف حركة تسوية افتراضية.");
  });

  it("validates real canonical dates", () => {
    expect(isCanonicalFinancialDate("2026-02-28")).toBe(true);
    expect(isCanonicalFinancialDate("2026-02-30")).toBe(false);
    expect(isCanonicalFinancialDate("2026-2-03")).toBe(false);
  });
});
