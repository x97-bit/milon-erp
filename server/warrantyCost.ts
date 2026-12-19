export type LinkedMaintenanceCost = { partsCost: number; laborCost: number };

export function calculateWarrantyClaimCost(input: {
  directCostDinar?: number | null;
  linkedMaintenanceCost?: LinkedMaintenanceCost;
}) {
  if (input.linkedMaintenanceCost) {
    const partsCost = Math.max(0, Number(input.linkedMaintenanceCost.partsCost) || 0);
    const laborCost = Math.max(0, Number(input.linkedMaintenanceCost.laborCost) || 0);
    return { partsCost, laborCost, directCost: 0, totalCost: partsCost + laborCost };
  }
  const directCost = Math.max(0, Number(input.directCostDinar) || 0);
  return { partsCost: 0, laborCost: 0, directCost, totalCost: directCost };
}
