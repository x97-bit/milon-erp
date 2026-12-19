import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("agent subscription UI contract", () => {
  it("reads the server-controlled annual plan and exposes no editable sale-amount input", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "client/src/pages/AgentDashboard.tsx"), "utf8");
    expect(source).toContain("trpc.agent.subscriptionQuote.useQuery");
    expect(source).toContain("subscriptionQuote.amountIQD.toLocaleString(\"en-US\")");
    expect(source).toContain("السعر والحدود يحتسبها النظام خادمياً");
    expect(source).not.toContain("value={form.saleAmount}");
  });

  it("keeps create and renewal requests strict and derives their amounts from the server quote", () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), "server/agentRouter.ts"), "utf8");
    expect(source).toContain("await quoteApprovedAgentSubscription(input.plan, 12)");
    expect(source).toContain("await quoteApprovedAgentSubscription(input.plan, input.months)");
    expect(source).toContain("endDate.setMonth(endDate.getMonth() + 12)");
    expect(source).toContain("}).strict())");
    expect(source).not.toContain("input.saleAmount");
  });
});
