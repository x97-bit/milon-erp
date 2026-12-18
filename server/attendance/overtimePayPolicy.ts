import { overtimePayEnabledForDate, type StoreAttendancePayrollPolicy } from "../../shared/attendance/storePayrollPolicy";
import { businessDate } from "../../shared/businessDate";

/** The zero-pay boundary follows a known checkout, not only yesterday's work date. */
export function payrollOvertimePolicyDate(workDate: string, knownCheckoutAt: number | null): string {
  return knownCheckoutAt === null ? workDate : businessDate(knownCheckoutAt);
}

/** Money only: this never modifies attendance minutes, timestamps, or shift hours. */
export function payrollOvertimePay(input: {
  date: string;
  overtimeHours: number;
  baseSalary: number;
  pricePerHour: number;
  officialHours: number;
  policy: StoreAttendancePayrollPolicy | null;
}): number {
  if (!overtimePayEnabledForDate(input.policy, input.date)) return 0;
  // Preserve the established rate=0 automatic calculation for every unconfigured store.
  return input.pricePerHour > 0
    ? input.overtimeHours * input.pricePerHour
    : input.overtimeHours * input.baseSalary / (30 * input.officialHours) * 1.5;
}
