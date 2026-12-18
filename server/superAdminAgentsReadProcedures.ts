import { z } from "zod";
import { db } from "./db";
import { superAdminProcedure } from "./trpc";
import { renewalRequestsEnabled } from "./renewalRequestsFlag";
import { createSuperAdminAgentsRead } from "./superAdminAgentsRead";
const reads = createSuperAdminAgentsRead(db, renewalRequestsEnabled);
export const agentAssignedRequestsInput = z.object({ agentId: z.string().min(1).max(64), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const superAdminAgentsReadProcedures = {
  listAgents: superAdminProcedure.query(() => reads.listAgents()),
  agentStats: superAdminProcedure.query(() => reads.agentStats()),
  agentAssignedRequests: superAdminProcedure.input(agentAssignedRequestsInput).query(({ input }) => reads.assignedRequests(input)),
  agentDetails: superAdminProcedure.input(z.object({ agentId: z.string().min(1).max(64) }).strict()).query(({ input }) => reads.agentDetails(input.agentId)),
};
