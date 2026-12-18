import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (relativePath: string) => fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("subscription plan governance contract", () => {
  it("reads agent quotes from an active approved database plan rather than a price constant", () => {
    const source = read("server/agentSubscriptionPlans.ts");
    expect(source).toContain("schema.subscriptionPlans");
    expect(source).toContain('eq(schema.subscriptionPlans.status, "approved")');
    expect(source).toContain("prorateApprovedPlanAmount(plan.annualAmountIQD, months)");
    expect(source).not.toContain("annualPriceIQD: 300_000");
  });

  it("keeps proposals separate from the active plan and permits approval only from a recorded proposal", () => {
    const source = read("server/superAdminRouter.ts");
    expect(source).toContain('action: "proposed"');
    expect(source).toContain('proposal.action !== "proposed"');
    expect(source).toContain("quoteApprovedAgentSubscription(input.plan, input.months)");
    expect(source).not.toContain("if (input.amount !== undefined)");
    expect(source).not.toContain("if (input.maxUsers !== undefined)");
  });

  it("keeps the administrative plan-governance page and a server quote visible in the relevant UIs", () => {
    const agentUi = read("client/src/pages/AgentDashboard.tsx");
    const adminUi = read("client/src/pages/SuperAdminSubscriptionPlans.tsx");
    expect(agentUi).toContain("trpc.agent.subscriptionQuote.useQuery");
    expect(adminUi).toContain("trpc.superAdmin.proposeSubscriptionPlanUpdate.useMutation");
    expect(adminUi).toContain("trpc.superAdmin.approveSubscriptionPlan.useMutation");
  });
});
