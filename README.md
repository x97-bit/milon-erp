# Milon ERP

**Arabic-first retail operations for mobile-phone stores in Iraq.**

[العربية](README.ar.md) · [Product walkthrough](docs/PORTFOLIO.md) · [Architecture](docs/ARCHITECTURE.md) · [Local setup](docs/LOCAL_DEVELOPMENT.md) · [Validation](docs/VALIDATION.md)

Milon connects the work that happens around a phone sale: purchasing a device, tracking its IMEI and repair cost, issuing an invoice, collecting a debt or installment, and reviewing the store's cash movements and financial reports. The React application uses an Arabic RTL interface; the backend models multiple stores and role-based access.

> **Private, proprietary project.** This repository is a source-review portfolio, not a public demo or a one-command hosted service. No production credentials, customer records, or deployment access are needed for the service-free checks below.

## What the application implements

| Workflow               | Capabilities in the current source                                                                                                               | Entry points                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Sales and invoices     | Multi-item sales, discounts, cash/electronic payment recording, cash/credit/installment/delivery sale types, returns and exchanges               | [Sales API](server/salesRouter.ts), [new-sale screen](client/src/pages/NewSale.tsx)                                 |
| IMEI inventory         | Individual phones, quantity-based accessories and spare parts, supplier/purchase links, maintenance costs, stock movements and low-stock queries | [Inventory API](server/inventoryRouter.ts), [schema](drizzle/schema.ts)                                             |
| Purchasing and repairs | Supplier purchases and payments in IQD/USD; internal device maintenance and external customer repairs                                            | [Supplier API](server/supplierRouter.ts), [maintenance API](server/maintenanceRouter.ts)                            |
| Customer balances      | Credit sales linked to cumulative debt records, purchase/payment history, installment schedules and collection tracking                          | [Debt API](server/debtRouter.ts), [installments API](server/installmentsInlineRouter.ts)                            |
| Store finance          | Expenses, cash-register sessions, journal entries, account statements, P&L, cash-flow and receivables reports                                    | [Accounting API](server/accountingRouter.ts), [cash-register API](server/cashRegisterRouter.ts)                     |
| Store administration   | Store context in sessions, employee permissions, platform administration, subscriptions and audit records                                        | [Authentication](server/auth.ts), [procedure guards](server/trpc.ts), [permissions](server/permissionMiddleware.ts) |

Additional routed modules cover warranties, loyalty, delivery companies, HR, support and notifications. See the [router index](server/routers.ts) for the complete API surface. **Electronic payments are recorded, not evidence of a payment-gateway integration.**

## A useful place to start

For a technical interview or repository review, follow one device from purchase to invoice, then compare cash, credit and installment outcomes. The [portfolio walkthrough](docs/PORTFOLIO.md) links each step to the UI, API and data model, explains the engineering tradeoffs, and provides an Arabic presentation outline. It does not require opening a live store.

## Stack and structure

| Layer               | Implementation                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Interface           | React 19, TypeScript, Wouter, TanStack Query, Tailwind CSS 4, Radix/shadcn-style components |
| API                 | Express 4, tRPC 11, SuperJSON, Zod                                                          |
| Persistence         | MySQL-compatible database through `mysql2` and Drizzle ORM; SQL migration history           |
| Authentication      | Username/password login, bcrypt and JWT sessions in HTTP-only cookies                       |
| Supporting services | Redis cache with in-memory fallback; optional Forge-backed storage/notifications            |
| Tooling             | Vite 7, esbuild, TypeScript 5.6, Vitest 2, pnpm 10.4.1                                      |
| Desktop code        | Electron shell and Windows packaging configuration; not validated as a desktop release      |

Versions are defined by [package.json](package.json) and [pnpm-lock.yaml](pnpm-lock.yaml). OAuth-related environment fields and BullMQ helpers exist, but they are not the active login path or proof of a running queue deployment.

```text
client/src/             Routes, pages, forms, layouts and typed RPC client
client/public/          Existing web assets
server/index.ts         Express startup and /api/trpc mount
server/routers.ts       Current domain-router composition
server/*Router.ts       Routed business workflows
server/modules/         Service extraction / parallel refactoring work
server/middleware/      Permissions-related, audit and request controls
server/infrastructure/  Redis and infrastructure helpers
server/**/*.test.ts     Unit, mock, source-consistency and integration tests
drizzle/                Current schema and migration history
shared/                 Shared constants and product-model definitions
electron/               Desktop shell
scripts/                Maintenance and data utilities; not onboarding scripts
docs/                   Current guides plus retained historical records
```

See [Architecture](docs/ARCHITECTURE.md) for request flow, store boundaries and transaction scope. Store isolation is an application responsibility; it is not automatically guaranteed by Drizzle or by the presence of a `storeId` column.

## Getting started safely

Use **Node.js 22.12+ on the Node 22 line** and **pnpm 10.4.1**, the version pinned in `packageManager`. Node 22.13.0 was used for the recorded checks. Start with a clean clone, **without a local `.env` or service credentials**:

```bash
pnpm --version # expected: 10.4.1
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm build
```

A missing or outdated Corepack installation can prevent pnpm from starting. The [setup guide](docs/LOCAL_DEVELOPMENT.md) includes the same-version fallback used during validation; do not disable signature checks or regenerate the lockfile to work around it.

**To run the application**, you also need an approved, disposable MySQL-compatible development database with a reviewed schema and a synthetic store/user. Copy [.env.example](.env.example), supply local-only values, and follow [Local development](docs/LOCAL_DEVELOPMENT.md). The repository does not currently provide a verified clean-database bootstrap or a guaranteed demo account. Redis defaults to localhost; external storage, notifications and analytics require separate configuration.

Do not run migrations, seeds, maintenance scripts or the full test suite against a shared or production database.

## Checks and current status

Validation on **2026-09-25**, against the application source at `4f3b53c`:

| Check                                                   | Observed result                                                               |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Locked dependency install, lifecycle scripts disabled   | Passed with pnpm 10.4.1 after a Corepack bootstrap workaround                 |
| `pnpm check`                                            | Passed                                                                        |
| `pnpm build`                                            | Passed; analytics-placeholder and large-chunk warnings remain                 |
| Service-free Vitest selection                           | **254 tests passed in 20 files**                                              |
| Database/Redis integration tests                        | **Not run**: 4 files require local services, including database-writing tests |
| Browser, desktop, migration and live integration checks | **Not run**                                                                   |

The exact test-selection command, excluded files and coverage limitations are in [Validation](docs/VALIDATION.md). Passing unit/mock tests is not an end-to-end accounting or security certification.

## Important boundaries

- The active routers coexist with a partially extracted service layer. Follow imports from `server/routers.ts`, not directory names alone.
- The sale's core records use a transaction; loyalty, warranty, notification and cash/journal side effects can occur **after commit** and fail independently.
- Several tests simulate logic or inspect source text rather than exercise the deployed API. Full multi-store isolation and accounting reconciliation still need integration evidence.
- Migration history, operational scripts and older audit notes need context-specific review. The current Drizzle schema does not declare foreign-key relationships; this repository review did not inspect a live database.
- The Electron shell retains a deployment-specific production URL; its window and installer icon now use the tracked brand icon `client/public/brand/favicon.ico`. It is not a verified offline ERP or ready-to-distribute Windows package.

## Documentation, support and license

- [Documentation index](docs/README.md) — current guides and retained architecture, audit, operations and history notes.
- [Contributing](CONTRIBUTING.md) — change scope, test evidence and financial/tenant review requirements.
- [Security policy](SECURITY.md) — report concerns privately to the repository owner; never include credentials or customer exports.
- [License](LICENSE) — proprietary and confidential; all rights reserved. This documentation does not change the existing license terms.
