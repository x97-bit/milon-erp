type AgentReadUtils = { superAdmin: {
  listAgents: { invalidate: () => Promise<unknown> };
  agentStats: { invalidate: () => Promise<unknown> };
  agentDetails: { invalidate: () => Promise<unknown> };
  agentAssignedRequests: { invalidate: () => Promise<unknown> };
} };
/** Called only after confirmed mutation success. One failed read must not stop other refreshes. */
export function refreshAgentReads(utils: AgentReadUtils) {
  return Promise.allSettled([
    utils.superAdmin.listAgents.invalidate(), utils.superAdmin.agentStats.invalidate(),
    utils.superAdmin.agentDetails.invalidate(), utils.superAdmin.agentAssignedRequests.invalidate(),
  ]);
}
