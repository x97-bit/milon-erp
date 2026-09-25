# Architecture: follow the running imports

[Overview](../README.md) · [العربية](../README.ar.md) · [Product walkthrough](PORTFOLIO.md) · [Setup](LOCAL_DEVELOPMENT.md)

This is a source map of the current application, not a deployment diagram or a claim about a live database. The authoritative starting points are [Express startup](../server/index.ts), [router composition](../server/routers.ts) and [the current schema](../drizzle/schema.ts).

## 1. Request flow

```text
Arabic RTL pages and forms (client/src/App.tsx)
    |
    | typed tRPC client + TanStack Query + SuperJSON
    | HTTP-only session cookie; /api/trpc requests
    v
Express middleware (server/index.ts)
    |
    | context from extractAuthFromRequest
    v
tRPC procedures (server/trpc.ts)
    | public / protected / store-admin / platform-admin
    | subscription checks on protected store workflows
    v
Domain routers (server/*Router.ts)
    | Zod input schemas + per-operation permissions where attached
    | explicit storeId filters + transactions where implemented
    v
Drizzle + mysql2 (server/db.ts) ----> MySQL-compatible database
    |
    +---- query cache ----> Redis / process-local fallback
```

The client [RPC setup](../client/src/main.tsx) uses a same-origin HTTP link, includes cookies and sends a CSRF header. [Client route guards](../client/src/components/ProtectedRoute.tsx) control navigation; they do not replace server-side authorization.

In development, [Vite](../vite.config.ts) serves the client on port 3000 and starts `server/index.ts` through `npx tsx` on port 3001, proxying `/api/` requests. Production builds emit browser assets under `dist/public` and an ESM backend bundle at `dist/index.js`; the backend keeps npm packages external. Build success therefore does not prove that runtime dependencies, database schema or integrations are configured.

## 2. Identity and store boundaries

The active login implementation in [usersRouter.ts](../server/usersRouter.ts) and [auth.ts](../server/auth.ts) uses username/password verification, bcrypt and JWT sessions. The payload carries `userId`, `storeId`, role and name. OAuth fields in [the environment helper](../server/_core/env.ts) are not evidence that OAuth drives this login flow.

| Role          | Current meaning                                                                          |
| ------------- | ---------------------------------------------------------------------------------------- |
| `admin`       | Platform-level administration, including multiple stores                                 |
| `store_admin` | Store administration within the current store context                                    |
| `user`        | Employee access checked against permission fields                                        |
| `root`        | Legacy value accepted by some store-admin/permission guards; not the platform-admin role |

[Procedure guards](../server/trpc.ts) and [permission middleware](../server/permissionMiddleware.ts) are distinct layers. Subscription checks apply to protected store procedures, with explicit exceptions in the implementation; platform admins are exempt. Permission fields distinguish operations such as `salesView`, `salesAdd`, `salesEdit` and `salesDelete`.

**Important:** passing a guard does not automatically scope a SQL query. The active routers must validate both the current store and ownership of referenced records. For example, the sale list filters on the session's `storeId`, while parts of sale creation fetch/update inventory by ID. Complete cross-store input validation needs a dedicated review and integration tests; the current test names alone do not establish it. Do not describe the unused RLS helpers as database-enforced row-level security.

## 3. Core data relationships

The table names below express application relationships, **not confirmed foreign-key constraints**:

```text
stores -> users / subscriptions / store-owned operational rows
suppliers -> supplier_purchases -> inventory
supplier_purchases -> maintenance -> maintenance_parts -> inventory
sales -> sale_items -> inventory
sales -> debts -> debt_transactions / debt_payments
sales -> installments -> installment_payments
sales -> delivery_transactions -> delivery_companies
sales / expenses / collections -> cash_transactions / journal_entries
sales -> returns / exchanges / warranties
```

- **Serialized vs. quantity stock:** phones are individual inventory entries with IMEI and quantity one; other product types use quantities. `inventory.create` checks duplicate in-stock IMEI within a store. That application check is not a database uniqueness or concurrency guarantee.
- **Cost provenance:** inventory carries purchase, parts, labor and total-cost fields. Sale items snapshot purchase cost for reporting. Supplier purchase/payment records retain currency and exchange-rate context.
- **Maintenance:** the inventory availability query excludes purchases in unfinished maintenance. Some historical inventory notes use different status names; follow the active routers rather than copying their pseudo-SQL.
- **Legacy coexistence:** both unified inventory/sales tables and accessory-specific tables remain. Financial reports explicitly reference multiple sources; treating one subsystem as fully retired would be inaccurate.
- **Constraints:** `drizzle/schema.ts` defines keys, indexes and selected unique fields, but no `.references()` relationships. This review found no SQL `FOREIGN KEY` declarations in the checked-in migrations. A deployed database may differ; it was not inspected.

## 4. Sale creation: the real transaction boundary

Follow `sales.create` in [salesRouter.ts](../server/salesRouter.ts):

1. Validate the request with [createSaleSchema](../server/schemas.ts), require sale-add permission and attach audit middleware.
2. Calculate invoice totals, then enter `db.transaction`.
3. Allocate an invoice number, insert the sale and item rows, and update stock.
4. Depending on sale type, create/update the linked debt ledger, installment record/down payment, or delivery balance and transaction.
5. Commit the core transaction.
6. Run loyalty, warranty creation, low-stock notifications and cash/journal integration as subsequent work with separate failure handling.

This is a meaningful transactional core, **not an all-or-nothing guarantee across every subsystem**. A later cash/journal or warranty error does not roll back the committed sale. The invoice-number allocation and stock updates also warrant concurrent-write integration tests; this review did not validate those conditions.

## 5. Accounting and operational reporting

[Accounting](../server/accountingRouter.ts) includes expenses and overview, daily/period, P&L, cash-flow and receivables queries. Reports reference sale-item cost snapshots, returns, accessory sales and external maintenance. [Cash-register logic](../server/cashRegisterRouter.ts) provides register sessions, transactions, journal entries and statements.

The cash-flow report can use journal data or a direct-source fallback. Those paths and post-commit journal writes make **reconciliation** an important acceptance test. The source-consistency test checks selected code patterns; it does not establish numerical correctness for a live ledger, accounting-standard compliance or a complete double-entry system.

## 6. Infrastructure: present, optional, and not wired

| Component                          | What the source establishes                                                                         | What is not established                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Redis                              | `server/db.ts` initializes a hybrid cache; Redis defaults to localhost and a memory fallback exists | Guaranteed Redis-free startup, cluster consistency or measured capacity                         |
| Forge-backed storage/notifications | Optional server-side URL/key consumers and storage proxy routes exist                               | Publicly usable storage, configured credentials or successful live calls                        |
| Scheduled handlers                 | Express mounts backup, warranty, subscription and notification callback routes                      | A registered schedule or active external scheduler; comments are not execution evidence         |
| BullMQ                             | Queue and worker helpers exist in `server/infrastructure/bullmq.ts`                                 | Those workers being started by `server/index.ts`                                                |
| Service extraction                 | `server/modules/` holds services and an alternative sales router                                    | That all active routers delegate to this layer; the root router imports `server/salesRouter.ts` |
| Electron                           | Desktop shell and Windows builder targets exist                                                     | A verified packaged release or fully offline business workflows                                 |

No scheduler, worker, cloud service or deployment was enabled during this review.

## 7. Review priorities

1. Establish a reproducible disposable-database bootstrap and real API fixtures.
2. Test cross-store references and role/subscription boundaries through the actual routers.
3. Reconcile sales, collections, cash and journal side effects under partial failure.
4. Validate concurrent stock allocation and invoice numbering.
5. Consolidate active versus parallel service implementations after behavior is covered.
6. Review migration/schema drift, tracked data fixtures and desktop packaging separately.

See [Validation](VALIDATION.md) for what was actually executed. Existing [audit records](audits/) and [historical notes](history/) remain available as context, not as a current certification.

## خلاصة عربية

المسار الفعلي يبدأ من صفحات React، ثم عميل tRPC، ثم Express وحواجز الجلسة والاشتراك والصلاحيات، وصولًا إلى مسارات الوحدات وDrizzle. عزل المتاجر مسؤولية كل استعلام والتحقق من ملكية السجلات المرتبطة، وليس خاصية تلقائية لمجرد وجود `storeId`.

المعاملة في إنشاء البيع تشمل السجلات الأساسية وتحديث المخزون والربط بالدين أو القسط أو التوصيل. أما الولاء والضمان والإشعارات والصندوق واليومية فتنفذ بعدها، وقد تحتاج معالجة أو مطابقة عند فشلها. بعض ملفات الخدمات والبنية المساندة موجودة دون ربط كامل بمسار التشغيل الحالي؛ لذلك يجب تتبع الاستيرادات الفعلية قبل تقديم أي ادعاء عن الأمان أو قابلية التوسع أو اكتمال المحاسبة.
