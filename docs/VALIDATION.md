# Validation evidence and testing boundaries

[Overview](../README.md) · [Setup](LOCAL_DEVELOPMENT.md) · [Architecture](ARCHITECTURE.md) · [العربية](../README.ar.md)

## Recorded snapshot

**Date:** 2026-09-25. **Application-source baseline:** `4f3b53c2e9dbbdf0a28902ad2b67ba727b8ef005`.

Environment: Linux, Node.js **22.13.0**, locked dependency installation using **pnpm 10.4.1**. Installation and each substantial check ran through a shared two-slot runner with a sanitized environment and a **180-second per-check cap**. No `.env`, database/service credentials, application server or live integration was used. No dependency or lockfile changes were required.

| Check                                                              | Result                          | Interpretation                                                                                                                          |
| ------------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Initial `corepack pnpm install --frozen-lockfile --ignore-scripts` | Failed                          | Corepack bootstrap reported `Cannot find matching keyid`; project dependency resolution had not run                                     |
| Same-version fallback installation                                 | Passed                          | `npm exec --yes --package=pnpm@10.4.1 -- pnpm install --frozen-lockfile --ignore-scripts`; lockfile honored; lifecycle scripts disabled |
| `pnpm check`                                                       | Passed                          | `tsc --noEmit`; `tsconfig.json` excludes test files                                                                                     |
| `pnpm build`                                                       | Passed with warnings            | Vite browser build and esbuild backend bundle both completed; does not start the server                                                 |
| Service-free Vitest selection below                                | **20 files / 254 tests passed** | Four service-dependent files were excluded before execution for safety                                                                  |
| Bare `pnpm test` / full suite                                      | **Not run**                     | Contains database mutation and live Redis tests                                                                                         |
| Browser workflow / API smoke test                                  | **Not run**                     | No authorized local database/bootstrap was provisioned                                                                                  |
| Clean-database migrations / seeds / maintenance utilities          | **Not run**                     | State-changing operations outside this review                                                                                           |
| Electron build/run / Windows package                               | **Not run**                     | Lifecycle scripts disabled; packaging prerequisites not established                                                                     |
| Live storage, notifications, analytics, scheduling                 | **Not run**                     | No service credentials, deployment or external integration actions                                                                      |

The typecheck, build and selected tests used the pinned-tool fallback prefix `npm exec --offline --yes --package=pnpm@10.4.1 --` after installation. Logs are retained privately with the implementation report, not published as customer-facing artifacts.

## Reproduce the service-free selection

First follow [the clean-environment installation steps](LOCAL_DEVELOPMENT.md). With no `.env` or inherited service credentials, run:

```bash
pnpm exec vitest run --maxWorkers=2 --minWorkers=1 \
  --exclude server/accessories.test.ts \
  --exclude server/accounting.test.ts \
  --exclude server/inventory-maintenance.test.ts \
  --exclude server/redis-connection.test.ts
```

This command does not modify Vitest's default configuration, weaken assertions or claim the full suite passed. The files were reviewed for imports and service side effects before selection. If new tests are added, **review them again** before treating this negative selection as service-free.

### Why those four files were not run

| File                                                                     | Service dependency and side effects                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [accessories.test.ts](../server/accessories.test.ts)                     | Imports the real database; creates, modifies and deletes test records           |
| [accounting.test.ts](../server/accounting.test.ts)                       | Imports the real database; inserts financial fixtures and performs cleanup      |
| [inventory-maintenance.test.ts](../server/inventory-maintenance.test.ts) | Imports the real database; mutates inventory/maintenance fixtures and cleans up |
| [redis-connection.test.ts](../server/redis-connection.test.ts)           | Connects to Redis using `REDIS_URL` and exercises Redis operations              |

Before running the full suite, a maintainer must establish disposable services, reviewed migrations, fixture ownership and cleanup boundaries. A database used by any real store is not an acceptable test target.

## What the passing tests actually cover

- [Schemas/security helpers](../server/security.test.ts) and [hardening cases](../server/security-hardening.test.ts) include real sanitizer calls alongside local simulations.
- [Audit middleware](../server/middleware/auditTrail.test.ts) and [rate-limit middleware](../server/middleware/trpcRateLimit.test.ts) exercise middleware with mocked dependencies.
- [Scheduled backup tests](../server/scheduledBackup.test.ts) mock both the database and `fetch`. Messages such as “Uploaded to S3” are **mocked test output**, not an actual upload or backup execution. Expected error logs also appear in passing failure-path tests.
- [Financial consistency](../server/financial-reports-consistency.test.ts) reads source text and checks selected patterns. It does not execute report queries against a database.
- [Multi-tenant tests](../server/multi-tenant-security.test.ts) include password-library checks and simulated store comparisons, not complete cross-store API tests.
- Other selected files cover local calculations, data-shape examples, permissions simulations, product flows and favicon assets. They are not a browser end-to-end suite.

**A green selected run is evidence of these checks only.** It cannot establish tenant isolation, financial reconciliation, concurrency correctness, migration safety, vulnerability absence or production capacity.

## Build warnings retained for follow-up

- `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID` are unset in the clean build. `client/index.html` references them, and its analytics script produces a bundling warning. An empty value is not a documented opt-out mechanism.
- The export-library chunk exceeds the configured 600 kB warning threshold. The build completed; no threshold was raised and no functionality was removed to hide the warning.

These are follow-up items, not hidden test failures and not a reason to silently change analytics behavior or dependency versions during documentation work.

## Next evidence to collect

1. Reproducible clean-database initialization and synthetic fixtures, with isolation from all production services.
2. Actual router tests for cross-store foreign IDs, employee permissions and subscription boundaries.
3. Transaction rollback, concurrent invoice/stock operations, and reconciliation after post-commit side-effect failure.
4. Synthetic cash/credit/installment/delivery examples that reconcile across source records, cash, journal and reports.
5. Arabic RTL browser acceptance and accessibility checks; independent desktop validation if packaging is pursued.

## خلاصة النتائج بالعربية

نجح التثبيت المقفل بعد معالجة مشكلة بدء Corepack باستخدام إصدار pnpm نفسه، ونجح فحص الأنواع والبناء. نجح **254 اختبارًا في 20 ملفًا** ضمن اختيار لا يحتاج قاعدة بيانات أو Redis. **أربعة ملفات تكامل لم تُشغّل** لأنها تتصل بخدمات وبعضها يغيّر البيانات؛ لذلك لا تُوصف مجموعة الاختبارات الكاملة بأنها ناجحة.

تحذيرات التحليلات وحجم الحزمة بقيت ظاهرة. رسائل رفع النسخ الاحتياطية داخل الاختبارات صادرة عن محاكاة للاتصال وليست عمليات رفع فعلية. لم تُشغّل الواجهة أو API أو الترحيلات أو النسخة المكتبية، ولم يُستخدم أي حساب أو سجل إنتاجي.
