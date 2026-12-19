import { createHmac } from "node:crypto";

/** Test-only rows. Distinct stores prevent accidental owner/operator scope sharing. */
export const JOURNEY_NOW = new Date("2026-12-09T20:00:00.000Z");
export const journeyKeys = {
  first: "journey_first_tab_0001", second: "journey_second_tab_0002",
  review: "journey_review_00001", info: "journey_need_info_001",
  reply: "journey_owner_reply_01", execute: "journey_execute_0001",
};
export const journeyFilter = {
  from: "2026-12-01T00:00:00.000Z", to: "2026-12-31T23:59:59.999Z", status: "all" as const,
};
export function journeySeedRows() {
  const old = new Date("2026-11-01T00:00:00.000Z");
  const end = new Date("2026-12-01T00:00:00.000Z");
  const store = (id: string, ownerOpenId: string) => ({ id, ownerOpenId, name: `Store ${id}`, isActive: true, createdAt: old, updatedAt: old });
  const user = (openId: string, storeId: string, role = "store_admin") => ({ openId, storeId, role, username: openId, displayName: openId, isActive: true, employeeId: null, password: "test-hash", createdAt: old, updatedAt: old });
  const sub = (id: string, storeId: string, plan: string) => ({ id, storeId, plan, status: "active", startDate: old, endDate: end, createdAt: old, updatedAt: old });
  return {
    stores: [store("store-agent", "owner-agent"), store("store-admin", "owner-admin")],
    users: [user("owner-agent", "store-agent"), user("owner-admin", "store-admin"), user("employee-agent", "store-agent", "user"), user("platform-admin", "platform", "admin")],
    subscriptions: [sub("old-agent-sub", "store-agent", "basic"), sub("old-admin-sub", "store-admin", "trial")],
    agents: [{ id: "agent-one", name: "Agent One", username: "agent_one", password: "agent-hash", isActive: true, commissionType: "percentage", commissionRate: "10", fixedCommission: null, totalEarnings: "0", pendingBalance: "0", updatedAt: old },
      { id: "agent-other", name: "Other Agent", username: "agent_other", password: "agent-hash", isActive: true, commissionType: "percentage", commissionRate: "10", fixedCommission: null, totalEarnings: "0", pendingBalance: "0", updatedAt: old }],
    agentCommissions: [{ id: "old-agent-relation", agentId: "agent-one", storeId: "store-agent", subscriptionId: "old-agent-sub", status: "settled", type: "new_subscription", createdAt: old, saleAmount: "300000", commissionAmount: "30000", ownerAmount: "270000" }],
    subscriptionPlans: [{ id: "approved-basic", planKey: "basic", name: "Basic", status: "approved", annualAmountIQD: 300000, effectiveFrom: old, effectiveUntil: null, maxUsers: 5, maxProducts: 1000, maxMonthlySales: 5000, storageQuotaMB: 500 }],
    renewalRequests: [], renewalRequestEvents: [], auditLog: [],
  };
}
export function journeyUserContext(userId: string, storeId: string, role = "store_admin") {
  const credentialVersion = createHmac("sha256", process.env.JWT_SECRET!).update("milon-session-credential:test-hash").digest("base64url");
  return { req: { headers: {} } as any, res: {} as any, user: { userId, storeId, role, name: userId, credentialVersion } };
}
export function journeyAgentToken(id = "agent-one") {
  const username = id === "agent-one" ? "agent_one" : "agent_other";
  return { userId: id, storeId: username, role: "agent", name: id,
    credentialVersion: createHmac("sha256", process.env.JWT_SECRET!).update("milon-session-credential:agent-hash").digest("base64url") };
}
export function journeyAgentContext(id = "agent-one") {
  // Express-shaped context exercises resolveLiveAgent, not createCaller's identity shortcut.
  return { req: { app: {}, get: () => undefined, cookies: { "milon-agent-session": id }, headers: {} } as any, res: {} as any };
}
