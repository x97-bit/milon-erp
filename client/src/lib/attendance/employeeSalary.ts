// hr_employees.base_salary is a signed MySQL INT; amounts use the existing whole-unit contract.
export const MAX_BASE_SALARY = 2_147_483_647;

export function parseEmployeeSalary(value: string): number | null {
  const normalised = value
    .trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - "٠".charCodeAt(0)))
    .replace(/[۰-۹]/g, digit =>
      String(digit.charCodeAt(0) - "۰".charCodeAt(0))
    );
  // Do not silently round cents, accept exponents, or interpret an empty input as zero.
  if (!/^\d+$/.test(normalised)) return null;
  const amount = Number(normalised);
  return Number.isSafeInteger(amount) &&
    amount >= 0 &&
    amount <= MAX_BASE_SALARY
    ? amount
    : null;
}
