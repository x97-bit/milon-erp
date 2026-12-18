# Milon engineering remediation release

**Date:** 18 September 2026  
**Baseline:** `b45cbfc4`  
**Author:** Manus AI

## Executive result

The codebase received a repository-wide engineering audit followed by a focused remediation pass across authentication, tenancy, installments, debts, accounting, inventory, sales, loyalty, public endpoints, backup handling, delivery, HR, observability, operations, and client cache boundaries.

The original audit recorded **52 distinct findings**: one P0, twenty-eight P1, and twenty-three P2 items. This release implements or safely contains **31 findings without a database migration**. It leaves **21 findings explicitly deferred** because they require data preflight, schema migration, production query-plan evidence, or a broader workflow redesign. This is deliberate: changing applied migration history or adding financial constraints without validating real data would create more risk than it removes.

> This release is a major risk-reduction pass, not a claim that every source line is permanently defect-free. It closes the highest-impact reachable paths now and records the remaining work rather than hiding it.

## What changed

### Financial workflows now fail closed

The active installment router now separates view and manage permissions. Contract creation, payment, cancellation, and status transitions run through database transactions. Payments lock the contract, respect the remaining balance, check the accounting period, and write cash and journal evidence through the same transaction executor. Physical deletion was replaced with an immutable cancellation path. The obsolete duplicate installment router was deleted, removing a future source of contract drift.

Debt collection now locks the debt and commits the payment, balance, cash movement, and journal entry atomically. Overpayments are rejected before any write. Direct debt deletion and approved-payment rewriting are frozen until a documented reversal workflow exists. Manual debt creation and cumulative debt purchases are also transactional and period-aware.

Posted expense update and delete endpoints now reject destructive history rewrites. Supplier purchase deletion rejects sold, maintenance-linked, movement-linked, and sale-linked records. Unsupported USD sale settlement is rejected rather than recording a zero-IQD ledger entry. Canonical sale totals are returned by the server and reused for receipts and post-sale behavior.

These transaction designs follow the current Drizzle guidance that all writes in one logical unit must execute through the transaction handle so an exception rolls the full operation back.[2]

### Tenant and session authority moved back to the server

Every protected HTTP tRPC request now revalidates the current user, role, store assignment, user-active state, and store-active state against live server data. Mutations that disable users, change roles, terminate linked employees, alter store access, or update subscriptions invalidate the principal cache. Permission saves now invalidate the target user's permission cache immediately.

Trash read, restore, permanent-delete, and cleanup operations are caller-store scoped. Restore overwrites serialized tenant identity with the caller's store and commits the recovered records and trash deletion atomically. Backup import now validates a bounded safe JSON shape, overwrites every imported `storeId`, fails on row errors, and performs clear-and-import inside one transaction.

The authorization structure follows tRPC's recommended reusable middleware pattern: authentication, role, permission, and ownership checks run before `next()`, leaving downstream procedures with an already-authorized context.[1]

### Public surfaces disclose less and trust less

Public game operations require a purpose-bound capability token. Store scope is derived on the server, public responses return minimal eligibility data, and token-plus-IP rate-limit keys are hashed. Reward issuance locks and validates the persisted sale and inventory records rather than trusting client-provided totals or tenant identifiers.

Warranty verification now uses a dedicated low-rate limiter, uniform invalid responses, and minimum public disclosure. A later migration is still required to replace sequential public warranty numbers with random public tokens.

The global production error boundary no longer exposes raw stack traces. Performance metrics normalize routes, ignore arbitrary static paths, bound series count, and prune stale data.

### Client identity and data truth are safer

Logout, login identity handoff, and global unauthorized handling cancel and clear both query and mutation caches before another identity can render. This uses TanStack Query's documented `QueryClient.clear()` account-reset behavior, with in-flight queries cancelled first.[3]

The active sales register now has server pagination, stable ordering, page navigation, explicit loading/error/retry states, and page-scoped KPI and export labels. The 101st matching sale is reachable rather than silently omitted. Invoice display and post-sale notifications consume canonical server totals, with a quantity-aware fallback.

Inventory cards now use a store-scoped server aggregate with the same filters as the paginated list. Adds and Excel imports await server acceptance, preserve form data on failure, and use an atomic batch endpoint. Duplicate IMEIs are rejected within a batch and against current same-store stock. A database unique constraint remains a migration item for race-proof enforcement across concurrent requests.

Delivery settlement now invalidates delivery, cash register, accounting, receivable, journal, report, and dashboard query families after server success. Forms remain open while writes are pending and retain input after an error.

### Reporting, HR, maintenance, and operations were corrected

Operational accounting queries now consistently exclude voided sales and cancelled external maintenance where revenue is not recognized. Employee performance uses the sale performer attribution and the correct delivery timestamp. Leave and advance-installment operations validate same-store parent records and commit related balance changes atomically.

Internal maintenance part consumption now prevents stale last-unit decrements. Restore monitoring reports healthy only after a recent successful restore into an isolated non-production database. The committed PM2 configuration starts only the artifact the project actually builds. A low-information `/readyz` dependency probe was added alongside liveness.

The default Vitest suite is now hermetic. The live Redis probe moved to an explicit opt-in integration configuration. A GitHub Actions quality gate performs a frozen install, TypeScript check, hermetic tests, production build, and production dependency audit.

## Verification results

| Gate | Result |
|---|---:|
| TypeScript | Passed |
| Vitest files | 125 passed |
| Vitest assertions | 741 passed |
| Production build | Passed in 25.73 seconds |
| Production dependency audit | No known vulnerabilities |
| Whitespace and conflict-marker check | Passed |
| Desktop public visual check | Passed at 1440×1000 |
| Mobile public visual check | Passed at 390×844 in independent Chromium |
| Authenticated dashboard smoke test | Passed |
| Authenticated sales register | Passed; 17 posted invoices visible |
| Voided-invoice archive | Passed; three preserved audit records visible |
| Authenticated inventory register | Passed; 91 records across two pages with full-store summary |

The authenticated browser checks were read-only. They did not create a sale, alter inventory, settle a balance, void an invoice, or modify any other operational record.

The production build still reports advisory chunk-size warnings for the maintenance and Excel bundles. These warnings do not fail the build, but they support the deferred performance work below.

## Remaining work that should not be hidden

The following items remain outside this no-migration release:

| Area | Remaining work | Reason for deferral |
|---|---|---|
| Database integrity | Repair migration `0037`, then add staged foreign keys and tenant-aware unique constraints | Requires clean-database rehearsal and production data preflight |
| Session revocation | Add an `authVersion` or equivalent token-version field | Requires schema migration and coordinated token rollout |
| Currency | Migrate USD values to decimal or integer cents and design one authoritative settlement model | Requires data conversion and accounting acceptance criteria |
| Public warranty IDs | Add random, unique public verification tokens | Requires backfill and QR/link migration |
| Loyalty and notification settings | Enforce one row per store with atomic upsert | Requires duplicate cleanup and unique indexes |
| Reward idempotency | Add a durable unique store/customer/invoice reward key | Requires schema constraint after duplicate preflight |
| Sales export/KPIs | Add a true all-pages server export and period aggregate | Current UI is deliberately and clearly page-scoped |
| POS catalog scale | Replace unbounded availability loading with server search and cursor pagination | Requires UI virtualization and representative performance fixtures |
| Query performance | Add only indexes justified by production-shaped `EXPLAIN ANALYZE` results | Static guesses can increase write cost without helping real plans |
| Remaining accessibility | Convert click-only POS cards and the mobile cart to complete keyboard/dialog semantics | Separate interaction redesign and browser matrix required |
| Scheduled replay protection | Add timestamped nonces stored with durable `SET NX EX` semantics | Requires coordinated scheduler payload change |
| Audit durability | Add outbox, retry, failure metrics, and dead-letter handling for high-risk audit events | Requires operational storage and alerting design |
| Backup import format | Replace the safe bounded generic row format with versioned per-entity DTOs and reference remapping | Current transaction and tenant rewrite contain the immediate risk; full portability needs a schema-aware importer |

## Release assessment

The repaired state is suitable for checkpointing and release as a **containment and correctness milestone**. It is materially safer than `b45cbfc4`: unsafe financial mutations are either transactional or frozen; current account and store state is authoritative; public lookup surfaces disclose less; page-based data is no longer presented as an unbounded total; and the repository now has an executable regression gate.

The next engineering phase should begin with a restored non-production database. It should repair migration history, inventory current orphan/duplicate data, and add the staged constraints and public-token fields listed above. That phase should not edit an already-applied migration in place.

## References

[1]: https://github.com/trpc/trpc/blob/main/www/docs/server/middlewares.md "tRPC server middlewares"
[2]: https://github.com/drizzle-team/drizzle-orm-docs/blob/main/src/content/docs/pg/transactions.mdx "Drizzle ORM transactions"
[3]: https://github.com/tanstack/query/blob/v5.90.3/docs/reference/QueryClient.md "TanStack Query QueryClient reference"
