export type LinkedMaintenanceCost = { partsCost: number; laborCost: number; status?: string };

export function calculateWarrantyClaimCost(input: {
  directCostDinar?: number | null;
  refundAmount?: number | null;
  resolution?: string | null;
  linkedMaintenanceCost?: LinkedMaintenanceCost;
}) {
  // A retained repair link is history, not proof that a refund/replacement is
  // mirrored repair cost. Prior sunk repair costs are exposed separately by the
  // report; they must neither hide nor inflate the documented final remedy.
  if (input.resolution === "refunded" || input.resolution === "replaced") {
    const source = input.resolution === "refunded" ? input.refundAmount ?? input.directCostDinar : input.directCostDinar;
    const directCost = Math.max(0, Number(source) || 0);
    return { partsCost: 0, laborCost: 0, directCost, totalCost: directCost };
  }
  if (input.linkedMaintenanceCost) {
    const partsCost = Math.max(0, Number(input.linkedMaintenanceCost.partsCost) || 0);
    const laborCost = Math.max(0, Number(input.linkedMaintenanceCost.laborCost) || 0);
    return { partsCost, laborCost, directCost: 0, totalCost: partsCost + laborCost };
  }
  const directCost = Math.max(0, Number(input.directCostDinar) || 0);
  return { partsCost: 0, laborCost: 0, directCost, totalCost: directCost };
}
