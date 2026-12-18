import {
  readSimpleMaintenanceSnapshot,
  SIMPLE_MAINTENANCE_INT_MAX,
} from "@shared/simpleMaintenance";

export const MAX_REPAIR_AMOUNT = SIMPLE_MAINTENANCE_INT_MAX;
export type SimpleRepairForm = {
  customerName: string;
  customerPhone: string;
  deviceModel: string;
  deviceColor: string;
  deviceImei: string;
  issueDescription: string;
  partDescription: string;
  partCharge: string;
  laborCharge: string;
  partSource: "manual" | "inventory";
  inventoryId: string;
  quantity: string;
  actualPartCost: string;
  actualLaborCost: string;
  expectedCompletionDate: string;
  notes: string;
  privacyAcknowledged: boolean;
};
export type SimplePartOption = {
  id: string;
  name: string;
  model?: string | null;
  availableQuantity: number;
};

export function repairStockSelectionError(
  form: Pick<SimpleRepairForm, "partSource" | "inventoryId" | "quantity">,
  state: {
    canParts: boolean;
    busy: boolean;
    error: boolean;
    options: SimplePartOption[];
  }
): string | null {
  if (form.partSource !== "inventory") return null;
  if (!state.canParts)
    return "استخدام قطعة المخزون يحتاج صلاحية صرف واسترجاع قطع الصيانة.";
  if (state.busy)
    return "انتظر التحقق من قطع المخزون والكمية المتاحة قبل الحفظ.";
  if (state.error) return "تعذر التحقق من قطع المخزون؛ أعد تحميلها قبل الحفظ.";
  const part = state.options.find(option => option.id === form.inventoryId);
  if (!part) return "اختر قطعة غيار متاحة من مخزون المتجر.";
  const quantity = parseRepairAmount(form.quantity);
  if (quantity === null || quantity < 1 || quantity > 1000)
    return "كمية القطعة يجب أن تكون عدداً صحيحاً بين 1 و1000.";
  if (
    !Number.isSafeInteger(Number(part.availableQuantity)) ||
    Number(part.availableQuantity) < quantity
  )
    return "كمية قطعة الغيار المطلوبة أكبر من المتاح حالياً.";
  return null;
}

export function emptySimpleRepairForm(): SimpleRepairForm {
  return {
    customerName: "",
    customerPhone: "",
    deviceModel: "",
    deviceColor: "",
    deviceImei: "",
    issueDescription: "",
    partDescription: "",
    partCharge: "0",
    laborCharge: "0",
    partSource: "manual",
    inventoryId: "",
    quantity: "1",
    actualPartCost: "",
    actualLaborCost: "0",
    expectedCompletionDate: "",
    notes: "",
    privacyAcknowledged: false,
  };
}
export function parseRepairAmount(raw: string): number | null {
  const value = raw
    .trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0));
  if (!/^\d+$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount <= MAX_REPAIR_AMOUNT
    ? amount
    : null;
}
export function previewRepairTotal(
  form: Pick<SimpleRepairForm, "partCharge" | "laborCharge">
): number | null {
  const part = parseRepairAmount(form.partCharge),
    labor = parseRepairAmount(form.laborCharge);
  return part !== null && labor !== null && part + labor <= MAX_REPAIR_AMOUNT
    ? part + labor
    : null;
}
export function buildSimpleRepairPricing(form: SimpleRepairForm) {
  const partCharge = parseRepairAmount(form.partCharge),
    laborCharge = parseRepairAmount(form.laborCharge);
  const actualPartCost =
    form.partSource !== "inventory" && form.actualPartCost.trim()
      ? parseRepairAmount(form.actualPartCost)
      : null;
  const actualLaborCost = parseRepairAmount(form.actualLaborCost);
  if (
    partCharge === null ||
    laborCharge === null ||
    actualLaborCost === null ||
    (form.partSource !== "inventory" &&
      form.actualPartCost.trim() &&
      actualPartCost === null) ||
    previewRepairTotal(form) === null
  )
    throw new Error(
      "أدخل مبالغ صحيحة غير سالبة، دون كسور أو رموز؛ المبلغ يتجاوز الحد المسموح أو غير صالح."
    );
  const hasPart = Boolean(
    form.partDescription.trim() ||
    partCharge > 0 ||
    form.partSource === "inventory" ||
    actualPartCost !== null
  );
  if (
    hasPart &&
    !form.partDescription.trim() &&
    form.partSource !== "inventory"
  )
    throw new Error(
      "أدخل اسم قطعة الغيار المطلوبة، أو اترك سعرها صفراً عند عدم الحاجة لقطعة."
    );
  if (form.partSource === "inventory" && !form.inventoryId)
    throw new Error("اختر قطعة الغيار من مخزون المتجر.");
  const quantity =
    form.partSource === "inventory" ? parseRepairAmount(form.quantity) : 1;
  if (quantity === null || quantity < 1 || quantity > 1000)
    throw new Error("كمية القطعة يجب أن تكون عدداً صحيحاً بين 1 و1000.");
  return {
    partDescription: form.partDescription.trim() || undefined,
    partSource: hasPart ? form.partSource : ("none" as const),
    inventoryId: form.partSource === "inventory" ? form.inventoryId : undefined,
    quantity,
    partCharge,
    laborCharge,
    actualPartCost: form.partSource === "inventory" ? null : actualPartCost,
    actualLaborCost,
  };
}
export function simpleRepairFormFromRecord(record: {
  customerName: string;
  customerPhone?: string | null;
  deviceModel: string;
  deviceColor?: string | null;
  deviceImei?: string | null;
  issueDescription?: string | null;
  expectedCompletionDate?: string | null;
  notes?: string | null;
  privacyAcknowledged?: boolean;
  workflowTemplateSnapshot?: string | null;
}): SimpleRepairForm {
  const pricing = readSimpleMaintenanceSnapshot(
    record.workflowTemplateSnapshot
  )?.pricing;
  return {
    ...emptySimpleRepairForm(),
    customerName: record.customerName,
    customerPhone: record.customerPhone || "",
    deviceModel: record.deviceModel,
    deviceColor: record.deviceColor || "",
    deviceImei: record.deviceImei || "",
    issueDescription: record.issueDescription || "",
    expectedCompletionDate: record.expectedCompletionDate || "",
    notes: record.notes || "",
    privacyAcknowledged: record.privacyAcknowledged ?? false,
    ...(pricing
      ? {
          partDescription: pricing.partDescription || "",
          partCharge: String(pricing.partCharge),
          laborCharge: String(pricing.laborCharge),
          partSource:
            pricing.partSource === "inventory"
              ? ("inventory" as const)
              : ("manual" as const),
          inventoryId: pricing.inventoryId || "",
          quantity: String(pricing.quantity),
          actualPartCost:
            pricing.actualPartCost === null
              ? ""
              : String(pricing.actualPartCost),
          actualLaborCost: String(pricing.actualLaborCost),
        }
      : {}),
  };
}
