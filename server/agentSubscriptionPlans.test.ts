import { describe, expect, it } from "vitest";
import { calculateAgentCommissionAmounts, prorateApprovedPlanAmount, validateAgentSubscriptionRequest } from "./agentSubscriptionPlans";

describe("server-controlled agent subscription plans", () => {
  it("calculates the annual amount from the approved plan record", () => {
    expect(prorateApprovedPlanAmount(300_000, 12)).toBe(300_000);
  });

  it("prorates an approved renewal duration without accepting a caller-supplied amount", () => {
    expect(prorateApprovedPlanAmount(300_000, 3)).toBe(75_000);
  });

  it("rejects unsupported plan keys and durations", () => {
    expect(() => validateAgentSubscriptionRequest("enterprise", 12)).toThrow(expect.objectContaining({ code: "BAD_REQUEST" }));
    expect(() => validateAgentSubscriptionRequest("basic", 0)).toThrow(expect.objectContaining({ code: "BAD_REQUEST" }));
  });

  it("rejects agent settings that would consume more than the approved quote", () => {
    expect(() => calculateAgentCommissionAmounts({ commissionType: "fixed", fixedCommission: "300001", commissionRate: "0", quoteAmountIQD: 300_000 }))
      .toThrow(expect.objectContaining({ code: "PRECONDITION_FAILED" }));
    expect(() => calculateAgentCommissionAmounts({ commissionType: "percentage", fixedCommission: null, commissionRate: "101", quoteAmountIQD: 300_000 }))
      .toThrow(expect.objectContaining({ code: "PRECONDITION_FAILED" }));
  });
});
