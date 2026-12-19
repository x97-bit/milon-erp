import { TRPCError } from "@trpc/server";

/** Closing and reopening a finalized period is reserved for store ownership or system administration. */
export function assertAccountingPeriodOwner(role: string) {
  if (!(["store_admin", "admin", "root"] as const).includes(role as "store_admin" | "admin" | "root")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "إقفال أو إعادة فتح الفترة المحاسبية يتطلب اعتماد مالك المتجر أو الإدارة" });
  }
}
