import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import {
  parseStoreAttendancePayrollPolicy,
  STORE_ATTENDANCE_PAYROLL_POLICY_KEY,
  StoreAttendancePayrollPolicyError,
  type StoreAttendancePayrollPolicy,
} from "../../shared/attendance/storePayrollPolicy";
import { db, schema } from "../db";

function precondition(): never {
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "تعذر التحقق من سياسة الحضور والرواتب الخاصة بالمتجر",
  });
}

/**
 * Private read-only loader. Missing is the sole null case; failed reads,
 * duplicate rows, malformed values, and foreign store/key results fail closed.
 * No writes, DDL, caching, or general-settings API access are introduced here.
 */
export async function getStoreAttendancePayrollPolicy(
  storeId: string,
  queryDb: Pick<typeof db, "select"> = db,
): Promise<StoreAttendancePayrollPolicy | null> {
  if (typeof storeId !== "string" || storeId.length < 1 || storeId.length > 64 || storeId.trim() !== storeId) precondition();
  const rows = await queryDb.select({
    storeId: schema.settings.storeId,
    key: schema.settings.key,
    value: schema.settings.value,
  }).from(schema.settings).where(and(
    eq(schema.settings.storeId, storeId),
    eq(schema.settings.key, STORE_ATTENDANCE_PAYROLL_POLICY_KEY),
  )).limit(2);

  if (rows.length === 0) return null;
  if (rows.length !== 1) precondition();
  const row = rows[0];
  if (!row || row.storeId !== storeId || row.key !== STORE_ATTENDANCE_PAYROLL_POLICY_KEY) precondition();
  try {
    return parseStoreAttendancePayrollPolicy(row.value, storeId);
  } catch (error) {
    if (error instanceof StoreAttendancePayrollPolicyError) precondition();
    throw error;
  }
}
