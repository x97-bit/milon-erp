/** Schema requirements follow runtime flags, not write availability or owner identity. */
export const SCHEMA_FEATURES = [
  { id: "customerDirectory", flag: "MILON_CUSTOMER_DIRECTORY_ENABLED", tables: ["store_customers"] },
  { id: "customerWorkflow", flag: "MILON_CUSTOMER_WORKFLOW_ENABLED", parent: "MILON_CUSTOMER_DIRECTORY_ENABLED", tables: ["customer_guest_sales", "customer_contract_links"] },
  { id: "renewals", flag: "MILON_RENEWAL_REQUESTS", tables: ["renewal_requests", "renewal_request_events"] },
  { id: "delegation", flag: "PLATFORM_DELEGATION_ENABLED", tables: ["platform_delegation_grants", "platform_delegation_audit", "platform_subscription_proposals"] },
  { id: "settlements", flag: "XM_ATOMIC_SETTLEMENTS_V2", tables: ["platform_finance_agent_state", "platform_settlements", "platform_settlement_allocations"] },
  { id: "planApprovals", flag: "XM_VERSIONED_PLAN_APPROVAL_V2", tables: ["platform_plan_versions", "platform_plan_proposals", "platform_plan_decisions"] },
  { id: "partyDirectory", flag: "MILON_UNIFIED_PARTIES", tables: ["xm_parties", "xm_party_links", "xm_party_events", "xm_party_prefs", "xm_party_docs"] },
  { id: "partyVouchers", flag: "MILON_UNIFIED_PARTIES", tables: ["xm_party_vouchers"] },
];

export function schemaFeatureEnabled(id, env = process.env) {
  const feature = SCHEMA_FEATURES.find((item) => item.id === id);
  if (!feature) throw new Error(`Unknown schema feature: ${id}`);
  if (id === "partyDirectory" || id === "partyVouchers") return ["1", "read"].includes(env[feature.flag]);
  return env[feature.flag] === "1" && (!feature.parent || env[feature.parent] === "1");
}

export function assertSchemaFeatureConfiguration(env = process.env) {
  if (env.MILON_CUSTOMER_DIRECTORY_DEGRADED === "1" && env.MILON_CUSTOMER_DIRECTORY_ENABLED !== "1") {
    throw new Error("MILON_CUSTOMER_DIRECTORY_DEGRADED=1 requires MILON_CUSTOMER_DIRECTORY_ENABLED=1; retain identity-aware reads");
  }
}
