export const SIMPLE_MAINTENANCE_FLOW = "simple-v1" as const;
export const SIMPLE_MAINTENANCE_SERIES_ID = "system:simple-repair" as const;
export const SIMPLE_MAINTENANCE_VERSION = 1 as const;
export const SIMPLE_MAINTENANCE_INT_MAX = 2_000_000_000;

export type SimplePartSource = "none" | "manual" | "inventory";

export type SimpleMaintenancePricing = {
  partDescription?: string;
  partSource: SimplePartSource;
  inventoryId?: string;
  quantity: number;
  partCharge: number;
  laborCharge: number;
  /** Total actual parts cost for this repair; null only for an unknown manual cost. */
  actualPartCost: number | null;
  actualLaborCost: number;
  chargeAmount: number;
};

export type SimpleMaintenanceSnapshot = {
  flow: typeof SIMPLE_MAINTENANCE_FLOW;
  seriesId: typeof SIMPLE_MAINTENANCE_SERIES_ID;
  version: typeof SIMPLE_MAINTENANCE_VERSION;
  pricing: SimpleMaintenancePricing;
  /** False only when a manual part was quoted but its actual cost is unknown. */
  costRecorded: boolean;
};

export type SimpleMaintenanceRecordLike = {
  workflowTemplateSnapshot?: string | null;
};

function isBoundedInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= SIMPLE_MAINTENANCE_INT_MAX
  );
}

function cleanOptionalString(
  value: unknown,
  maximum: number
): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.trim();
  return cleaned && cleaned.length <= maximum ? cleaned : undefined;
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: readonly string[]
): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

/**
 * Strictly recognizes only this product-owned, frozen simple-workflow shape.
 * Any null, malformed, legacy, or enterprise snapshot intentionally resolves
 * to null so existing workflow records remain legacy records.
 */
export function readSimpleMaintenanceSnapshot(
  raw: string | null | undefined
): SimpleMaintenanceSnapshot | null {
  if (!raw || typeof raw !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const snapshot = value as Record<string, unknown>;
  if (
    !hasOnlyKeys(snapshot, [
      "flow",
      "seriesId",
      "version",
      "pricing",
      "costRecorded",
    ])
  )
    return null;
  if (
    snapshot.flow !== SIMPLE_MAINTENANCE_FLOW ||
    snapshot.seriesId !== SIMPLE_MAINTENANCE_SERIES_ID ||
    snapshot.version !== SIMPLE_MAINTENANCE_VERSION
  )
    return null;
  const pricing = snapshot.pricing;
  if (!pricing || typeof pricing !== "object" || Array.isArray(pricing))
    return null;
  const pricingRecord = pricing as Record<string, unknown>;
  if (
    !hasOnlyKeys(pricingRecord, [
      "partDescription",
      "partSource",
      "inventoryId",
      "quantity",
      "partCharge",
      "laborCharge",
      "actualPartCost",
      "actualLaborCost",
      "chargeAmount",
    ])
  )
    return null;
  const source = pricingRecord.partSource;
  const quantity = pricingRecord.quantity;
  const partCharge = pricingRecord.partCharge;
  const laborCharge = pricingRecord.laborCharge;
  const actualPartCost = pricingRecord.actualPartCost;
  const actualLaborCost = pricingRecord.actualLaborCost;
  const chargeAmount = pricingRecord.chargeAmount;
  const costRecorded = snapshot.costRecorded;
  if (source !== "none" && source !== "manual" && source !== "inventory")
    return null;
  if (
    !isBoundedInteger(quantity) ||
    quantity < 1 ||
    quantity > 1000 ||
    !isBoundedInteger(partCharge) ||
    !isBoundedInteger(laborCharge) ||
    !isBoundedInteger(actualLaborCost) ||
    !isBoundedInteger(chargeAmount) ||
    typeof costRecorded !== "boolean"
  )
    return null;
  if (actualPartCost !== null && !isBoundedInteger(actualPartCost)) return null;
  if (
    partCharge + laborCharge > SIMPLE_MAINTENANCE_INT_MAX ||
    chargeAmount !== partCharge + laborCharge
  )
    return null;
  const partDescription = cleanOptionalString(
    pricingRecord.partDescription,
    500
  );
  const inventoryId = cleanOptionalString(pricingRecord.inventoryId, 64);
  if (source === "inventory" && !inventoryId) return null;
  if (source !== "inventory" && inventoryId) return null;
  if (source !== "inventory" && quantity !== 1) return null;
  if (
    source === "none" &&
    (partDescription || actualPartCost !== null || partCharge !== 0)
  )
    return null;
  if (costRecorded !== (source !== "manual" || actualPartCost !== null))
    return null;
  return {
    flow: SIMPLE_MAINTENANCE_FLOW,
    seriesId: SIMPLE_MAINTENANCE_SERIES_ID,
    version: SIMPLE_MAINTENANCE_VERSION,
    pricing: {
      ...(partDescription ? { partDescription } : {}),
      partSource: source,
      ...(inventoryId ? { inventoryId } : {}),
      quantity,
      partCharge,
      laborCharge,
      actualPartCost,
      actualLaborCost,
      chargeAmount,
    },
    costRecorded,
  };
}

export function isSimpleMaintenanceRecord(
  record: SimpleMaintenanceRecordLike | null | undefined
): boolean {
  return Boolean(
    readSimpleMaintenanceSnapshot(record?.workflowTemplateSnapshot)
  );
}

export function readSimpleMaintenancePricing(
  raw: string | null | undefined
): SimpleMaintenancePricing | null {
  return readSimpleMaintenanceSnapshot(raw)?.pricing || null;
}

export function createSimpleMaintenanceSnapshot(
  pricing: SimpleMaintenancePricing
): SimpleMaintenanceSnapshot {
  return {
    flow: SIMPLE_MAINTENANCE_FLOW,
    seriesId: SIMPLE_MAINTENANCE_SERIES_ID,
    version: SIMPLE_MAINTENANCE_VERSION,
    pricing,
    costRecorded:
      pricing.partSource !== "manual" || pricing.actualPartCost !== null,
  };
}

/**
 * True only when a simple repair quoted a manual part whose real cost was never
 * recorded. Such a repair has an UNKNOWN cost, not a zero cost, so profit that
 * includes it cannot be computed.
 */
export function isMaintenanceCostUnrecorded(
  raw: string | null | undefined
): boolean {
  return readSimpleMaintenanceSnapshot(raw)?.costRecorded === false;
}
