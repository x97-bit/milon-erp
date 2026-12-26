import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
const h = vi.hoisted(() => ({ select: vi.fn(), execute: vi.fn(), transaction: vi.fn(), tables: [] as string[], deny: false, foreign: false, controls: [] as any[] }));
vi.mock("./db", async () => ({ db: { select: h.select, execute: h.execute, transaction: h.transaction }, schema: await import("../drizzle/schema"), queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 } }));
vi.mock("./permissionMiddleware", async () => { const { middleware } = await import("./trpc"); return { requirePermission: (permission: string) => middleware(async ({ next }: any) => { if (h.deny && permission === "accountingView") { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "FORBIDDEN" }); } return next(); }) }; });
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => true }));
vi.mock("./customerStatementDirectory", async () => { const { installments } = await import("../drizzle/schema"); return { loadIdentityStatementInstallments: async (_store: string, _profile: string, _name: string, reader: any) => reader.select().from(installments).where(undefined), legacyStatementIdentity: (name: string) => ({ statementKey: `legacy:${name}` }) }; });
vi.mock("./statementEngine", () => ({ statementUsesTiDB: async () => false }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), getLiveTillBalance: vi.fn(), describeSalesTill: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./accountingPeriodAuthorization", () => ({ assertAccountingPeriodOwner: vi.fn() }));
vi.mock("./accountingExport", () => ({ assembleConsolidatedAccountingExport: vi.fn() }));
const { accountingRouter } = await import("./accountingRouter");
const dialect = new MySqlDialect();
const source = { id: "d1", currency: "IQD", totalAmount: "1000", paidAmount: "100", remainingAmount: "900", legacyOpeningTotalAmount: null };
const owner = { req: {} as any, res: {} as any, user: { userId: "owner", storeId: "store-a", role: "store_admin" as const, name: "Owner" } };
beforeEach(() => {
 vi.clearAllMocks(); h.tables.length = 0; h.controls.length = 0; h.deny = false; h.foreign = false;
 h.select.mockImplementation(() => {
  let table = ""; const chain: any = {};
  chain.from = (value: any) => { table = getTableName(value); h.tables.push(table); return chain; };
  chain.where = () => chain; chain.limit = () => chain;
  chain.then = (resolve: any, reject: any) => Promise.resolve(table === "store_customers" ? h.foreign ? [] : [{ id: "c1", name: "Name", publicCode: "C1" }] : table === "debts" ? [source] : []).then(resolve, reject);
  return chain;
 });
 h.execute.mockImplementation(async (query: any) => {
  const text = dialect.sqlToQuery(query).sql;
  if (text.endsWith("SELECT * FROM statement_aggregates")) return [[{ id: "d1", kind: "debt", rawHistory: 1, historyCount: 1, invalidHistory: 0, historySum: "1000", paymentCount: 1, invalidPayments: 0, paymentSum: "100" }], []];
  if (text.includes("AS entryCount")) return [[{ currency: "IQD", opening: "800", closing: "900", current: "900", increases: "200", decreases: "100", entryCount: 1 }], []];
  return [[{ id: "debt-h1", sourceId: "h1", referenceId: "d1", kind: "debt", sourceKind: "history", currency: "IQD", date: "2026-12-15", delta: "200", debit: "200", credit: "0", type: "purchase", description: "حركة", periodRunning: "200" }], []];
 });
 h.transaction.mockImplementation((fn: any, config: any) => { h.controls.push(config); return fn({ select: h.select, execute: h.execute }); });
});
describe("v3 statement caller read snapshot and scope", () => {
 it("performs exactly 3 parent/identity SELECTs and 3 aggregate/detail executions within one read-only snapshot", async () => {
  const value = await accountingRouter.createCaller(owner).statements.customer({ customerProfileId: "c1", dateFrom: "2026-12-01", dateTo: "2026-12-31", page: 0 });
  expect(value.statementKey).toBe("profile:c1"); expect(value.entries).toHaveLength(1);
  expect(h.select).toHaveBeenCalledTimes(3); expect(h.execute).toHaveBeenCalledTimes(3); expect(h.tables).toEqual(["store_customers", "installments", "debts"]);
  expect(h.controls).toEqual([{ isolationLevel: "repeatable read", accessMode: "read only" }]);
  for (const [query] of h.execute.mock.calls) { const compiled = dialect.sqlToQuery(query); expect(compiled.params).toContain("store-a"); expect(compiled.params).toContain("d1"); }
 });
 it("rejects denied accounting permission before any statement SQL", async () => {
  h.deny = true;
  await expect(accountingRouter.createCaller(owner).statements.customer({ customerProfileId: "c1", page: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(h.execute).not.toHaveBeenCalled(); expect(h.select).not.toHaveBeenCalled();
 });
 it("rejects an unavailable same-store profile before loading financial history", async () => {
  h.foreign = true;
  await expect(accountingRouter.createCaller(owner).statements.customer({ customerProfileId: "c1", page: 0 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(h.execute).not.toHaveBeenCalled(); expect(h.select).toHaveBeenCalledTimes(1);
 });
});
