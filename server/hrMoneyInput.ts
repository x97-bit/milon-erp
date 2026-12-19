import { z } from "zod";

/** HR money columns (advances, payroll components, rewards) are signed MySQL INT, in whole units of the row currency. */
export const HR_MONEY_INT_MAX = 2_147_483_647;

export const HR_WHOLE_AMOUNT_MESSAGE = "المبلغ يجب أن يكون عدداً صحيحاً ضمن النطاق المسموح";

/** Finite whole amount within the signed INT range. Fractions and overflow are rejected instead of being coerced by the database. */
export function hrWholeAmount(min = 0) {
  return z.number({ message: HR_WHOLE_AMOUNT_MESSAGE })
    .finite({ message: HR_WHOLE_AMOUNT_MESSAGE })
    .int({ message: HR_WHOLE_AMOUNT_MESSAGE })
    .min(min, { message: HR_WHOLE_AMOUNT_MESSAGE })
    .max(HR_MONEY_INT_MAX, { message: HR_WHOLE_AMOUNT_MESSAGE });
}
