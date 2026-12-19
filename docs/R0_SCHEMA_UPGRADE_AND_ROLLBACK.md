# R0 schema upgrade and rollback — 7f15435 corrective release

## Confirmed gap and required structures

The supplied `schema-before.log` reports 12 missing exported tables, five profile columns and five indexes. The existing bootstrap regression reproduced all 12 orphan tables. Two additional workflow tables were absent from that verifier's catalog: `customer_guest_sales` and `customer_contract_links`.

The corrective release provides seven versioned additive SQL files under `deploy/compatibility/r0_*_20261218.sql`. These files are pinned by SHA-256 in `scripts/bootstrap-empty-database.mjs`. Historical Drizzle SQL and its journal are unchanged. The offline generator at `scripts/reference/generate-r0-schema.mts` reproduces the reviewed SQL from Drizzle declarations; runtime never generates SQL from the schema.

| Structure | Requirement | Versioned file |
| --- | --- | --- |
| Nullable `customer_profile_id` on sales, external maintenance, debts, loyalty customers and points transactions; five tenant indexes | Mandatory. Core ORM selections can reference these columns with directory writes OFF. Existing historical rows remain NULL. | `r0_core_profiles_20261218.sql` |
| `store_customers` | Mandatory physical parent of the five profile links for backup integrity. It does not activate customer directory reads/writes; these require `MILON_CUSTOMER_DIRECTORY_ENABLED=1` | `r0_customer_directory_20261218.sql` |
| `customer_guest_sales`, `customer_contract_links` | Both directory and workflow flags equal `1`, or either table already installed | `r0_customer_workflow_20261218.sql` |
| `renewal_requests`, `renewal_request_events` | `MILON_RENEWAL_REQUESTS=1`, or either table already installed | `r0_renewals_20261218.sql` |
| Three delegation tables | `PLATFORM_DELEGATION_ENABLED=1`, or any group table already installed | `r0_delegation_20261218.sql` |
| Finance state, settlements and settlement allocations | `XM_ATOMIC_SETTLEMENTS_V2=1`, or any group table already installed | `r0_settlements_20261218.sql` |
| Plan versions, proposals and decisions | `XM_VERSIONED_PLAN_APPROVAL_V2=1`, or any group table already installed | `r0_plan_approvals_20261218.sql` |

Only literal `1` enables a flag, matching runtime. Identity pinning and directory degraded mode never remove required schema. A workflow flag without the directory flag is dormant, matching `customerWorkflowEnabled()`. Degraded mode without directory reads is rejected before a connection is created.

Disabled and entirely absent optional groups do not fail readiness. Any retained group must remain complete, including its columns and indexes, even while OFF. This prevents a flag change from concealing a partial deployment. Workflow ownership evidence also requires `store_customers`. No migration claims old records by matching names or phone numbers. Tenant columns and composite keys are preserved. Financial amounts, renewal checks and declared foreign keys are carried into the new table DDL.

## Existing installations: isolated upgrade rehearsal

Do not run fresh bootstrap against an existing database. Do not replay historical migrations, change their hashes, use schema push, reset the database or edit `__drizzle_migrations` to repair this gap.

1. Pin the corrective source version. Take an approved consistent backup and rehearse its restoration into an isolated test target. Use synthetic records for this task; never copy customer data into an unauthorized environment.
2. Stop application writes and other migration processes during the upgrade. DDL can take metadata locks. Confirm enough disk space and review unique profile-index conflicts before proceeding.
3. Supply an existing loopback `milon_*_test` target through `R0_UPGRADE_DATABASE_URL`, using a test-only account. Set `MILON_R0_UPGRADE_CONFIRM` to the exact database name. The runner refuses production mode, remote hosts, invalid database names and missing confirmation. It does not read `.env` files or use `DATABASE_URL` as an upgrade fallback.
4. Supply the same non-secret module flags as the intended installation. From the source root, run:

```sh
node --import tsx scripts/upgrade-r0-schema.mts
```

The runner validates pinned assets before connecting. It confirms database identity, obtains a target-scoped advisory lock, and reads metadata. It refuses an empty or unrelated schema, unrelated gaps, wrong named-index definitions and incompatible existing core profile columns before applying R0 DDL. It adds the mandatory columns/indexes and the enabled or retained module groups. An incomplete existing optional table is not rewritten. It stops for manual review instead.

To rehearse **all** seven R0 files without enabling any application feature, also set `MILON_R0_SCHEMA_ALL=1`. This option belongs only to the upgrade tool. It explicitly prepares optional structures; it does not change runtime feature flags. A POSIX example, with the test URL already securely supplied by the operator, is:

```sh
MILON_R0_SCHEMA_ALL=1 MILON_R0_UPGRADE_CONFIRM=milon_example_rehearsal_test \
  node --import tsx scripts/upgrade-r0-schema.mts
```

The upgrade prints its selected files and before/after gaps, without connection URLs or business rows. It changes no journal entries. Applying the same R0 upgrade again is additive and metadata-aware. It still verifies expected definitions and will not repair incompatible objects by dropping or replacing them.

Afterward, set `SCHEMA_VERIFY_DATABASE_URL` to that same isolated target and run:

```sh
node --import tsx scripts/verify-schema-completeness.mts
```

The verifier is read-only. Its default `enabled-or-retained` mode lists entirely absent optional groups separately. For a full-catalog audit after the all-files rehearsal, set `SCHEMA_VERIFY_ALL=1` and rerun. With every R0 optional group installed, that audit covers 124 application tables, plus the separate Drizzle journal. Without staged modules, readiness covers the mandatory 111 application tables. Counts are diagnostics; columns and indexes must also match.

This rehearsal runner deliberately cannot upgrade a live production database. Existing installations receive the same reviewed additive SQL artifacts for a separately authorized, DBA-controlled change window after isolated rehearsal and backup/restore acceptance. No production execution is authorized by this source delivery.

## New installations

Create a separate empty database. Supply its isolated test URL as `DATABASE_URL`, and set `MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE` to the exact name. Select only the separately approved module flags. Run:

```sh
node scripts/bootstrap-empty-database.mjs
```

Bootstrap rejects nonempty databases and production mode. It normalizes the four known historical defects only in a disposable copy, verifies pinned completion files, applies mandatory completions and the enabled module files, then validates required tables, the five profile columns and the five index column orders/uniqueness. Run the read-only verifier afterward. Disabled optional files are shipped and hash-checked but not installed by default.

The CI wrapper `scripts/ci/prepare-test-database.mjs` sets every schema feature flag to `1` only in its bootstrap child environment. This builds the full 124-table application catalog for the unchanged real-MySQL completeness assertion. It neither mutates the caller's flags nor enables staged functionality in the subsequent runtime tests. No test-only DDL is used.

If historical bootstrap fails, preserve its diagnostic database and create another separately named empty test database after diagnosis. Never reset or automatically delete the failed target. MySQL DDL does not roll back as one transaction.

## Rollback without deleting history

Leave all added columns, indexes and tables in place. The upgrade has no destructive down migration. Reverting a binary does not undo committed DDL or restore identity-safe application behavior.

Before the first customer-profile posting, a failed optional activation can leave flags OFF and retain the prepared schema. After any profile posting, retain `MILON_CUSTOMER_DIRECTORY_ENABLED=1`. Use `MILON_CUSTOMER_DIRECTORY_DEGRADED=1` to freeze directory writes while keeping identity-aware reads. Keep workflow identity reads enabled after workflow postings. Do not disable them or deploy a legacy binary that interprets profile-linked ownership by name or phone.

Other modules may stop accepting new work by disabling their write feature, but retain request history, security audits, settlements, allocations and plan decisions. Keep a compatible reader/export path. Reconcile pending operations before resuming writes.

If DDL fails midway, stop. Preserve the additive partial state and metadata logs. Resolve the cause in an isolated restored copy; then rerun the metadata-aware R0 runner only after approval. It will reject incompatible objects rather than replace them. The fallback is restoration of the verified pre-upgrade backup into a **different**, isolated database, followed by reconciliation of any writes since that backup. Never restore over an active store or discard financial evidence automatically.

## Verification scope

Focused tests exercise exact feature semantics, complete versus partial retained groups, DDL coverage against actual Drizzle columns/indexes/checks/foreign keys, SHA pins, nullable no-backfill additions, nonempty-bootstrap refusal, target guards and mocked upgrade execution. They do not open a database connection.

Separate MySQL 8.0.46 rehearsals passed on a fresh core schema, on a complete installation, and on a synthetic existing database after repeated application. A seeded invoice remained unchanged. Native TiDB, backup restoration, realistic DDL lock durations, legacy conflicts and full reconciliation still require separate rehearsal. The metadata verifier checks table/column presence and named secondary index columns/uniqueness. It does not certify every physical type, default, primary key, foreign key or check constraint. New migration DDL preserves those declarations; existing incompatible definitions require explicit DBA inspection.
