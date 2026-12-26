import { TRPCError } from "@trpc/server";

export type MaintenancePartRequestStatus = "requested" | "reserved" | "ordered" | "received" | "issued" | "cancelled" | "returned";

const ALLOWED_PART_REQUEST_TRANSITIONS: Record<MaintenancePartRequestStatus, readonly MaintenancePartRequestStatus[]> = {
  requested: ["ordered", "cancelled"],
  reserved: ["issued", "cancelled"],
  ordered: ["received", "cancelled"],
  received: ["issued", "cancelled"],
  issued: ["returned"],
  cancelled: [],
  returned: [],
};

export function assertPartRequestTransition(from: string, to: MaintenancePartRequestStatus) {
  const allowed = ALLOWED_PART_REQUEST_TRANSITIONS[from as MaintenancePartRequestStatus];
  if (!allowed?.includes(to)) {
    throw new TRPCError({ code: "CONFLICT", message: `انتقال طلب القطعة غير مسموح: ${from} ← ${to}` });
  }
}

export function assertInventoryReservationAvailable(input: { quantity: number; reservedQuantity: number; requestedQuantity: number }) {
  if (!Number.isSafeInteger(input.quantity) || !Number.isSafeInteger(input.reservedQuantity) ||
      input.quantity < 0 || input.reservedQuantity < 0 || input.reservedQuantity > input.quantity) {
    throw new TRPCError({ code: "CONFLICT", message: "رصيد المخزون أو الحجز غير متسق؛ راجع السجل قبل حجز القطعة" });
  }
  const available = input.quantity - input.reservedQuantity;
  if (!Number.isSafeInteger(input.requestedQuantity) || input.requestedQuantity < 1 || input.requestedQuantity > available) {
    throw new TRPCError({ code: "CONFLICT", message: "الكمية المتاحة للحجز لا تكفي طلب الصيانة" });
  }
  return available;
}

export function assertMaintenanceDeposit(input: { currentRequestDeposit: number; repairDeposits: number; newDeposit: number; approvedTotal: number }) {
  if (input.currentRequestDeposit > 0) {
    throw new TRPCError({ code: "CONFLICT", message: "تم تسجيل وديعة لهذا الطلب مسبقاً" });
  }
  if (!Number.isSafeInteger(input.newDeposit) || input.newDeposit <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "قيمة الوديعة غير صالحة" });
  }
  if (input.repairDeposits + input.newDeposit > input.approvedTotal) {
    throw new TRPCError({ code: "CONFLICT", message: "مجموع الودائع لا يمكن أن يتجاوز عرض السعر المعتمد" });
  }
}

export function calculateRemainingMaintenanceCollection(chargeAmount: number, deposits: number) {
  if (!Number.isSafeInteger(chargeAmount) || !Number.isSafeInteger(deposits) || chargeAmount < 0 || deposits < 0 || deposits > chargeAmount) {
    throw new TRPCError({ code: "CONFLICT", message: "رصيد وديعة الصيانة غير متسق مع مبلغ الطلب" });
  }
  return chargeAmount - deposits;
}

export function calculateNetMaintenanceDeposit(depositAmount: number, refundAmount: number) {
  if (!Number.isSafeInteger(depositAmount) || !Number.isSafeInteger(refundAmount) || depositAmount < 0 || refundAmount < 0 || refundAmount > depositAmount) {
    throw new TRPCError({ code: "CONFLICT", message: "استرداد وديعة الصيانة غير متسق مع التحصيل الأصلي" });
  }
  return depositAmount - refundAmount;
}
