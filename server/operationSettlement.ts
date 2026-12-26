import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { cashRegisterSessions } from "../drizzle/schema";
import { isCanonicalBusinessDate } from "../shared/businessDate";

/** A document date is not the date physical cash reached the drawer. Keep both.
 * Read the already locked session, never infer the settlement day from the clock
 * after another awaited write (which may have crossed Baghdad midnight).
 * Non-cash commands have no till settlement, even when dated historically.
 */
export async function operationSettlementDates(
  tx: any,
  storeId: string,
  effectiveDate: string,
  movement: { sessionId: string } | null,
): Promise<{ effectiveDate: string; settlementDate: string | null; sessionId: string | null }> {
  if (!isCanonicalBusinessDate(effectiveDate)) throw new TRPCError({ code: "BAD_REQUEST", message: "تاريخ المستند غير صالح" });
  if (!movement) return { effectiveDate, settlementDate: null, sessionId: null };
  const [session] = await tx.select({ id: cashRegisterSessions.id, storeId: cashRegisterSessions.storeId, sessionDate: cashRegisterSessions.sessionDate })
    .from(cashRegisterSessions).where(and(eq(cashRegisterSessions.id, movement.sessionId), eq(cashRegisterSessions.storeId, storeId)))
    .limit(1).for("update");
  if (!session || session.id !== movement.sessionId || session.storeId !== storeId || !isCanonicalBusinessDate(session.sessionDate)) {
    throw new TRPCError({ code: "CONFLICT", message: "تعذر إثبات تاريخ التسوية في قاصة المتجر" });
  }
  return { effectiveDate, settlementDate: session.sessionDate, sessionId: session.id };
}
