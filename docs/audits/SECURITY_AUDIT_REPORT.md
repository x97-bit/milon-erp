# XState ERP — White-Box Security Audit Report

**Application:** XState ERP (أكس ستيت - نظام إدارة محلات الموبايل)  
**Audit Date:** July 1, 2026  
**Auditor:** Manus AI — Automated Code Review  
**Scope:** Full server-side codebase (`server/`, `drizzle/schema.ts`, `shared/`)  
**Methodology:** White-box static analysis, data-flow tracing, architecture review  
**Codebase Size:** ~3,515 lines (routers.ts) + ~1,200 lines (auxiliary routers) + ~600 lines (middleware)

---

## 1. Executive Summary

XState ERP is a multi-tenant, Arabic-language ERP system for mobile phone retail stores. The application demonstrates a **mature security posture** in many areas — it employs Helmet.js security headers, CSRF double-submit cookies, rate limiting, intrusion detection, session fingerprinting, brute-force account locking, audit logging, and a granular permission system with 32 permission keys.

However, the audit identified **1 Critical**, **4 High**, **3 Medium**, and **2 Low/Informational** vulnerabilities that must be remediated before commercial launch. The most severe finding is a **SQL injection** vulnerability in the product turnover analytics procedure, which could allow a malicious authenticated user to extract or corrupt the entire database. Additionally, multiple **Insecure Direct Object Reference (IDOR)** flaws allow cross-tenant data manipulation, violating the multi-tenant isolation boundary.

### Risk Summary

| Severity | Count | Status |
|----------|-------|--------|
| Critical | 1 | Requires immediate fix |
| High | 4 | Must fix before launch |
| Medium | 3 | Should fix before launch |
| Low / Info | 2 | Acceptable risk with documentation |

**Overall Security Rating:** 6.5 / 10 — Good foundation with critical gaps in data-layer isolation.

---

## 2. Architecture & Design Review

### 2.1 Technology Stack

| Layer | Technology | Security Relevance |
|-------|-----------|-------------------|
| Frontend | React 19 + Tailwind 4 | XSS mitigated by React's default escaping |
| API | tRPC 11 over Express 4 | Type-safe RPC reduces parameter confusion |
| ORM | Drizzle ORM (MySQL/TiDB) | Parameterized queries by default — safe when used correctly |
| Auth | JWT (httpOnly, SameSite=strict cookies) | Strong session management |
| Encryption | AES-256-GCM (PBKDF2 key derivation) | Appropriate for data-at-rest |
| Hosting | Autoscale serverless | Reduces attack surface for infrastructure |

### 2.2 Multi-Tenancy Model

The application uses a **shared-database, shared-schema** multi-tenancy model where each tenant (store) is identified by a `storeId` column present on most tables. Tenant isolation relies entirely on application-layer filtering (`WHERE store_id = ?`). This is the most common approach for SaaS applications but requires **rigorous enforcement** at every data access point — a single missing filter creates a cross-tenant data breach.

The audit found that while most procedures correctly scope queries to `ctx.user.storeId`, several critical mutation procedures in the sales module **omit this check**, creating IDOR vulnerabilities (see findings V-002 through V-004).

### 2.3 Authentication & Authorization Architecture

The authentication system is well-designed with multiple layers:

1. **OAuth (Manus)** — Primary login flow for store owners
2. **Local username/password** — Secondary login for staff users
3. **JWT session cookies** — httpOnly, Secure, SameSite=strict
4. **Permission middleware** — 32 granular permission keys enforced via `requirePermission()`
5. **Role-based access** — `admin` role for super-admin dashboard

The permission system is comprehensive and correctly enforced at the tRPC middleware level, meaning every procedure call passes through authentication and authorization checks before reaching business logic.

### 2.4 Defense-in-Depth Layers

The application implements commendable defense-in-depth:

- **Helmet.js** — CSP, X-Frame-Options, HSTS, etc.
- **Rate limiting** — 200 req/min global, 10 req/15min for auth
- **CSRF** — Double-submit cookie pattern (tRPC exempted due to SameSite=strict)
- **Intrusion Detection** — DDoS pattern detection, credential stuffing detection
- **Account locking** — 5 failed attempts → 30-minute lock
- **Session fingerprinting** — Detects session hijacking via User-Agent changes
- **Audit logging** — Comprehensive event logging for security-relevant actions
- **Input sanitization** — XSS/SQLi pattern detection middleware
- **HPP** — HTTP Parameter Pollution protection

### 2.5 Identified Design Weaknesses

Despite the strong perimeter defenses, the application has a **trust boundary gap** at the data layer. Once a request passes authentication and permission checks, the business logic in `routers.ts` does not consistently verify that the target resource belongs to the authenticated user's store. This creates a pattern where:

> A user with valid credentials and `salesDelete` permission can delete sales from **any store** in the system, not just their own.

This is the most significant architectural concern and affects multiple procedures.

---

## 3. Vulnerability Table

### V-001: SQL Injection in Product Turnover Analytics

| Field | Detail |
|-------|--------|
| **Severity** | **CRITICAL** |
| **Location** | `server/routers.ts`, lines 683–687 |
| **Procedure** | `sales.productTurnover` |
| **CWE** | CWE-89: SQL Injection |
| **CVSS 3.1** | 9.8 (Critical) |

**Description:**  
The `productTurnover` procedure constructs SQL queries using string interpolation with user-supplied input values (`input.dateFrom`, `input.dateTo`, `input.productType`), then passes the resulting string to `sql.raw()`. This bypasses Drizzle ORM's built-in parameterization, allowing an attacker to inject arbitrary SQL.

**Vulnerable Code:**
```typescript
const conditions = [`si.store_id = '${storeId}'`, `si.status != 'returned'`];
if (input?.dateFrom) conditions.push(`s.sale_date >= '${input.dateFrom}'`);
if (input?.dateTo) conditions.push(`s.sale_date <= '${input.dateTo}'`);
if (input?.productType) conditions.push(`si.product_type = '${input.productType}'`);
const whereClause = conditions.join(" AND ");
// ... later used in sql.raw(`SELECT ... WHERE ${whereClause} ...`)
```

**Exploitation Scenario:**  
An authenticated user with `reportsView` permission sends a request with:
```
dateFrom: "2024-01-01' UNION SELECT password, username, email, '1', '1', '1', '1' FROM users -- "
```
This would extract all user credentials from the database. More destructive payloads could `DROP TABLE` or exfiltrate the entire database.

**Recommendation:**  
Replace string interpolation with Drizzle's parameterized query builder:

```typescript
// SAFE: Use Drizzle's query builder with proper parameterization
const conditions = [
  eq(schema.saleItems.storeId, storeId),
  ne(schema.saleItems.status, 'returned')
];
if (input?.dateFrom) conditions.push(gte(schema.sales.saleDate, input.dateFrom));
if (input?.dateTo) conditions.push(lte(schema.sales.saleDate, input.dateTo));
if (input?.productType) conditions.push(eq(schema.saleItems.productType, input.productType));

// Use Drizzle's built-in query builder instead of sql.raw()
const topSellers = await db.select({
  productName: schema.saleItems.name,
  productType: schema.saleItems.productType,
  totalQuantitySold: sql<number>`SUM(${schema.saleItems.quantity})`,
  // ...
}).from(schema.saleItems)
  .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
  .where(and(...conditions))
  .groupBy(schema.saleItems.name, schema.saleItems.productType)
  .orderBy(desc(sql`SUM(${schema.saleItems.quantity})`))
  .limit(limit);
```

Additionally, add strict Zod validation on date inputs:
```typescript
dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
productType: z.enum(["phone", "accessory", "spare_part"]).optional(),
```

---

### V-002: IDOR — Cross-Tenant Sale Update

| Field | Detail |
|-------|--------|
| **Severity** | **HIGH** |
| **Location** | `server/routers.ts`, line 421–431 |
| **Procedure** | `sales.update` |
| **CWE** | CWE-639: Authorization Bypass Through User-Controlled Key |
| **CVSS 3.1** | 8.1 (High) |

**Description:**  
The `sales.update` mutation accepts a sale `id` from the user and performs an `UPDATE` without verifying that the sale belongs to `ctx.user.storeId`. Any authenticated user with `salesEdit` permission can modify sales records belonging to other stores.

**Vulnerable Code:**
```typescript
update: protectedProcedure.use(requirePermission("salesEdit")).input(updateSaleSchema).mutation(async ({ input, ctx }) => {
  const { id, warrantyPeriod, warrantyDays, ...data } = input;
  // ❌ No storeId verification before update
  await db.update(schema.sales).set(updateData).where(eq(schema.sales.id, id));
```

**Exploitation Scenario:**  
User A (Store "Alpha") discovers or guesses a sale ID from Store "Beta" (IDs may be sequential or predictable nanoid patterns). User A calls `sales.update` with that ID and modifies the sale price, customer name, or other fields. Store Beta's financial records are now corrupted without any trace pointing to Store Alpha.

**Recommendation:**
```typescript
// SAFE: Always include storeId in the WHERE clause
await db.update(schema.sales)
  .set(updateData)
  .where(and(
    eq(schema.sales.id, id),
    eq(schema.sales.storeId, ctx.user.storeId)  // ← Tenant isolation
  ));

// Optionally verify the row was actually updated
const result = await db.update(schema.sales)...;
if (result.rowsAffected === 0) {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'السجل غير موجود' });
}
```

---

### V-003: IDOR — Cross-Tenant Sale Deletion

| Field | Detail |
|-------|--------|
| **Severity** | **HIGH** |
| **Location** | `server/routers.ts`, lines 486–537 |
| **Procedure** | `sales.delete` |
| **CWE** | CWE-639: Authorization Bypass Through User-Controlled Key |
| **CVSS 3.1** | 8.1 (High) |

**Description:**  
The `sales.delete` mutation accepts a sale ID string and deletes it along with all associated `saleItems` without verifying store ownership. This allows any authenticated user with `salesDelete` permission to permanently destroy another store's sales records and corrupt their inventory state (since the procedure also restores inventory items).

**Vulnerable Code:**
```typescript
delete: protectedProcedure.use(requirePermission("salesDelete")).input(z.string()).mutation(async ({ input, ctx }) => {
  const items = await db.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, input));
  // ... restores inventory ...
  await db.delete(schema.saleItems).where(eq(schema.saleItems.saleId, input));
  await db.delete(schema.sales).where(eq(schema.sales.id, input));  // ❌ No storeId check
```

**Exploitation Scenario:**  
A disgruntled employee or competitor who has obtained credentials to any store account can systematically delete all sales records from a target store by iterating over sale IDs. The inventory restoration logic would also incorrectly mark items as "in_stock" in the wrong store's inventory.

**Recommendation:**
```typescript
// SAFE: Verify ownership before deletion
const [sale] = await db.select().from(schema.sales)
  .where(and(eq(schema.sales.id, input), eq(schema.sales.storeId, ctx.user.storeId)))
  .limit(1);

if (!sale) {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
}

// Now safe to proceed with deletion
await db.delete(schema.saleItems).where(eq(schema.saleItems.saleId, input));
await db.delete(schema.sales).where(eq(schema.sales.id, input));
```

---

### V-004: IDOR — Cross-Tenant Sale Item Deletion & Update

| Field | Detail |
|-------|--------|
| **Severity** | **HIGH** |
| **Location** | `server/routers.ts`, lines 540–567 (deleteItem), lines 468–484 (updateItem) |
| **Procedures** | `sales.deleteItem`, `sales.updateItem` |
| **CWE** | CWE-639: Authorization Bypass Through User-Controlled Key |
| **CVSS 3.1** | 7.5 (High) |

**Description:**  
Both `sales.deleteItem` and `sales.updateItem` accept a `saleId` and `itemId` from the user but do not verify that the parent sale belongs to the current user's store. An attacker can delete or modify individual line items from sales belonging to other tenants.

**Exploitation Scenario:**  
An attacker modifies the price of a sale item in another store's records (e.g., changing a $1000 phone sale to $1), corrupting their financial reports and profit calculations.

**Recommendation:**
```typescript
// SAFE: Verify the parent sale belongs to the user's store
const [sale] = await db.select({ id: schema.sales.id })
  .from(schema.sales)
  .where(and(
    eq(schema.sales.id, input.saleId),
    eq(schema.sales.storeId, ctx.user.storeId)
  ))
  .limit(1);

if (!sale) {
  throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
}
// Proceed with item modification...
```

---

### V-005: Race Condition — Spin Wheel Daily Limit Bypass

| Field | Detail |
|-------|--------|
| **Severity** | **HIGH** |
| **Location** | `server/publicGameRouter.ts`, lines 228–244 |
| **Procedure** | `publicGameRouter.spin` |
| **CWE** | CWE-362: Race Condition (TOCTOU) |
| **CVSS 3.1** | 7.1 (High) |

**Description:**  
The spin wheel procedure implements a daily spin limit by first counting existing spins (`SELECT COUNT(*)`) and then inserting a new spin log entry. This check-then-act pattern is not atomic — concurrent requests arriving within milliseconds of each other will all see the same count (e.g., 0) and all proceed to spin, bypassing the daily limit.

**Vulnerable Pattern:**
```typescript
// Step 1: Check count (non-atomic)
const [spinCount] = await db.select({ count: sql<number>`COUNT(*)` })
  .from(spinLog)
  .where(and(...conditions));

if ((spinCount?.count || 0) >= spinLimit) {
  throw new Error("limit reached");
}

// Step 2: Proceed with spin (gap between check and insert)
// ... prize selection ...

// Step 3: Insert log (too late - other concurrent requests already passed the check)
await db.insert(spinLog).values({...});
```

**Exploitation Scenario:**  
A user opens 10 browser tabs simultaneously and clicks "Spin" in all of them within 100ms. All 10 requests pass the count check (seeing count=0) and all 10 spins execute successfully, giving the user 10x the intended daily prizes. This can be automated with a simple script.

**Recommendation:**  
Use a database-level atomic operation with `INSERT ... SELECT` or a `FOR UPDATE` lock:

```typescript
// Option A: Use SELECT ... FOR UPDATE in a transaction
const result = await db.transaction(async (tx) => {
  // Lock the relevant rows to prevent concurrent reads
  const [spinCount] = await tx.execute(sql`
    SELECT COUNT(*) as count FROM spin_log
    WHERE store_id = ${input.storeId}
      AND customer_phone = ${input.phone}
      AND created_at >= ${todayStart}
    FOR UPDATE
  `);

  if ((spinCount?.count || 0) >= spinLimit) {
    throw new Error("limit reached");
  }

  // Insert immediately within the same transaction
  await tx.insert(spinLog).values({...});
  return { success: true };
});

// Option B: Use a unique constraint + INSERT IGNORE
// Add a unique index on (store_id, customer_phone, spin_date, spin_number)
// Then attempt INSERT and catch duplicate key errors
```

---

### V-006: Legacy Plain-Text Password Comparison

| Field | Detail |
|-------|--------|
| **Severity** | **MEDIUM** |
| **Location** | `server/auth.ts`, line 253 |
| **CWE** | CWE-256: Plaintext Storage of a Password |
| **CVSS 3.1** | 5.9 (Medium) |

**Description:**  
The login function contains a fallback path that compares passwords in plain text for "legacy" users whose passwords were stored before hashing was implemented. While the code does hash the password after successful login (migration), the plain-text comparison itself is dangerous — it means some user records in the database still contain unhashed passwords.

**Vulnerable Code:**
```typescript
} else {
  // Plain text comparison (legacy) then migrate
  if (passwordField !== password) {
    // ... fail ...
  }
  // On success, hash and update
}
```

**Risk:**  
If the database is compromised (backup leak, SQL injection via V-001), any legacy accounts with plain-text passwords are immediately exposed without any cracking effort.

**Recommendation:**  
1. Run a one-time migration script to hash all remaining plain-text passwords in the database
2. Remove the plain-text comparison code path entirely
3. Force password reset for any accounts that cannot be migrated

```typescript
// After migration, remove the else branch entirely:
const isValid = await verifyPassword(password, passwordField);
if (!isValid) {
  throw new TRPCError({ code: 'UNAUTHORIZED' });
}
```

---

### V-007: Static Hardcoded Salt for Key Derivation

| Field | Detail |
|-------|--------|
| **Severity** | **MEDIUM** |
| **Location** | `server/utils/encryption.ts`, line 22 |
| **CWE** | CWE-760: Use of a One-Way Hash with a Predictable Salt |
| **CVSS 3.1** | 5.3 (Medium) |

**Description:**  
The PBKDF2 key derivation uses a hardcoded, predictable salt: `"milon-sales-tracker-v1"`. The purpose of a salt is to ensure that even if two systems use the same secret, they derive different keys. A static, publicly visible salt (committed to source code) reduces this protection.

**Impact:**  
If `JWT_SECRET` is weak or reused across environments, an attacker who obtains the source code can precompute the derived encryption key. Combined with a database dump, all encrypted fields (phone numbers, emails) could be decrypted.

**Recommendation:**  
Generate a unique random salt per deployment and store it as an environment variable:

```typescript
const SALT = process.env.ENCRYPTION_SALT || crypto.randomBytes(16).toString('hex');
// On first run, generate and persist the salt
// Alternatively, use a per-record random salt stored alongside the ciphertext
```

Note: Changing the salt will invalidate all existing encrypted data. Plan a migration strategy.

---

### V-008: Weak Fallback in hashValue Function

| Field | Detail |
|-------|--------|
| **Severity** | **MEDIUM** |
| **Location** | `server/utils/encryption.ts`, line 98 |
| **CWE** | CWE-1392: Use of Default Credentials |
| **CVSS 3.1** | 5.0 (Medium) |

**Description:**  
The `hashValue()` function uses `process.env.JWT_SECRET || "default"` as the HMAC key. If `JWT_SECRET` is not set (misconfiguration, missing env var), the function silently falls back to the string `"default"`, making all HMAC outputs predictable and forgeable.

**Vulnerable Code:**
```typescript
export function hashValue(value: string): string {
  const secret = process.env.JWT_SECRET || "default";  // ❌ Dangerous fallback
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}
```

**Recommendation:**  
Fail loudly instead of falling back:

```typescript
export function hashValue(value: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("FATAL: JWT_SECRET environment variable is not set");
  }
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}
```

---

### V-009: superAdminProcedure Role Check Naming Mismatch

| Field | Detail |
|-------|--------|
| **Severity** | **LOW** |
| **Location** | `server/trpc.ts`, line 203 |
| **CWE** | CWE-863: Incorrect Authorization |
| **CVSS 3.1** | 3.1 (Low) |

**Description:**  
The `isSuperAdmin` middleware checks for `ctx.user.role !== "admin"`, but the comment and naming suggest it should check for a "super_admin" or "root" role. In practice, any user with `role === "admin"` gains access to the super-admin dashboard, which provides cross-store data access. If the application later introduces a regular "admin" role distinct from "super_admin", this check would be insufficient.

**Current Behavior:**  
This is currently correct by design — the system only has two roles (`admin` and `user`), and `admin` is the highest privilege level. However, the naming is misleading and could cause confusion during future development.

**Recommendation:**  
Either rename the middleware to `isAdmin` (matching the actual check) or introduce a dedicated `super_admin` role if the business requires distinguishing between store admins and platform super-admins:

```typescript
// Option A: Rename for clarity
const isAdmin = middleware(async ({ ctx, next }) => {
  if (ctx.user.role !== "admin") { ... }
});

// Option B: Introduce proper role hierarchy
const isSuperAdmin = middleware(async ({ ctx, next }) => {
  if (!["super_admin", "root"].includes(ctx.user.role)) { ... }
});
```

---

### V-010: Backup Export Leaks All User Permissions Cross-Tenant

| Field | Detail |
|-------|--------|
| **Severity** | **LOW / INFO** |
| **Location** | `server/routers.ts`, line 3048 |
| **Procedure** | `backup.export` |
| **CWE** | CWE-200: Exposure of Sensitive Information |
| **CVSS 3.1** | 3.5 (Low) |

**Description:**  
The backup export procedure correctly scopes most data to `ctx.user.storeId`, but the `userPermissions` query has **no storeId filter** — it exports the permissions of ALL users across ALL stores:

```typescript
db.select().from(schema.userPermissions),  // ❌ No WHERE clause
```

This is partly because the `userPermissions` table itself has no `storeId` column (permissions are user-scoped, not store-scoped). However, this means a backup export from Store A will contain permission records for users of Store B, C, D, etc.

**Impact:**  
Low — permission records don't contain highly sensitive data (just boolean flags), but they reveal the existence of other users and their access levels.

**Recommendation:**  
Filter permissions by joining with the users table:

```typescript
// Only export permissions for users belonging to this store
const permissionsData = await db.select()
  .from(schema.userPermissions)
  .innerJoin(schema.users, eq(schema.users.openId, schema.userPermissions.userId))
  .where(eq(schema.users.storeId, storeId));
```

---

## 4. Pre-Launch Security Checklist (Top 10 Priority Actions)

| # | Action | Severity | Effort | Finding |
|---|--------|----------|--------|---------|
| 1 | **Fix SQL injection in productTurnover** — Replace `sql.raw()` string interpolation with parameterized Drizzle queries | Critical | 2-3 hours | V-001 |
| 2 | **Add storeId verification to sales.update** — Include `eq(schema.sales.storeId, ctx.user.storeId)` in WHERE clause | High | 30 min | V-002 |
| 3 | **Add storeId verification to sales.delete** — Verify ownership before deleting | High | 30 min | V-003 |
| 4 | **Add storeId verification to sales.deleteItem and sales.updateItem** — Check parent sale ownership | High | 1 hour | V-004 |
| 5 | **Fix spin wheel race condition** — Wrap in transaction with `FOR UPDATE` lock | High | 2 hours | V-005 |
| 6 | **Remove plain-text password fallback** — Run migration to hash all legacy passwords, then remove code path | Medium | 2 hours | V-006 |
| 7 | **Remove "default" fallback in hashValue()** — Throw error if JWT_SECRET is missing | Medium | 15 min | V-008 |
| 8 | **Add strict Zod regex validation** on all date string inputs (`/^\d{4}-\d{2}-\d{2}$/`) across all procedures | Medium | 1 hour | V-001 |
| 9 | **Scope backup export permissions query** to current store's users only | Low | 30 min | V-010 |
| 10 | **Audit all remaining procedures** in `routers.ts` for missing storeId checks (grep for `.where(eq(schema.*.id, ` without accompanying storeId condition) | Preventive | 3 hours | — |

---

## 5. Positive Security Findings

The following security controls are correctly implemented and deserve recognition:

| Control | Implementation | Assessment |
|---------|---------------|------------|
| Security Headers | Helmet.js with strict CSP, X-Frame-Options, HSTS | Excellent |
| Rate Limiting | Global (200/min) + Auth-specific (10/15min) | Good |
| Session Management | httpOnly + Secure + SameSite=strict JWT cookies | Excellent |
| Brute-Force Protection | Account locking after 5 failures (30min) | Good |
| CSRF Protection | Double-submit cookie + SameSite=strict | Excellent |
| Intrusion Detection | DDoS detection, credential stuffing detection | Good |
| Audit Logging | Comprehensive event logging with IP/UA | Excellent |
| Permission System | 32 granular keys, middleware-enforced | Excellent |
| Input Validation | Zod schemas on all tRPC inputs | Good |
| Encryption at Rest | AES-256-GCM with PBKDF2 key derivation | Good (salt issue noted) |
| File Upload | Type whitelist, size limit, authenticated | Good |
| Error Handling | Graceful shutdown, uncaught exception logging | Good |
| HPP Protection | express-hpp middleware | Good |
| Request Timeout | 30-second timeout on all requests | Good |

---

## 6. Files Reviewed

| File | Lines | Status |
|------|-------|--------|
| `server/routers.ts` | 3,515 | Reviewed — vulnerabilities found |
| `server/publicGameRouter.ts` | ~350 | Reviewed — vulnerability found |
| `server/auth.ts` | ~300 | Reviewed — vulnerability found |
| `server/utils/encryption.ts` | ~130 | Reviewed — vulnerabilities found |
| `server/trpc.ts` | ~225 | Reviewed — naming issue found |
| `server/index.ts` | ~320 | Reviewed — clean |
| `server/accessoriesRouter.ts` | ~350 | Reviewed — properly scoped |
| `server/accountingRouter.ts` | ~400 | Reviewed — properly scoped |
| `server/debtRouter.ts` | ~270 | Reviewed — properly scoped |
| `server/installmentRouter.ts` | ~300 | Reviewed — properly scoped |
| `server/loyaltyRouter.ts` | ~400 | Reviewed — properly scoped |
| `server/superAdminRouter.ts` | ~200 | Reviewed — clean (intentionally cross-store) |
| `server/middleware/csrf.ts` | ~130 | Reviewed — clean |
| `server/middleware/security.ts` | ~150 | Reviewed — clean |
| `server/middleware/intrusionDetection.ts` | ~200 | Reviewed — clean |
| `server/middleware/sessionSecurity.ts` | ~100 | Reviewed — clean |
| `server/middleware/performance.ts` | ~100 | Reviewed — clean |
| `server/permissionMiddleware.ts` | ~50 | Reviewed — clean |
| `drizzle/schema.ts` | ~400 | Reviewed — design note (V-010) |

### Files NOT Reviewed (Out of Scope)

| File/Directory | Reason |
|----------------|--------|
| `server/_core/*` | Framework-level plumbing (Manus platform) — not modifiable |
| `client/src/**` | Frontend-only; XSS mitigated by React; no server-side impact |
| `node_modules/` | Third-party dependencies (separate supply chain audit recommended) |
| `drizzle/migrations/` | Generated files |

---

## 7. Recommendations for Future Development

1. **Implement a tenant-scoping middleware** — Create a reusable Drizzle helper or tRPC middleware that automatically injects `storeId` into all queries, making it impossible to forget:
   ```typescript
   function scopedQuery<T>(table: T, ctx: Context) {
     return db.select().from(table).where(eq(table.storeId, ctx.user.storeId));
   }
   ```

2. **Add integration tests for tenant isolation** — Write tests that attempt cross-tenant access and verify 404/403 responses.

3. **Consider Row-Level Security (RLS)** — If migrating to PostgreSQL in the future, database-level RLS provides defense-in-depth against application-layer bugs.

4. **Dependency audit** — Run `pnpm audit` regularly and integrate into CI/CD pipeline.

5. **Penetration testing** — After fixing the identified vulnerabilities, commission a black-box penetration test to validate the fixes and discover any issues missed by static analysis.

---

## 8. Conclusion

XState ERP demonstrates strong security awareness with its comprehensive middleware stack, audit logging, and permission system. The critical and high-severity findings are concentrated in the data access layer of the sales module, where tenant isolation is not consistently enforced. These issues are straightforward to fix (adding `storeId` conditions to WHERE clauses) and should be prioritized before any commercial deployment.

The SQL injection vulnerability (V-001) is the most urgent finding and should be patched immediately, as it could allow complete database compromise by any authenticated user with report access.

After addressing the top 5 items in the pre-launch checklist, the application's security posture would improve significantly to an estimated **8.5/10**, suitable for commercial deployment with ongoing monitoring.

---

*End of Report*
