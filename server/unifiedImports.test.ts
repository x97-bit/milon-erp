import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { drizzle } from "drizzle-orm/mysql-proxy";

// The proxy compiles and executes genuine Drizzle queries against synthetic rows.
// Never import a connection, pool, auth provider, backup implementation or server.
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema") }));
vi.mock("./customerWorkflow", () => ({ customerWorkflowEnabled: () => true }));

import { assertSupplierIdentityAvailable } from "./supplierIdentityGuard";
import { assertDeliveryDistinct } from "./unifiedDeliveryGuard";
import { requireDirectoryDecision, reviewDirectoryIdentity } from "./customerIdentityGuard";
import { createDirectoryCustomer } from "./customerDirectoryService";

const source = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
type Company = { id: string; storeId: string; name: string; phone: string | null };
type Query = { sql: string; params: unknown[] };
const oldCompany: Company = { id: "old", storeId: "store-a", name: "أَحـمد   عَلَى", phone: "+964 770 123 4567" };

function companies(table: "suppliers" | "delivery_companies", records: Company[], failPage = false) {
  const queries: Query[] = [];
  const executor = drizzle(async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("from `stores`")) return { rows: [["store-a"]] };
    expect(sql).toContain(`from \`${table}\``);
    expect(sql).toMatch(/for update$/);
    const store = params[0];
    const cursor = sql.includes(`\`${table}\`.\`id\` > ?`) ? params[1] : undefined;
    if (cursor !== undefined && failPage) throw new Error("Synthetic lookup failure");
    const limit = Number(params[params.length - 1]);
    const rows = records.filter(row => row.storeId === store && (cursor === undefined || row.id > String(cursor)))
      .sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit);
    return { rows: rows.map(row => table === "suppliers"
      ? [row.id, row.storeId, row.name, row.phone] : [row.id, row.name, row.phone]) };
  });
  return { executor, queries };
}
function directory(rows: Array<{ id: string; publicCode: string; name: string; phone: string | null }>) {
  const queries: Query[] = [];
  const executor = drizzle(async (sql, params) => {
    queries.push({ sql, params });
    expect(sql).toContain("from `store_customers`");
    return { rows: rows.map(row => [row.id, row.publicCode, row.name, row.phone]) };
  });
  return { executor, queries };
}
const profile = { id: "profile-a", publicCode: "C-12345-ABCDE", name: "احمد علي", phone: "07701234567" };
const identity = { name: "أَحـمد عَلَى", phone: "+9647701234567", scope: "sale" as const };

describe("active import-path audit (historical restores deliberately excluded)", () => {
  it("registers normal directory, supplier and delivery APIs, not the unreferenced legacy supplier writer", () => {
    const root = source("./routers.ts");
    expect(root).toContain("customerDirectory: customerDirectoryRouter");
    expect(root).toContain("suppliers: suppliersListRouter");
    expect(root).toContain("delivery: deliveryRouter");
    expect(root).not.toContain("modules/suppliers");
    const runtime = source("./index.ts");
    expect(runtime).toContain('import { appRouter } from "./routers"');
    const files = readdirSync(new URL("./", import.meta.url)).filter(file => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".integration.ts"));
    for (const file of files) {
      const text = source(`./${file}`);
      expect(text, file).not.toMatch(/(?:from\s*|import\s*\(\s*)["'][^"']*modules\/suppliers\/service/);
      // A new independent importer must receive an explicit identity/permission audit.
      if (file.endsWith("Router.ts") && file !== "backupRouter.ts") {
        expect(text, file).not.toMatch(/^\s*(?:import|importCustomers|importSuppliers|importCompanies|importDeliveryCompanies)\s*:\s*/m);
      }
    }
  });

  it("keeps genuine user-facing creation actions on the audited tRPC APIs", () => {
    expect(source("../client/src/pages/SupplierPurchases.tsx")).toContain("trpc.suppliers.create.useMutation");
    expect(source("../client/src/pages/Delivery.tsx")).toContain("trpc.delivery.createCompany.useMutation");
    expect(source("../client/src/components/SalesForm.tsx")).toContain("trpc.delivery.createCompany.useMutation");
    const editor = source("../client/src/components/statements/PartyEditor.tsx");
    expect(editor).toContain("trpc.customerDirectory.create.useMutation");
    expect(editor).toContain("trpc.suppliers.create.useMutation");
  });

  it("keeps supplier create permission, tenant source, guard and insert in the same transaction", () => {
    const text = source("./supplierRouter.ts").split("  update:")[0];
    expect(text).toMatch(/create: protectedProcedure\.use\(requirePermission\("suppliersManage"\)\)/);
    expect(text).toMatch(/await db\.transaction\(async \(tx\) => \{\s*await assertSupplierIdentityAvailable\(tx, ctx\.user\.storeId, input\);\s*await tx\.insert\(schema\.suppliers\)/);
    expect(text).toContain("storeId: ctx.user.storeId");
  });

  it("keeps local unified delivery creation guarded before insert, retaining its sales permission", () => {
    const text = source("./deliveryRouter.ts").split("  updateCompany:")[0];
    expect(text).toMatch(/createCompany: protectedProcedure\.use\(requirePermission\("salesAdd"\)\)/);
    expect(text).toMatch(/if \(isUnifiedOn\(company\.storeId, "delivery-check"\)\) \{\s*await db\.transaction\(async tx => \{\s*await assertDeliveryDistinct\(tx, company\.storeId, input\);\s*await tx\.insert\(schema\.deliveryCompanies\)/);
    expect(text).toContain("storeId: ctx.user.storeId");
  });

  it("keeps directory create scope authorization and active-store resolution before the shared writer", () => {
    const text = source("./customerDirectoryRouter.ts");
    const create = text.slice(text.indexOf("  create:"), text.indexOf("  detail:"));
    expect(create).toContain("create: directoryProcedure.input(customerDirectoryCreateSchema)");
    expect(create).toContain("await authorizeScope(ctx, input.scope)");
    expect(create).toContain("createDirectoryCustomer(db, await activeStoreId(ctx), input, ctx.user.userId, Boolean(rights?.manage && rights.phone))");
    expect(create.indexOf("await authorizeScope")).toBeLessThan(create.indexOf("createDirectoryCustomer("));
    expect(text).toContain("if (!customerDirectoryWritesEnabled()) throw new TRPCError");
  });
});

describe("genuine supplier and delivery guard behavior, synthetic SQL executor only", () => {
  it("rejects canonical supplier name-plus-phone duplicates without modifying historical rows", async () => {
    const rows = [oldCompany];
    const before = structuredClone(rows);
    const f = companies("suppliers", rows);
    await expect(assertSupplierIdentityAvailable(f.executor, "store-a", identity)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(rows).toEqual(before);
    expect(f.queries).toHaveLength(2);
    expect(f.queries[0].sql).toContain("from `stores`");
    expect(f.queries.every(query => query.sql.endsWith("for update"))).toBe(true);
    expect(f.queries[1].params).toEqual(["store-a", 250]);
  });

  it("does not invent stronger supplier identity rules: a shared name alone remains allowed", async () => {
    const f = companies("suppliers", [oldCompany]);
    await expect(assertSupplierIdentityAvailable(f.executor, "store-a", { name: identity.name, phone: "07709999999" })).resolves.toBeUndefined();
  });

  it("does not compare another tenant's supplier or delivery company", async () => {
    const other = { ...oldCompany, storeId: "store-b" };
    const supplier = companies("suppliers", [other]);
    const delivery = companies("delivery_companies", [other]);
    await expect(assertSupplierIdentityAvailable(supplier.executor, "store-a", identity)).resolves.toBeUndefined();
    await expect(assertDeliveryDistinct(delivery.executor, "store-a", identity)).resolves.toBeUndefined();
    expect(supplier.queries[1].params).toEqual(["store-a", 250]);
    expect(delivery.queries[1].params).toEqual(["store-a", 250]);
  });

  it.each([{ name: identity.name, phone: "07709999999" }, { name: "شركة أخرى", phone: identity.phone }])("delivery rejects either canonical identity collision: %j", async input => {
    const f = companies("delivery_companies", [oldCompany]);
    await expect(assertDeliveryDistinct(f.executor, "store-a", input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.queries[0].sql).toContain("from `stores`");
    expect(f.queries.every(query => query.sql.endsWith("for update"))).toBe(true);
  });

  it("finds a delivery duplicate beyond the first 500 rows using bounded tenant keyset reads", async () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({ id: `a-${String(i).padStart(4, "0")}`, storeId: "store-a", name: `Company ${i}`, phone: null }));
    const f = companies("delivery_companies", [...rows, { ...oldCompany, id: "z-duplicate" }]);
    await expect(assertDeliveryDistinct(f.executor, "store-a", identity)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.queries.slice(1).map(query => query.params)).toEqual([["store-a", 250], ["store-a", "a-0249", 250], ["store-a", "a-0499", 250]]);
    expect(f.queries[2].sql).toContain("`delivery_companies`.`id` > ?");
  });

  it.each(["suppliers", "delivery_companies"] as const)("fails closed on a subsequent %s identity page failure", async table => {
    const rows = Array.from({ length: 250 }, (_, i) => ({ id: `a-${String(i).padStart(4, "0")}`, storeId: "store-a", name: `Company ${i}`, phone: null }));
    const f = companies(table, rows, true);
    const result = table === "suppliers" ? assertSupplierIdentityAvailable(f.executor, "store-a", identity) : assertDeliveryDistinct(f.executor, "store-a", identity);
    await expect(result).rejects.toThrow();
    expect(f.queries).toHaveLength(3);
  });
});

describe("genuine directory identity decisions, no database connection", () => {
  it("requires an explicit review for matches and binds the review to actor, store and scope", async () => {
    const f = directory([profile]);
    await expect(requireDirectoryDecision(f.executor, "store-a", "operator-a", identity)).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "IDENTITY_REVIEW_REQUIRED" });
    const review = await reviewDirectoryIdentity(f.executor, "store-a", "operator-a", identity);
    const acknowledged = { ...identity, identityReviewVersion: review.version };
    await expect(requireDirectoryDecision(f.executor, "store-a", "operator-a", acknowledged)).resolves.toEqual({ identityReviewVersion: review.version, candidateIds: [profile.id] });
    for (const [store, actor, scope] of [["store-a", "operator-b", "sale"], ["store-b", "operator-a", "sale"], ["store-a", "operator-a", "debt"]] as const) {
      await expect(requireDirectoryDecision(f.executor, store, actor, { ...acknowledged, scope })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    }
    expect(f.queries[0].params).toEqual(["store-a", "احمد علي", 51]);
    expect(f.queries[1].params).toEqual(["store-a", "07701234567", 51]);
    expect(f.queries[0].sql).toMatch(/for update$/);
    expect(review.items[0]).toEqual({ id: profile.id, publicCode: profile.publicCode, name: profile.name, last4: "4567" });
  });

  it("rejects a stale review when matching profiles change, including internal unacknowledged creates", async () => {
    const initial = directory([profile]);
    const review = await reviewDirectoryIdentity(initial.executor, "store-a", "operator-a", identity);
    const changed = directory([{ ...profile, name: "Changed display" }]);
    await expect(requireDirectoryDecision(changed.executor, "store-a", "operator-a", { ...identity, identityReviewVersion: review.version })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(requireDirectoryDecision(initial.executor, "store-a", undefined, { ...identity, identityReviewVersion: review.version })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(requireDirectoryDecision(directory([]).executor, "store-a", undefined, identity)).resolves.toBeNull();
  });

  it("the actual directory writer checks replay then locked identity review, refusing a fresh duplicate before insert", async () => {
    const queries: Query[] = [];
    const executor = drizzle(async (sql, params) => {
      queries.push({ sql, params });
      expect(sql).toMatch(/^select /);
      expect(sql).toMatch(/for update$/);
      if (sql.includes("from `stores`")) return { rows: [["store-a"]] };
      if (sql.includes("`request_key_hash`")) return { rows: [] };
      return { rows: [[profile.id, profile.publicCode, profile.name, profile.phone]] };
    });
    type Database = Parameters<typeof createDirectoryCustomer>[0];
    const transaction = vi.fn(async (action: (tx: typeof executor) => Promise<unknown>) => action(executor));
    const database = { select: executor.select.bind(executor), transaction } as unknown as Database;
    await expect(createDirectoryCustomer(database, "store-a", { ...identity, requestId: "fresh-request" }, "operator-a"))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "IDENTITY_REVIEW_REQUIRED" });
    expect(transaction).toHaveBeenCalledOnce();
    expect(queries).toHaveLength(4);
    expect(queries[0].sql).toContain("from `stores`");
    expect(queries[1].sql).toContain("`request_key_hash`");
    expect(queries[2].params).toEqual(["store-a", "احمد علي", 51]);
    expect(queries[3].params).toEqual(["store-a", "07701234567", 51]);
  });

  it("the actual directory writer locks the active parent and refuses creation after parent disappearance", async () => {
    const queries: Query[] = [];
    const executor = drizzle(async (sql, params) => { queries.push({ sql, params }); return { rows: [] }; });
    // Proxy transactions are unsupported; this wrapper invokes the real writer's
    // callback with the SQL-only executor. The parent failure occurs before writes.
    type Database = Parameters<typeof createDirectoryCustomer>[0];
    const transaction = vi.fn(async (action: (tx: typeof executor) => Promise<unknown>) => action(executor));
    const database = { select: executor.select.bind(executor), transaction } as unknown as Database;
    await expect(createDirectoryCustomer(database, "missing-store", { name: "Fixture", requestId: "request-parent" }, "operator-a")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(transaction).toHaveBeenCalledOnce();
    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toMatch(/from `stores`.*`stores`.`is_active` = \?.*for update$/);
    expect(queries[0].params).toEqual(["missing-store", true, 1]);
  });
});
