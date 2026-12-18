import { describe, expect, it } from "vitest";
import {
  assertWarrantyClaimDecisionTransition,
  assertWarrantyClaimResolution,
  assertWarrantyClaimStatusTransition,
} from "./warrantyWorkflow";

describe("warranty claim workflow", () => {
  it("allows the controlled open → in progress → resolved → closed lifecycle", () => {
    expect(() => assertWarrantyClaimStatusTransition("open", "in_progress")).not.toThrow();
    expect(() => assertWarrantyClaimStatusTransition("in_progress", "resolved")).not.toThrow();
    expect(() => assertWarrantyClaimStatusTransition("resolved", "closed")).not.toThrow();
  });

  it("rejects skipping from open to resolved and reopening a resolved claim", () => {
    expect(() => assertWarrantyClaimStatusTransition("open", "resolved")).toThrow(/غير مسموح/);
    expect(() => assertWarrantyClaimStatusTransition("resolved", "in_progress")).toThrow(/غير مسموح/);
  });

  it("prevents changing a final warranty decision", () => {
    expect(() => assertWarrantyClaimDecisionTransition("pending", "approved")).not.toThrow();
    expect(() => assertWarrantyClaimDecisionTransition("approved", "rejected")).toThrow(/سبق اعتماده/);
  });

  it("requires a reason for rejection or partial approval", () => {
    expect(() => assertWarrantyClaimResolution({ currentDecision: "pending", nextDecision: "rejected" })).toThrow(/سبب القرار/);
    expect(() => assertWarrantyClaimResolution({ currentDecision: "pending", nextDecision: "partial", decisionReason: "يغطي الضمان القطعة فقط" })).not.toThrow();
  });

  it("requires an approved decision and final resolution before resolving", () => {
    expect(() => assertWarrantyClaimResolution({ currentDecision: "pending", nextStatus: "resolved", resolution: "repaired" })).toThrow(/اعتماد قرار/);
    expect(() => assertWarrantyClaimResolution({ currentDecision: "approved", nextStatus: "resolved" })).toThrow(/نتيجة معالجة/);
    expect(() => assertWarrantyClaimResolution({ currentDecision: "approved", nextStatus: "resolved", resolution: "pending_repair" })).toThrow(/بانتظار الإصلاح/);
    expect(() => assertWarrantyClaimResolution({ currentDecision: "approved", nextStatus: "resolved", resolution: "repaired" })).not.toThrow();
  });
});
