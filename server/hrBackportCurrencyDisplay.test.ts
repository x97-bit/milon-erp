import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";
const text = readFileSync(new URL("../client/src/components/hr/HRPayroll.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("HRPayroll.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["payrollCurrencyAmount", "payrollCurrencyTotals", "formatPayrollMoney"]);
const helpers = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text)).map(node => node.getText(ast)).join("\n");
const compiled = ts.transpileModule(helpers, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const { payrollCurrencyAmount, payrollCurrencyTotals, formatPayrollMoney } = new Function(compiled + "\nreturn { payrollCurrencyAmount, payrollCurrencyTotals, formatPayrollMoney }; ")();
describe("HR-only backport display preserves currency and refuses false zeros", () => {
  it("keeps real zero and signed safe stored amounts without FX", () => {
    expect(formatPayrollMoney(0, "IQD")).toBe("0 د.ع");
    expect(formatPayrollMoney(125, "USD")).toBe("125 USD");
    expect(payrollCurrencyTotals([{currency:"IQD",amount:1000},{currency:"USD",amount:"12"},{currency:"IQD",amount:-5}])).toEqual({IQD:995,USD:12});
  });
  it("does not treat missing, boolean, invalid, fractional, or unsafe money as zero", () => {
    for (const value of [null,undefined,true,false,"", "bad",Infinity,NaN,0.5,Number.MAX_SAFE_INTEGER+1]) {
      expect(Number.isNaN(payrollCurrencyAmount(value))).toBe(true);
      expect(formatPayrollMoney(value,"IQD")).toBe("غير متاح");
    }
    expect(Number.isNaN(payrollCurrencyTotals([{currency:"IQD",amount:null},{currency:"IQD",amount:10}]).IQD)).toBe(true);
  });
  it("does not invent an absent currency or hide an overflowing total", () => {
    expect(formatPayrollMoney(100,"EUR")).toBe("غير متاح");
    expect(formatPayrollMoney(100,undefined)).toBe("غير متاح");
    expect(payrollCurrencyTotals([{currency:null,amount:5}])).not.toHaveProperty("IQD");
    expect(Number.isNaN(payrollCurrencyTotals([{currency:"IQD",amount:Number.MAX_SAFE_INTEGER},{currency:"IQD",amount:1}]).IQD)).toBe(true);
    expect(text).not.toContain('currency: entry.currency ||');
  });
});
