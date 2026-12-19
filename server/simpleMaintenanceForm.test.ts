import { describe, expect, it } from "vitest";
import {
  buildSimpleRepairPricing,
  emptySimpleRepairForm,
  parseRepairAmount,
  previewRepairTotal,
  simpleRepairFormFromRecord,
  MAX_REPAIR_AMOUNT,
  repairStockSelectionError,
} from "../client/src/lib/simpleMaintenanceForm";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

describe("simple repair form amounts", () => {
  it("parses Arabic and Persian integers without silently rounding cents", () => {
    expect(parseRepairAmount("٣٠٠٠٠")).toBe(30000);
    expect(parseRepairAmount("۲۰۰۰۰")).toBe(20000);
    expect(parseRepairAmount("0")).toBe(0);
    for (const value of [
      "",
      "-1",
      "1.5",
      "1e3",
      "30,000",
      "Infinity",
      String(MAX_REPAIR_AMOUNT + 1),
    ])
      expect(parseRepairAmount(value)).toBeNull();
  });
  it("customer part charge plus labor charge does not become technician expense", () => {
    const form = {
      ...emptySimpleRepairForm(),
      partDescription: "شاشة",
      partCharge: "٣٠٠٠٠",
      laborCharge: "٢٠٠٠٠",
    };
    expect(previewRepairTotal(form)).toBe(50000);
    expect(buildSimpleRepairPricing(form)).toMatchObject({
      partSource: "manual",
      partCharge: 30000,
      laborCharge: 20000,
      actualPartCost: null,
      actualLaborCost: 0,
    });
    expect(buildSimpleRepairPricing(form)).not.toHaveProperty("chargeAmount");
    expect(buildSimpleRepairPricing(form)).not.toHaveProperty("laborCost");
  });
  it("allows labor only and explicit zero actual cost", () => {
    expect(
      buildSimpleRepairPricing({
        ...emptySimpleRepairForm(),
        laborCharge: "20000",
      })
    ).toMatchObject({ partSource: "none", partCharge: 0, laborCharge: 20000 });
    expect(
      buildSimpleRepairPricing({
        ...emptySimpleRepairForm(),
        partDescription: "قطعة",
        partCharge: "30000",
        actualPartCost: "0",
      })
    ).toMatchObject({ actualPartCost: 0 });
  });
  it("rejects missing part, unselected inventory, invalid quantity and total overflow", () => {
    expect(() =>
      buildSimpleRepairPricing({ ...emptySimpleRepairForm(), partCharge: "5" })
    ).toThrow("اسم قطعة");
    expect(() =>
      buildSimpleRepairPricing({
        ...emptySimpleRepairForm(),
        partSource: "inventory",
      })
    ).toThrow("اختر قطعة");
    expect(() =>
      buildSimpleRepairPricing({
        ...emptySimpleRepairForm(),
        partSource: "inventory",
        inventoryId: "part",
        quantity: "0",
      })
    ).toThrow("كمية");
    expect(
      previewRepairTotal({
        partCharge: String(MAX_REPAIR_AMOUNT),
        laborCharge: "1",
      })
    ).toBeNull();
  });
  it("restores persisted prices and unknown costs instead of guessing from aggregate costs", () => {
    const pricing = {
      partSource: "manual" as const,
      partDescription: "شاشة",
      quantity: 1,
      partCharge: 30000,
      laborCharge: 20000,
      actualPartCost: null,
      actualLaborCost: 0,
      chargeAmount: 50000,
    };
    const restored = simpleRepairFormFromRecord({
      customerName: "زبون اختبار",
      deviceModel: "جهاز اختبار",
      workflowTemplateSnapshot: JSON.stringify(
        createSimpleMaintenanceSnapshot(pricing)
      ),
    });
    expect(restored.partCharge).toBe("30000");
    expect(restored.laborCharge).toBe("20000");
    expect(restored.actualPartCost).toBe("");
  });
  it("checks stock permission, freshness, availability and Arabic quantities without changing customer prices", () => {
    const form = {
      ...emptySimpleRepairForm(),
      partSource: "inventory" as const,
      inventoryId: "part",
      quantity: "٢",
    };
    const state = {
      canParts: true,
      busy: false,
      error: false,
      options: [{ id: "part", name: "شاشة", availableQuantity: 2 }],
    };
    expect(repairStockSelectionError(form, state)).toBeNull();
    expect(
      repairStockSelectionError(form, { ...state, canParts: false })
    ).toContain("صلاحية");
    expect(repairStockSelectionError(form, { ...state, busy: true })).toContain(
      "انتظر"
    );
    expect(
      repairStockSelectionError(form, { ...state, error: true })
    ).toContain("أعد تحميلها");
    expect(
      repairStockSelectionError(form, { ...state, options: [] })
    ).toContain("اختر");
    expect(
      repairStockSelectionError({ ...form, quantity: "3" }, state)
    ).toContain("أكبر من المتاح");
    for (const quantity of ["0", "-1", "1.5", "1001", ""])
      expect(repairStockSelectionError({ ...form, quantity }, state)).toContain(
        "كمية"
      );
    expect(
      repairStockSelectionError(
        { ...form, partSource: "manual" },
        { ...state, canParts: false }
      )
    ).toBeNull();
  });
  it("does not parse or trust a hidden manual cost when the stock source is authoritative", () => {
    const result = buildSimpleRepairPricing({
      ...emptySimpleRepairForm(),
      partSource: "inventory",
      inventoryId: "stock",
      actualPartCost: "bad",
      quantity: "2",
      partCharge: "30000",
      laborCharge: "20000",
    });
    expect(result).toMatchObject({
      inventoryId: "stock",
      quantity: 2,
      actualPartCost: null,
      partCharge: 30000,
      laborCharge: 20000,
    });
  });
});
