import { TRPCError } from "@trpc/server";
import { createHmac, randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { debts } from "../drizzle/schema";

const localKey = randomBytes(32);
export type BalanceSnapshot = Pick<
  typeof debts.$inferSelect,
  "id" | "totalAmount" | "paidAmount" | "remainingAmount" | "status"
>;

export function checkoutBalance(
  rows: BalanceSnapshot[],
  storeId: string,
  id: string,
  canRead: boolean,
) {
  if (!storeId || !id || rows.length > 1)
    throw new TRPCError({
      code: "CONFLICT",
      message: "تعذّر تحديد حساب واحد لهذا الزبون. راجع الديون.",
    });
  const record = rows[0];
  const amount = record ? Number(record.remainingAmount) : 0;
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new TRPCError({
      code: "CONFLICT",
      message: "تعذّر التحقق من الرصيد",
    });
  // Domain-separated MAC, not a guessable hash of an undisclosed balance. No stored snapshot on the client.
  const secret =
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV === "production" ? null : localKey);
  if (!secret)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "تعذّر التحقق من الرصيد",
    });
  const version = createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "xm:checkout-receivable:v1",
        storeId,
        id,
        "IQD",
        record?.id,
        record?.status,
        record?.totalAmount,
        record?.paidAmount,
        record?.remainingAmount,
      ]),
    )
    .digest("hex");
  return { remaining: canRead ? amount : null, version };
}

// The caller validates the profile in the authenticated store; the posting path must hold its row lock first.
export async function readCustomerBalance(
  executor: Pick<typeof import("./db").db, "select">,
  storeId: string,
  id: string,
  canRead: boolean,
  lock = false,
) {
  const query = executor
    .select({
      id: debts.id,
      totalAmount: debts.totalAmount,
      paidAmount: debts.paidAmount,
      remainingAmount: debts.remainingAmount,
      status: debts.status,
    })
    .from(debts)
    .where(
      and(
        eq(debts.storeId, storeId),
        eq(debts.customerProfileId, id),
        eq(debts.direction, "receivable"),
        eq(debts.currency, "IQD"),
        inArray(debts.status, ["active", "paid", "overdue"]),
      ),
    )
    .limit(2);
  return checkoutBalance(
    await (lock ? query.for("update") : query),
    storeId,
    id,
    canRead,
  );
}
