import * as finance from '../drizzle/platformFinanceSchema';
import * as delegation from '../drizzle/platformDelegationSchema';

export const platformBackupTables = {
  platform_delegation_grants: delegation.platformDelegationGrants,
  platform_delegation_audit: delegation.platformDelegationAudit,
  platform_subscription_proposals: delegation.platformSubscriptionProposals,
  platform_finance_agent_state: finance.platformFinanceAgentState,
  platform_settlements: finance.platformSettlements,
  platform_settlement_allocations: finance.platformSettlementAllocations,
  platform_plan_versions: finance.platformPlanVersions,
  platform_plan_proposals: finance.platformPlanProposals,
  platform_plan_decisions: finance.platformPlanDecisions,
} as const;
export const platformGroups = [
  { label: 'delegation', flag: 'PLATFORM_DELEGATION_ENABLED', names: ['platform_delegation_grants','platform_delegation_audit','platform_subscription_proposals'], parents: ['users','stores','support_tickets','subscriptions','subscription_plans','audit_log'] },
  { label: 'settlements', flag: 'XM_ATOMIC_SETTLEMENTS_V2', names: ['platform_finance_agent_state','platform_settlements','platform_settlement_allocations'], parents: ['agents','agent_commissions','agent_notifications','users'] },
  { label: 'plan approval', flag: 'XM_VERSIONED_PLAN_APPROVAL_V2', names: ['platform_plan_versions','platform_plan_proposals','platform_plan_decisions'], parents: ['subscription_plans','subscription_plan_revisions','users'] },
] as const;
export function optionalPlatformBackupTables(physical: ReadonlySet<string>, flags: Record<string, string | undefined>) {
  const present = new Set<string>();
  for (const g of platformGroups) {
    const count = g.names.filter(n => physical.has(n)).length;
    if (count === g.names.length) g.names.forEach(n => present.add(n));
    else if (count || flags[g.flag] === '1') throw new Error(`Incomplete ${g.label} schema; refusing partial backup`);
  }
  return present;
}
export function validatePlatformSnapshot(names: ReadonlySet<string>, target?: ReadonlySet<string>) {
  const present = optionalPlatformBackupTables(names, {});
  for (const g of platformGroups) {
    if (g.names.some(n => present.has(n)) && !g.parents.every(n => names.has(n))) throw new Error(`Missing ${g.label} companion tables`);
    if (target && g.names.some(n => target.has(n) !== present.has(n))) throw new Error(`Incompatible ${g.label} restore target generation`);
  }
}
