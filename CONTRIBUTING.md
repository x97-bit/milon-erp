# Contributing to Milon ERP

Milon ERP is a private, production-oriented ERP platform. All changes should preserve tenant isolation, accounting correctness, and Arabic RTL usability.

## Development workflow

Create a focused branch from `main`, make one cohesive change, and include tests for backend or calculation changes. Before opening a pull request, run the commands below.

```bash
pnpm check
pnpm test
pnpm build
```

## Quality requirements

Do not introduce unscoped database queries: all tenant-owned records must be filtered by `storeId`. Financial operations that create or update multiple records must use database transactions. Never include credentials, exports containing real customer data, or local environment files in a commit.

## Pull requests

Describe the user-facing impact, affected modules, data migration requirements, and test evidence. Changes to sales, debts, installments, inventory, or financial reports require a clear accounting validation note.
