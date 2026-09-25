# Contributing to Milon ERP

Milon is a private, proprietary project. Contributions must preserve tenant boundaries, accounting behavior and Arabic RTL usability. Read [local setup](docs/LOCAL_DEVELOPMENT.md), [architecture](docs/ARCHITECTURE.md) and the existing [security policy](SECURITY.md) before changing operational code.

## Work on a focused branch

Branch from `main` and keep one cohesive change per pull request. Separate documentation/hygiene from application changes. Preserve the package-manager pin and lockfile; dependency upgrades require their own review.

Never commit credentials, local environment files, real customer/supplier records, database exports, private screenshots or service logs. Existing reference/seed data must not be assumed synthetic. Use clearly artificial fixtures for new tests.

## Validate at the right safety level

Inspect scripts before running them. Begin in a clean environment without `.env` or inherited service credentials:

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm build
```

Run the exact **service-free selection** in [Validation](docs/VALIDATION.md). Do not use bare `pnpm test` on an unreviewed environment: the full suite includes database-writing tests and a live Redis test. Full integration validation requires disposable, approved services and reviewed fixture cleanup. Never use production credentials, migrations, seeds or administrative scripts as a shortcut to getting green checks.

`pnpm format` rewrites the whole repository. Prefer `pnpm exec prettier --check <changed-files>` and format only intended files using the existing Prettier configuration. Do not generate broad unrelated diffs.

## Review the behavior, not just the types

- Validate store ownership of every tenant-owned record and referenced ID. A frontend route guard or a `storeId` field is not sufficient.
- Test allowed and denied role/permission paths through the actual API where practical; do not rely only on duplicated test logic.
- For multi-record financial changes, document the transaction boundary and every post-commit side effect. Preserve established behavior until a reviewed change and reconciliation tests justify altering it.
- Cover rollback, returns, discounts, payment collection and concurrency for affected workflows. Keep IQD/USD handling and cost snapshots explicit; never change financial calculations merely to satisfy a failing test.
- Review Arabic labels, layout direction, numeric formatting and invoice output for UI changes.
- Do not weaken assertions, add unsafe casts, suppress errors or relabel unexecuted checks as passing.

## Pull-request evidence

Include:

1. User-facing purpose and affected UI/API/schema paths.
2. Exact commands, runtime/tool versions and outcomes, including warnings and checks not run.
3. Synthetic reproduction steps and regression tests where behavior changes.
4. Tenant-isolation and financial-impact notes where relevant.
5. Migration compatibility/rollback considerations if a schema change is separately approved.

Historical audit notes are context, not current acceptance evidence. Report suspected vulnerabilities privately as described in [SECURITY.md](SECURITY.md); do not open a public issue containing sensitive details.
