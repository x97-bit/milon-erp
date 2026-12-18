import { describe, expect, it } from "vitest";
import { parseDebtAccountAmount } from "../client/src/lib/debtAccountForm";
import {
  debtAccountMatchesIdentity,
  normalizeDebtCustomerPhone,
} from "../shared/debtAccountIdentity";

describe("debt account form amounts", () => {
  it("accepts exact USD cents and Arabic/Persian digits", () => {
    expect(parseDebtAccountAmount(" ٣٫٢٥ ")).toBe(3.25);
    expect(parseDebtAccountAmount("۱۵۰.۵۰")).toBe(150.5);
    expect(parseDebtAccountAmount("450000")).toBe(450000);
    expect(parseDebtAccountAmount("0.01")).toBe(0.01);
  });
  it("rejects partial numbers, precision loss, signs and zero", () => {
    for (const value of [
      "",
      "  ",
      "0",
      "0.00",
      "-20",
      "+20",
      "1e3",
      "25xx",
      "1,000",
      "1.005",
      ".50",
      "Infinity",
      "1.",
    ])
      expect(parseDebtAccountAmount(value)).toBeNull();
  });
  it("matches decimal(14,2) without overflowing into another digit", () => {
    expect(parseDebtAccountAmount("999999999999.99")).toBe(999999999999.99);
    expect(parseDebtAccountAmount("1000000000000")).toBeNull();
  });
});

describe("same customer identity on server and client", () => {
  it("normalizes Arabic/Persian digits and punctuation but never fuzzy-matches countries", () => {
    expect(normalizeDebtCustomerPhone("٠٧٧٠ ١٢٣-٤٥٦٧")).toBe("07701234567");
    expect(
      debtAccountMatchesIdentity(
        { customerName: "أي اسم", customerPhone: "۰۷۷۰۱۲۳۴۵۶۷" },
        { customerName: "اسم محدث", customerPhone: "07701234567" }
      )
    ).toBe(true);
  });
  it("uses names only for an explicit phone-less match, not a missing source phone", () => {
    expect(
      debtAccountMatchesIdentity(
        { customerName: "أحمد  علي", customerPhone: null },
        { customerName: " أحمد علي ", customerPhone: "" }
      )
    ).toBe(true);
    expect(
      debtAccountMatchesIdentity(
        { customerName: "أحمد علي", customerPhone: "07701234567" },
        { customerName: "أحمد علي", customerPhone: "" }
      )
    ).toBe(false);
    expect(
      debtAccountMatchesIdentity(
        { customerName: "أحمد علي", customerPhone: "07701234567" },
        { customerName: "أحمد علي", customerPhone: "07709999999" }
      )
    ).toBe(false);
  });
});
