import { readFileSync } from "node:fs";
import { describe, expect, it, afterEach } from "vitest";
import { getTableConfig } from "drizzle-orm/mysql-core";
import { platformSettlementAllocations, platformSettlements } from "../drizzle/platformFinanceSchema";
import { exactMoney, moneyText, planApprovalV2Enabled, settlementV2Enabled, planDraftInput, settlementCommitInput } from "./platformFinance";
const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
afterEach(() => { delete process.env.XM_ATOMIC_SETTLEMENTS_V2; delete process.env.XM_VERSIONED_PLAN_APPROVAL_V2; });
describe("B6 exact existing financial precision", () => {
  it.each(["0", "0.01", "40.01", "100.00", "9999999999.99"])("roundtrips %s without floating-point arithmetic", value => { expect(exactMoney(moneyText(exactMoney(value)))).toBe(exactMoney(value)); });
  it.each(["1.001", "-1", "1e3", " 1", "1 ", "Infinity", "NaN", "10000000000.00", "01.00", "1,000"])("rejects %s without inventing rounding", value => { expect(() => exactMoney(value)).toThrow(); });
  it("rejects negative derived balance", () => expect(() => moneyText(-1n)).toThrow(/Negative balance/));
  it("flags are independent OFF defaults with explicit exact-value enabling", () => {
    expect(settlementV2Enabled()).toBe(false); expect(planApprovalV2Enabled()).toBe(false);
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "true"; expect(settlementV2Enabled()).toBe(false);
    process.env.XM_ATOMIC_SETTLEMENTS_V2 = "1"; expect(settlementV2Enabled()).toBe(true); expect(planApprovalV2Enabled()).toBe(false);
    process.env.XM_VERSIONED_PLAN_APPROVAL_V2 = "1"; delete process.env.XM_ATOMIC_SETTLEMENTS_V2; expect(settlementV2Enabled()).toBe(false); expect(planApprovalV2Enabled()).toBe(true);
  });
  it("strict commit input cannot bypass review or add policy parameters", () => {
    expect(settlementCommitInput.safeParse({ agentId: "synthetic", amount: "1.00", requestKey: "synthetic-key" }).success).toBe(false);
    expect(settlementCommitInput.safeParse({ agentId: "synthetic", amount: "1.00", requestKey: "synthetic-key", reviewToken: "x".repeat(64), bypass: true }).success).toBe(false);
    expect(planDraftInput.safeParse({ name: "Synthetic", annualAmountIQD: 1.1, maxUsers: 1, maxProducts: 1, maxMonthlySales: 1, storageQuotaMB: 1 }).success).toBe(false);
  });
  it("source schema uses precise money, dedupe constraints, and short valid receipt FK", () => {
    const receipt = getTableConfig(platformSettlements), allocation = getTableConfig(platformSettlementAllocations);
    expect(receipt.columns.find(c => c.name === "amount")?.getSQLType()).toBe("decimal(12,2)");
    expect(receipt.indexes.some(i => i.config.unique)).toBe(true);
    expect(allocation.foreignKeys[0].getName()).toBe("platform_alloc_settlement_fk");
  });
});
describe("B6 finance binding boundaries", () => {
  it("authenticates every finance route through superAdminProcedure and has no public writer", () => {
    const routes = source("./platformFinanceRoutes.ts");
    expect(routes).not.toContain("publicProcedure");
    for (const route of ["settlementReview", "settlementCommit", "planReview", "planPropose", "planApprove", "planSuspend", "planReactivate"]) expect(routes).toContain(`${route}: superAdminProcedure`);
  });
  it("shared legacy write paths each call a locked compatibility guard", () => {
    const router = source("./superAdminRouter.ts");
    expect(router.match(/finance: platformFinanceRoutes/g)).toHaveLength(1);
    for (const endpoint of ["proposeSubscriptionPlanUpdate", "approveSubscriptionPlan", "retireSubscriptionPlan"]) {
      const body = router.slice(router.indexOf(`${endpoint}:`)); expect(body.slice(0, body.indexOf("return { success:") + 40)).toContain("guardLegacyPlan(tx,");
    }
    expect(router.slice(router.indexOf("settleCommission:")).indexOf("guardLegacySettlement(tx,")).toBeGreaterThan(0);
  });
  it("has additive schema only and distinct UI bindings with preview before commit", () => {
    expect(source("../drizzle/schema.ts")).toContain('from "./platformFinanceSchema"');
    const settlement = source("../client/src/components/platformFinance/AtomicSettlementDialog.tsx");
    expect(settlement).toContain("settlementReview.useMutation"); expect(settlement).toContain("settlementCommit.useMutation"); expect(settlement).toContain("balanceAfter"); expect(settlement).toContain("beneficiary");
    const plan = source("../client/src/components/platformFinance/VersionedPlanDialog.tsx");
    expect(plan).toContain("planReactivate.useMutation"); expect(plan).toContain("proposal.baseHash !== data.hash"); expect(plan).toContain("Refresh review without deleting draft");
  });
});
