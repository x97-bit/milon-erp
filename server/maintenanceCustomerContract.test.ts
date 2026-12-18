import { describe, expect, it } from "vitest";
import {
  maintenanceCustomerAccountAmountIqdSchema,
  maintenanceCustomerAccountDebtPaymentPreviewInputSchema,
  maintenanceCustomerAccountExecuteSettlementInputSchema,
  maintenanceCustomerAccountInvoiceInputSchema,
  maintenanceCustomerAccountSettlementPreviewInputSchema,
} from "../shared/maintenanceCustomerAccount";

const customerKey = { kind: "phone" as const, normalizedPhone: "07701234567" };
const requestId = "0f45e2c2-bd34-492d-bf10-4f7ecb8eec11";
const revision = "a".repeat(64);
const selected = {
  customerKey,
  selectionMode: "selected" as const,
  maintenanceIds: ["repair-a"],
  paymentMethod: "cash" as const,
};

describe("maintenance customer financial request contracts", () => {
  it("accepts a complete strict selected ready-cash preview, not a disjoint strict-object intersection", () => {
    const parsed =
      maintenanceCustomerAccountSettlementPreviewInputSchema.parse(selected);
    expect(parsed.maintenanceIds).toEqual(["repair-a"]);
    expect(parsed.customerKey).toEqual(customerKey);
    expect(parsed.confirmSelectedRepairWithoutPhone).toBe(false);
  });
  it("derives all remaining ready-device IDs on the server and defaults the input array to empty", () => {
    const parsed = maintenanceCustomerAccountSettlementPreviewInputSchema.parse(
      { customerKey, selectionMode: "all_remaining", paymentMethod: "card" }
    );
    expect(parsed.maintenanceIds).toEqual([]);
  });
  it("rejects client device IDs in an all-remaining ready preview", () => {
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        selectionMode: "all_remaining",
      }).success
    ).toBe(false);
  });
  it("rejects client store scope and unknown financial fields", () => {
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        storeId: "foreign-store",
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        totalIqd: 1,
      }).success
    ).toBe(false);
  });
  it("requires explicit acknowledgement of a no-phone one-repair identity", () => {
    const input = {
      ...selected,
      customerKey: { kind: "repair", maintenanceId: "repair-a" },
    };
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse(input)
        .success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...input,
        confirmSelectedRepairWithoutPhone: true,
      }).success
    ).toBe(true);
  });
  it("allows selected existing receivables only for original credit delivery", () => {
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        existingDebtId: "debt-a",
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        paymentMethod: "credit",
        existingDebtId: "debt-a",
      }).success
    ).toBe(true);
  });
  it("rejects empty or over-100 ready selections instead of silently truncating a receipt", () => {
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        maintenanceIds: [],
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountSettlementPreviewInputSchema.safeParse({
        ...selected,
        maintenanceIds: Array.from({ length: 101 }, (_, i) => `repair-${i}`),
      }).success
    ).toBe(false);
  });
  it("rejects fractional, negative, non-finite and overflowing amounts", () => {
    for (const amount of [-1, 0.01, NaN, Infinity, 2_000_000_001]) {
      expect(
        maintenanceCustomerAccountAmountIqdSchema.safeParse(amount).success
      ).toBe(false);
    }
    expect(maintenanceCustomerAccountAmountIqdSchema.parse(0)).toBe(0);
    expect(maintenanceCustomerAccountAmountIqdSchema.parse(2_000_000_000)).toBe(
      2_000_000_000
    );
  });
  it("keeps delivered-credit collection distinct from original credit delivery", () => {
    const input = {
      customerKey,
      selectionMode: "selected",
      targets: [{ target: "repair", maintenanceId: "repair-a" }],
      paymentMethod: "cash",
    };
    expect(
      maintenanceCustomerAccountDebtPaymentPreviewInputSchema.safeParse(input)
        .success
    ).toBe(true);
    expect(
      maintenanceCustomerAccountDebtPaymentPreviewInputSchema.safeParse({
        ...input,
        paymentMethod: "credit",
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountDebtPaymentPreviewInputSchema.safeParse({
        ...input,
        amountIqd: 1,
      }).success
    ).toBe(false);
  });
  it("all-remaining delivered-credit collection rejects any client-priced targets", () => {
    const input = {
      customerKey,
      selectionMode: "all_remaining",
      paymentMethod: "cash",
      targets: [],
    };
    expect(
      maintenanceCustomerAccountDebtPaymentPreviewInputSchema.safeParse(input)
        .success
    ).toBe(true);
    expect(
      maintenanceCustomerAccountDebtPaymentPreviewInputSchema.safeParse({
        ...input,
        targets: [{ target: "debt_account", debtId: "debt-a" }],
      }).success
    ).toBe(false);
  });
  it("requires a UUID, source revision and complete server plan for execution", () => {
    const plan = {
      customerKey,
      selectionMode: "selected",
      paymentMethod: "cash",
      existingDebtId: null,
      maintenanceIds: ["repair-a"],
      allocations: [
        { maintenanceId: "repair-a", amountIqd: 30_000, debtId: null },
      ],
      totalIqd: 30_000,
      review: { required: false, reasons: [] },
    };
    expect(
      maintenanceCustomerAccountExecuteSettlementInputSchema.safeParse({
        requestId,
        previewRevision: revision,
        plan,
      }).success
    ).toBe(true);
    expect(
      maintenanceCustomerAccountExecuteSettlementInputSchema.safeParse({
        requestId: "reused arbitrary ID",
        previewRevision: revision,
        plan,
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountExecuteSettlementInputSchema.safeParse({
        requestId,
        previewRevision: "stale",
        plan,
      }).success
    ).toBe(false);
  });
  it("invoice input is read-only source selection and does not accept a payment action or client totals", () => {
    expect(
      maintenanceCustomerAccountInvoiceInputSchema.safeParse({ customerKey })
        .success
    ).toBe(true);
    expect(
      maintenanceCustomerAccountInvoiceInputSchema.safeParse({
        customerKey,
        payNow: true,
      }).success
    ).toBe(false);
    expect(
      maintenanceCustomerAccountInvoiceInputSchema.safeParse({
        customerKey,
        totalIqd: 1,
      }).success
    ).toBe(false);
  });
});
