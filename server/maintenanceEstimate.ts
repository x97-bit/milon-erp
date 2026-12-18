import { TRPCError } from "@trpc/server";
import { businessDate } from "../shared/businessDate";

export const MAINTENANCE_ESTIMATE_ITEM_TYPES = ["part", "labor", "other"] as const;
export const MAX_MAINTENANCE_ESTIMATE_AMOUNT_IQD = 2_000_000_000;
export type MaintenanceEstimateItemType = (typeof MAINTENANCE_ESTIMATE_ITEM_TYPES)[number];

export type EstimateLineInput = {
  itemType: MaintenanceEstimateItemType;
  inventoryId?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
};

export function calculateMaintenanceEstimateTotals(items: EstimateLineInput[], discountAmount: number) {
  const normalized = items.map((item) => ({
    ...item,
    quantity: Math.trunc(item.quantity),
    unitPrice: Math.trunc(item.unitPrice),
    lineTotal: Math.trunc(item.quantity) * Math.trunc(item.unitPrice),
  }));
  if (normalized.some((item) => !Number.isSafeInteger(item.lineTotal) || item.lineTotal < 0 || item.lineTotal > MAX_MAINTENANCE_ESTIMATE_AMOUNT_IQD)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "قيمة أحد بنود عرض السعر خارج الحد المسموح" });
  }
  const subtotalByType = (type: MaintenanceEstimateItemType) => normalized
    .filter((item) => item.itemType === type)
    .reduce((sum, item) => sum + item.lineTotal, 0);
  const partsTotal = subtotalByType("part");
  const laborTotal = subtotalByType("labor");
  const otherTotal = subtotalByType("other");
  const subtotal = partsTotal + laborTotal + otherTotal;
  if (!Number.isSafeInteger(subtotal) || subtotal > MAX_MAINTENANCE_ESTIMATE_AMOUNT_IQD) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "إجمالي عرض السعر خارج الحد المسموح" });
  }
  if (!Number.isSafeInteger(discountAmount) || discountAmount < 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "قيمة الخصم غير صالحة" });
  }
  if (discountAmount > subtotal) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الخصم لا يمكن أن يتجاوز إجمالي عرض السعر" });
  }
  return {
    items: normalized,
    partsTotal,
    laborTotal,
    otherTotal,
    discountAmount,
    totalAmount: subtotal - discountAmount,
  };
}

export function assertEstimateValidityDate(validUntil: string, today = new Date()) {
  const normalizedToday = businessDate(today);
  if (validUntil < normalizedToday) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "صلاحية عرض السعر يجب أن تكون اليوم أو تاريخاً لاحقاً" });
  }
}

type ApprovedEstimate = { id: string; totalAmount: number; status: string; validUntil: string };
type ApprovedEstimateItem = { itemType: string; inventoryId?: string | null; quantity: number };

function normalizedPartScope(items: Array<{ inventoryId: string; quantity: number }>) {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(item.inventoryId, (totals.get(item.inventoryId) || 0) + item.quantity);
  return Array.from(totals.entries()).sort(([a], [b]) => a.localeCompare(b));
}

export function assertApprovedEstimateMatchesCompletion(input: {
  estimate: ApprovedEstimate | null | undefined;
  estimateItems: ApprovedEstimateItem[];
  completionParts: Array<{ inventoryId: string; quantity: number }>;
  chargeAmount: number;
  completedDate: string;
  today?: Date;
}) {
  const { estimate } = input;
  if (!estimate || estimate.status !== "approved") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "يجب اعتماد عرض سعر صالح قبل إكمال الصيانة" });
  }
  const operationDate = (input.today ? businessDate(input.today) : businessDate());
  if (estimate.validUntil < input.completedDate || estimate.validUntil < operationDate) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "انتهت صلاحية عرض السعر؛ أنشئ إصداراً جديداً وخذ موافقة الزبون" });
  }
  if (estimate.totalAmount !== input.chargeAmount) {
    throw new TRPCError({ code: "CONFLICT", message: "تغير مبلغ الصيانة عن العرض المعتمد؛ أنشئ إصداراً جديداً وخذ موافقة الزبون" });
  }

  const expected = normalizedPartScope(input.estimateItems
    .filter((item): item is ApprovedEstimateItem & { inventoryId: string } => item.itemType === "part" && Boolean(item.inventoryId))
    .map((item) => ({ inventoryId: item.inventoryId, quantity: item.quantity })));
  const actual = normalizedPartScope(input.completionParts);
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    throw new TRPCError({ code: "CONFLICT", message: "تغير نطاق قطع الصيانة عن العرض المعتمد؛ أنشئ إصداراً جديداً وخذ موافقة الزبون" });
  }
}
