/** Authoritative compatibility-file inventory. Classification is not deployment approval.
 * Only completion entries may be selected by the existing empty bootstrap/R0 path.
 * Manual-review and development assets are catalogued, never auto-applied, even with all=true.
 * SQL files and the historical journal remain immutable. */
import { SCHEMA_FEATURES, assertSchemaFeatureConfiguration, schemaFeatureEnabled } from "./schema-features.mjs";

const completion = (file, sha256, feature, r0 = false) => ({ file, sha256, feature, r0, application: "completion", requirement: !feature || feature === "customerDirectory" ? "required" : "optional", tables: feature ? [...SCHEMA_FEATURES.find(item => item.id === feature).tables] : [] });
const expansion = (file, sha256, source, tables, requirement = "required", flag) => ({ file, sha256, source, tables, requirement, flag, application: "manual-review", r0: false });
const development = (file, sha256, source, tables, capability) => ({ file, sha256, source, tables, capability, requirement: "development", application: "manual-review", r0: false });
export const COMPATIBILITY_MANIFEST = [
  { ...completion("hr_checkout_20261026.sql", "9e2068325f46c17606cfd5c6f4bfc76741ab14acecfd35296fa8f5cb2a64e87b"), tables: ["attendance_checkout_corrections"] },
  { ...completion("customer_purchases_20261124.sql", "454f614a759001bdb07a66fc53a95c8c16bc046c59a683dcf4250e43815c6a49"), tables: ["customer_purchases"] },
  { ...completion("purchase_payment_terms_20261125.sql", "bbd0c8ba0c1196307a2013616a421ceb31d116fcb7dbb2f81798e3a74341a895"), tables: ["purchase_payment_terms"] },
  { ...completion("existing_stock_20261125.sql", "59c1a0b4ad3ccc3b1c496eac31456f628e625fbfaeaa7118fee27e83fdcd9ddf"), tables: ["inventory_imei_locks", "inventory_manual_audit", "inventory_manual_batches", "inventory_manual_entries"] },
  { ...completion("attendance_full_day_approvals_20261126.sql", "fd32a9ac227c3ae12958e8ced476afeeb4d02fa7c16f548eced722d19be9e7a8"), tables: ["attendance_full_day_approvals"] },
  completion("performance_indexes_20261126.sql", "475488d4d2ee5abc738b08698b39352cddb75b11416d909ce38d7a4f351ce75b"),
  completion("r0_core_profiles_20261218.sql", "f6c91a288b51e8dc04e8f6b6a75eb65183491ccd76a792f772d8422cdaa6beb9", undefined, true),
  completion("r0_customer_directory_20261218.sql", "7f9410dca20b1c83e22f5b8674066d0c94145e6ae1c5b4dae286cc3e90d09c05", "customerDirectory", true),
  completion("r0_customer_workflow_20261218.sql", "10209ecf9ee00cb871285696e58a0d5e7127a2c953930d27c07f45cda3b8d459", "customerWorkflow", true),
  completion("r0_renewals_20261218.sql", "0b67e84b2434fbb7427b98fc77102b2896a4a2c937ce6bb7cc5473d956e93e07", "renewals", true),
  completion("r0_delegation_20261218.sql", "e138eaeff283c8b38dd3b74d5db7e3fd1b10a5399cbc32df76d2461e1e2b6523", "delegation", true),
  completion("r0_settlements_20261218.sql", "5d55f49327a490a59e2f89e39ae2b23104480e02be5d2d2b26b348ddc39a69e1", "settlements", true),
  completion("r0_plan_approvals_20261218.sql", "ab11722a5fe0a2ac8aced432238d821411f7380812a588a761c42867be8f8cff", "planApprovals", true),
  completion("rem24backup_party_directory.sql", "650b0bea5f66ad0cac4c483ae46f73b00ce2d547185187ea957778c312ff94de", "partyDirectory", true),
  completion("rem24backup_party_vouchers.sql", "29ab0b1914b63f0b67a5562522188b003da4dccc5e034ee6a8967f73033ba5d7", "partyVouchers", true),
  { ...completion("rem24_operation_receipts.sql", "bb944932ddd331d0bac8eb95fb354c614cff1d4bb34e50b78f195e0f51ac5120", undefined, true), tables: ["xm_operation_receipts"] },
  expansion("rem24_delivery.sql", "e71ee846750eda790376f1e6c2f54bbd4f53859fb90939af94e511670d4780e0", "rem24delivery", ["xm_delivery_fees", "xm_delivery_shipments", "xm_delivery_shipment_events", "xm_delivery_allocations"]),
  expansion("rem24_hr.sql", "4f253f688f2ebe086cf3dc4f3a71e71d71f5802e6ef8e1a4e1a405b4bd733d76", "rem24hr", ["xm_hr_advance_funding", "xm_hr_payroll_recoveries", "xm_hr_payroll_cost_events"]),
  expansion("rem24_inventory.sql", "7a88de6dfc12a6f9ebefe16cc970aaf5ba53d4ae5d313352dc5b5464b321fdb2", "rem24inventory", ["xm_inventory_ledger", "xm_accessory_reconciliations"]),
  expansion("rem24_opening.sql", "2ca60fd059e60c7d679b56e2a1289aaca977ccc7c347a575c49a97bfe2ca21c2", "rem24opening", ["xm_supplier_opening_proofs"]),
  expansion("rem24_party.sql", "1e0d5d10b76e83311c5090b7ea7ebc2d4a351413b8c3a687e18ccf08721f6780", "rem24party", ["xm_party_obligations", "xm_party_advances", "xm_party_settlements", "xm_party_allocation_legs"], "optional", "MILON_PARTY_FINANCE"),
  expansion("rem24_return.sql", "3807b9b2cfcfae5fc1f51a4fa0e225ebb4526d9914444cd0bf648439f93aff51", "rem24return", ["xm_return_postings"]),
  expansion("rem24_warranty.sql", "0232096f04ba06342cf5b85e679e9c96938fbd22331116cd02e15ce839c824f0", "rem24warranty", ["xm_warranty_coverages"], "optional", "MILON_WARRANTY_COVERAGE_ENABLED"),
  development("rem25advances.sql", "bab877618e8f576d13dcb1a132a141a74a773396a22c40a76dd318a7c7414d81", "v2advances", ["xm_v2_advances_funds", "xm_v2_advances_events", "xm_v2_advances_allocations"], "advances"),
  development("rem25bank.sql", "654b4fdeefc7204fa79add57a3ed36f9e938b823132c314fd9cba17f36498b8b", "v2bank", ["xm_v2_bank_accounts", "xm_v2_bank_operations", "xm_v2_bank_movements", "xm_v2_bank_reconciliations"], "bank"),
  development("rem25freight.sql", "9a6f29c63fbde3a140fafae0b5e341845cd67f66311ac860db84bba118cf321c", "v2freight", ["xm_v2_freight_documents", "xm_v2_freight_allocations", "xm_v2_freight_liabilities"], "freight"),
  development("rem25ledger.sql", "2fc5f562b9027b0e2e4e1acd53237170aa06f4d1238012a2641c82473c2035d6", "v2ledger", ["xm_v2_ledger_configs", "xm_v2_ledger_accounts", "xm_v2_ledger_mappings", "xm_v2_ledger_entries", "xm_v2_ledger_lines"], "ledger"),
  development("rem25party.sql", "680922dc3706731e5e9146b950e76ba42b29e72bb65ab3d175d721babc6c0af2", "v2party", ["xm_v2_party_advances", "xm_v2_party_legs", "xm_v2_party_settlements", "xm_v2_party_vouchers"], "party"),
  development("rem25preturn.sql", "5ff48a3f219b9b0cfbde00fabfe291467f945ba03e6b81fa8b35b17b73634acd", "v2preturn", ["xm_v2_preturn_allocations", "xm_v2_preturn_credits", "xm_v2_preturn_documents", "xm_v2_preturn_entries", "xm_v2_preturn_lines"], "preturn"),
  { ...development("rem25purchase.sql", "4041863ee16d13f896b8de8e86047df59d5ac8b0952219f527cacca02da2a674", undefined, [], undefined), application: "none" },
  development("rem25stock.sql", "962edba9c3a0f7232d8be4ee0f116097501a756cdd5b1900a51e84ce12e4b512", "v2stock", ["xm_v2_stock_openings", "xm_v2_stock_events", "xm_v2_stock_links", "xm_v2_stock_writeoffs"], "stock"),
];
// No mutable shared selection state: a caller cannot activate SQL by changing an entry.
for (const entry of COMPATIBILITY_MANIFEST) { Object.freeze(entry.tables); Object.freeze(entry); }
Object.freeze(COMPATIBILITY_MANIFEST);
export const COMPLETION_STAGE = Object.freeze(COMPATIBILITY_MANIFEST.filter(entry => entry.application === "completion"));

export function selectCompletionManifest(env = process.env, { r0Only = false, all = false } = {}) {
  assertSchemaFeatureConfiguration(env);
  return COMPLETION_STAGE.filter(entry => (!r0Only || entry.r0) && (entry.requirement === "required" || all || schemaFeatureEnabled(entry.feature, env)));
}

/** Schema requirements do not grant a capability or enable a business write. */
export function requiredManifestTables(present, env = process.env, { includeExtensions = false } = {}) {
  assertSchemaFeatureConfiguration(env);
  const required = new Set(["store_customers", "xm_operation_receipts"]);
  let grants = {};
  try { grants = JSON.parse(env.XM_V2_DEVELOPMENT_GRANTS || "{}"); } catch { /* invalid grants never activate development requirements */ }
  const capabilities = ["ledger", "bank", "preturn", "freight", "advances", "party", "stock"];
  const developmentEnabled = capability => ["development", "test"].includes(env.NODE_ENV) && grants && typeof grants === "object" && !Array.isArray(grants) && Object.entries(grants).some(([store, allowed]) => /^[a-zA-Z0-9_-]{1,128}$/.test(store) && Array.isArray(allowed) && allowed.every(item => capabilities.includes(item)) && allowed.includes(capability));
  for (const entry of COMPATIBILITY_MANIFEST) {
    if (entry.application !== "completion" && !includeExtensions) continue;
    const retained = entry.tables.some(table => present.has(table));
    const enabled = entry.feature ? schemaFeatureEnabled(entry.feature, env) : entry.requirement === "development" ? developmentEnabled(entry.capability) : entry.flag ? env[entry.flag] === "1" && (entry.flag !== "MILON_PARTY_FINANCE" || env.NODE_ENV !== "production") : false;
    if (entry.requirement === "required" || retained || enabled) entry.tables.forEach(table => required.add(table));
  }
  // A retained voucher cannot lose its parent generation while writes are OFF.
  if (required.has("xm_party_vouchers")) SCHEMA_FEATURES.find(feature => feature.id === "partyDirectory").tables.forEach(table => required.add(table));
  return required;
}
