import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { agents, agentCommissions, stores } from "../drizzle/schema";
import { renewalRequests } from "../drizzle/renewalRequestsSchema";
import { validAssignmentScope } from "./renewalRequestDomain";

// Reads only. Stored earnings and platform-remittance balances keep their existing meaning.
// No reconciliation, settlement, pricing, or permission rule is implemented here.
export function createSuperAdminAgentsRead(db: any, requestsEnabled: () => boolean, now = () => new Date()) {
  async function listAgents() {
    const rows = await db.select().from(agents).orderBy(desc(agents.createdAt), desc(agents.id));
    if (!rows.length) return [];
    const counts = await db.select({ agentId: agentCommissions.agentId, count: sql<number>`count(distinct ${agentCommissions.storeId})` })
      .from(agentCommissions).where(inArray(agentCommissions.agentId, rows.map((row: any) => row.id))).groupBy(agentCommissions.agentId);
    const byAgent = new Map(counts.map((row: any) => [row.agentId, Number(row.count)]));
    return rows.map((row: any) => { const { password: _password, ...safe } = row; return { ...safe, clientCount: byAgent.get(row.id) ?? 0 }; });
  }
  async function agentStats() {
    const [summary] = await db.select({ totalAgents: count(), activeAgents: sql<number>`coalesce(sum(case when ${agents.isActive} = 1 then 1 else 0 end), 0)`,
      totalPendingCommissions: sql<string>`coalesce(sum(${agents.pendingBalance}), 0)`,
      totalAgentCumulativeEarnings: sql<string>`coalesce(sum(${agents.totalEarnings}), 0)` }).from(agents);
    const [sales] = await db.select({ total: sql<string>`coalesce(sum(${agentCommissions.saleAmount}), 0)` }).from(agentCommissions);
    return { totalAgents: Number(summary?.totalAgents ?? 0), activeAgents: Number(summary?.activeAgents ?? 0),
      totalPendingCommissions: summary?.totalPendingCommissions ?? "0", totalAgentCumulativeEarnings: summary?.totalAgentCumulativeEarnings ?? "0",
      totalSalesAmount: sales?.total ?? "0" };
  }
  async function agentDetails(agentId: string) {
    const [record] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "الوكيل غير موجود" });
    const { password: _password, ...agent } = record;
    const commissions = await db.select({ id: agentCommissions.id, storeId: agentCommissions.storeId,
      storeName: sql<string>`coalesce(${stores.name}, ${agentCommissions.storeName})`, type: agentCommissions.type,
      createdAt: agentCommissions.createdAt, commissionAmount: agentCommissions.commissionAmount,
      ownerAmount: agentCommissions.ownerAmount, status: agentCommissions.status })
      .from(agentCommissions).leftJoin(stores, eq(stores.id, agentCommissions.storeId))
      .where(eq(agentCommissions.agentId, agentId)).orderBy(desc(agentCommissions.createdAt), desc(agentCommissions.id));
    return { agent, commissions };
  }
  async function assignedRequests(input: { agentId: string; offset: number; limit: number }) {
    // Fail independently: disabled request feature does not affect the financial register.
    if (!requestsEnabled()) return { enabled: false, items: [], total: 0, nextOffset: null };
    const scope = and(eq(renewalRequests.assigneeAgentId, input.agentId), eq(renewalRequests.openSlot, 1), validAssignmentScope(now()));
    return db.transaction(async (tx: any) => {
      const [total] = await tx.select({ total: count() }).from(renewalRequests).innerJoin(stores, eq(stores.id, renewalRequests.storeId)).where(scope);
      const items = await tx.select({ id: renewalRequests.id, reference: renewalRequests.reference, storeName: stores.name,
        kind: renewalRequests.kind, status: renewalRequests.status, updatedAt: renewalRequests.updatedAt, lastAction: renewalRequests.lastAction })
        .from(renewalRequests).innerJoin(stores, eq(stores.id, renewalRequests.storeId)).where(scope)
        .orderBy(desc(renewalRequests.createdAt), desc(renewalRequests.id)).limit(input.limit).offset(input.offset);
      const size = Number(total?.total ?? 0);
      return { enabled: true, items, total: size, nextOffset: input.offset + items.length < size ? input.offset + items.length : null };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  }
  return { listAgents, agentStats, agentDetails, assignedRequests };
}
