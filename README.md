# Milon ERP

Milon is a private, multi-tenant ERP platform built for Iraqi mobile-phone retailers. It combines Arabic RTL workflows for sales, inventory, maintenance, suppliers, installments, customer debts, cash management, accounting, and financial reporting.

**Live application:** [x-milon.com](https://x-milon.com)

## Core modules

| Area | Capabilities |
| --- | --- |
| Sales | Multi-item invoices, cash/electronic payment methods, credit, installment, delivery, returns, exchanges, and QR-enabled documents. |
| Inventory | IMEI-aware phone inventory, accessories, purchasing costs, supplier links, stock movement history, and low-stock notifications. |
| Finance | Expenses, cash register sessions, daily journal, account statements, P&L, cash flow, receivables, and period reports. |
| Customer finance | Cumulative debt ledgers, dated purchase history, debt settlements, installment schedules, and payment tracking. |
| Operations | Suppliers, internal/external maintenance, warranties, delivery companies, loyalty, user permissions, and audit trails. |

## Architecture

| Layer | Technology |
| --- | --- |
| Client | React 19, TypeScript, Tailwind CSS 4, shadcn/ui, Wouter. |
| Server | Express 4, tRPC 11, Zod validation. |
| Persistence | MySQL/TiDB, Drizzle ORM, database transactions, foreign-key constraints. |
| Identity and access | Manus OAuth, JWT sessions, role and permission controls. |
| Platform services | Redis, S3-compatible storage, Vite, esbuild, Vitest. |

## Repository structure

```text
client/                 React application and public web assets
server/                 tRPC routers, security middleware, tests, and server logic
drizzle/                Database schema and migrations
electron/               Windows desktop packaging entry points
scripts/maintenance/    Administrative and data-maintenance utilities
docs/                   Architecture, audit, operations, and historical documentation
shared/                 Shared application types and constants
.github/                Issue templates, pull-request template, and ownership policy
```

## Local development

### Prerequisites

Node.js 22+, pnpm, and access to an approved MySQL/TiDB development database are required. Never use production data for local experimentation.

```bash
pnpm install
pnpm dev
```

## Interactive demo

The [`demo/`](demo/README.md) directory contains a standalone interactive version of Milon for GitHub Pages. It uses in-memory sample data only and makes no API, database, authentication, or production-service calls. Once GitHub Pages is enabled with the `gh-pages` branch, the demo will be available at:

```text
https://x97-bit.github.io/milon-erp/
```

### Quality checks

```bash
pnpm check
pnpm test
pnpm build
```

### Database changes

Update `drizzle/schema.ts`, review data compatibility, then run the project migration command against an approved development environment.

```bash
pnpm db:push
```

## Data integrity and security

Tenant-owned data must always be scoped by `storeId`. Multi-step financial operations use database transactions, and key child records are protected by foreign-key constraints. See [SECURITY.md](SECURITY.md) and [docs/](docs/README.md) for project policies and supporting documentation.

## Contributing

This is a proprietary repository. Internal contributors should follow [CONTRIBUTING.md](CONTRIBUTING.md), keep pull requests focused, and include tests for any backend or financial logic change.

## License

Milon ERP is proprietary software. All rights are reserved. See [LICENSE](LICENSE).
