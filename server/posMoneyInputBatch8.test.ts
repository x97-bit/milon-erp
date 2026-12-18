// UIX-04 (Batch 8): monetary text must never be silently rewritten into a different amount.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { digitsOnly, parseMoneyDigits } from "@/components/sales/pos/posLogic";

describe("UIX-04 monetary text parser", () => {
  it("a decimal fraction is rejected, not magnified (100.50 must never become 10050)", () => {
    expect(digitsOnly("100.50", 10, "100")).toBe("100");
    expect(digitsOnly("١٠٠٫٥٠", 10, "100")).toBe("100");
    expect(parseMoneyDigits("100.50")).toEqual({ rejected: "fraction" });
    expect(parseMoneyDigits("1.2.3")).toEqual({ rejected: "fraction" });
  });

  it("a negative amount is rejected, not turned positive (-500 must never become 500)", () => {
    for (const text of ["-500", "−500", "–500", "‏-٥٠٠", "(-500)"]) {
      expect(parseMoneyDigits(text), text).toEqual({ rejected: "negative" });
      expect(digitsOnly(text, 10, "7"), text).toBe("7");
    }
  });

  it("a whole amount written with zero decimals is accepted", () => {
    expect(digitsOnly("100.00")).toBe("100");
    expect(digitsOnly("١٠٠٫٠٠")).toBe("100");
    expect(digitsOnly("100.")).toBe("100");
  });

  it("recognised thousands grouping is accepted in Latin, Arabic-Indic and Persian digits", () => {
    expect(digitsOnly("25,000")).toBe("25000");
    expect(digitsOnly("٢٥٬٠٠٠")).toBe("25000");
    expect(digitsOnly("۱۲،۵۰۰")).toBe("12500");
    expect(digitsOnly("1,250,000")).toBe("1250000");
  });

  it("malformed grouping is rejected instead of being glued together", () => {
    for (const text of ["12,50", "1,2345", ",500", "1,,500", "12,5000"]) {
      expect(parseMoneyDigits(text), text).toEqual({ rejected: "grouping" });
    }
  });

  it("keeps the old safe behaviour for plain digits, leading zeros, letters and the length cap", () => {
    expect(digitsOnly("007")).toBe("7");
    expect(digitsOnly("0")).toBe("0");
    expect(digitsOnly("12a34", 3)).toBe("123");
    expect(digitsOnly("۱۲۳")).toBe("123");
    expect(digitsOnly("")).toBe("");
    expect(digitsOnly("1 000")).toBe("1000");
    expect(digitsOnly("12345678901234", 10)).toBe("1234567890");
  });

  it("typing flow: a rejected character leaves the field exactly as it was", () => {
    let field = "";
    const type = (char: string) => { field = digitsOnly(field + char, 10, field); };
    for (const ch of "1250") type(ch);
    expect(field).toBe("1250");
    type("-");
    expect(field).toBe("1250");
    type(".");
    expect(field).toBe("1250");
    type("5");
    expect(field).toBe("12505");
  });
});

describe("UIX-04 call sites pass the previous value", () => {
  it("every digitsOnly field handler keeps the previous text when the input is rejected", () => {
    for (const file of ["client/src/components/SalesForm.tsx", "client/src/components/sales/pos/PosLineEditor.tsx"]) {
      const src = readFileSync(file, "utf8");
      const calls = src.match(/digitsOnly\(event\.target\.value[^\n]*?\)\)/g) || [];
      expect(calls.length, file).toBeGreaterThan(0);
      for (const call of calls) expect(call, call).toMatch(/, [A-Za-z]+\)\)$/);
    }
  });
});
