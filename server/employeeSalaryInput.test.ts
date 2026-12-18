import { describe, expect, it } from "vitest";
import {
  MAX_BASE_SALARY,
  parseEmployeeSalary,
} from "../client/src/lib/attendance/employeeSalary";

describe("employee salary amount input", () => {
  it.each([
    ["300000", 300000],
    [" 500000 ", 500000],
    ["٠", 0],
    ["٣٠٠٠٠٠", 300000],
    ["۵۰۰۰۰۰", 500000],
    ["0", 0],
    [String(MAX_BASE_SALARY), MAX_BASE_SALARY],
  ])("accepts an explicit whole amount %s", (input, amount) => {
    expect(parseEmployeeSalary(String(input))).toBe(amount);
  });
  it.each([
    "",
    " ",
    "-1",
    "1.5",
    "١٫٥",
    "300,000",
    "300٬000",
    "1e6",
    "0x10",
    "NaN",
    "Infinity",
    "2147483648",
    "not a salary",
  ])("rejects invalid/unrepresentable amount %s", input => {
    expect(parseEmployeeSalary(input)).toBeNull();
  });
});
