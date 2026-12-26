import { TRPCError } from "@trpc/server";

const MAX_IQD = 2_147_483_647;

function storedCost(value: number | null | undefined): number {
  const amount = value ?? 0;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_IQD) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "كلفة الجهاز أو الصيانة غير صالحة؛ راجع المصدر قبل الإكمال" });
  }
  return amount;
}

function addCost(previous: number | null | undefined, current: number): number {
  const result = storedCost(previous) + storedCost(current);
  if (result > MAX_IQD) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "مجموع كلفة الجهاز يتجاوز الحد المسموح" });
  }
  return result;
}

/** Add this one cycle to saved valuations; never reprices past purchases/FX. */
export function internalMaintenanceCompletionCosts(
  inventory: { maintenanceCostDinar?: number | null; partsCost?: number | null; laborCost?: number | null; totalCostDinar?: number | null; purchasePriceDinar?: number | null },
  cycle: { laborCostDinar: number; partsCostDinar: number; totalMaintenanceCostDinar: number },
) {
  if (storedCost(cycle.laborCostDinar) + storedCost(cycle.partsCostDinar) !== storedCost(cycle.totalMaintenanceCostDinar)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "تفصيل كلفة دورة الصيانة غير متطابق" });
  }
  return {
    maintenanceCostDinar: addCost(inventory.maintenanceCostDinar, cycle.totalMaintenanceCostDinar),
    partsCost: addCost(inventory.partsCost, cycle.partsCostDinar),
    laborCost: addCost(inventory.laborCost, cycle.laborCostDinar),
    totalCostDinar: addCost(storedCost(inventory.totalCostDinar) || inventory.purchasePriceDinar, cycle.totalMaintenanceCostDinar),
  };
}

/** Current inventory is authoritative; a finished cycle has already been capitalized. */
export function internalMaintenanceDisplayCosts(
  inventory: { totalCostDinar?: number | null } | undefined,
  status: string,
  purchaseCostDinar: number,
  currentCycleCostDinar: number,
) {
  const base = storedCost(storedCost(inventory?.totalCostDinar) || purchaseCostDinar);
  const active = status === "pending" || status === "in_progress";
  const projectedTotalDeviceCostDinar = active ? addCost(base, currentCycleCostDinar) : base;
  return { accumulatedDeviceCostDinar: base, currentCycleCostDinar: storedCost(currentCycleCostDinar), projectedTotalDeviceCostDinar, totalDeviceCostDinar: projectedTotalDeviceCostDinar };
}
