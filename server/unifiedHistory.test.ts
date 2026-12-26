/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import type { Tx } from "./unifiedDirectory";
import type { TRPCContext } from "./trpc";
import type { UnifiedHit, UnifiedLine } from "../shared/unified";

const state = vi.hoisted(() => ({
  authorized: vi.fn(), byId: vi.fn(), requireParty: vi.fn(), rows: vi.fn(), query: vi.fn(),
  history: undefined as unknown,
}));
vi.mock("./unifiedDirectory", async () => {
  const { z } = await import("zod");
  return { identityId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), authorized: state.authorized, byId: state.byId, rows: state.rows };
});
vi.mock("./partyAccess", () => ({ requireParty: state.requireParty, partyDenied: () => { throw Object.assign(new Error("denied"), { code: "FORBIDDEN" }); } }));
vi.mock("../client/src/lib/trpc", () => ({ trpc: { unified: { history: { useQuery: (input: unknown, options: unknown) => {
  state.query(input, options); return { data: state.history, isFetching: false, isError: false };
} } } } }));
import { historySchema, readHistory, type UnifiedHistory } from "./unifiedHistory";
import { UnifiedOriginal } from "../client/src/components/statements/UnifiedOriginal";

const tx = {} as unknown as Tx;
const ctx = {} as TRPCContext;
const party: UnifiedHit = { id: "party-1", name: "Customer", kind: "person", code: "P1", version: 1, phone: null,
  links: [{ role: "customer", sourceKey: "customer:profile-1", name: "Customer" }] };
const debt = () => ({ id: "debt-1", storeId: "store-1", customerProfileId: "profile-1", currency: "USD", direction: "receivable", total: "130.30", paid: "25.10", remaining: "105.20", legacyOpening: null as string | null });
const transactions = () => [
  { id: "t1", date: "2026-12-01", amount: "100.10", kind: "purchase" },
  { id: "t2", date: "2026-12-10", amount: "30.20", kind: "addition" },
];
const payments = () => [{ id: "p1", date: "2026-12-05", amount: "20.10", kind: "payment" }, { id: "p2", date: "2026-12-10", amount: "5.00", kind: "payment" }];
let d = debt(), movements = transactions(), receipts = payments();
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  d = debt(); movements = transactions(); receipts = payments(); state.history = undefined;
  state.authorized.mockResolvedValue({ storeId: "store-1", rights: { can: { debt: true } } });
  state.byId.mockResolvedValue(party); state.requireParty.mockResolvedValue({ storeId: "store-1" });
  state.rows.mockImplementation(async (_tx: unknown, query: SQL) => {
    const text = new MySqlDialect().sqlToQuery(query).sql;
    return text.includes("FROM debt_transactions") ? movements : text.includes("FROM debt_payments") ? receipts : [d];
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; host?.remove(); host = undefined; });
const read = (from?: string, to?: string) => readHistory(tx, ctx, { id: party.id, debtId: d.id, from, to });
function suppressed(result: UnifiedHistory, reason: string) {
  expect(result).toMatchObject({ complete: false, reason, opening: null, period: null, closing: null });
}

describe("per-debt historical evidence", () => {
  it("proves inclusive period balances with exact decimal strings and Baghdad calendar", async () => {
    expect(await read("2026-12-10", "2026-12-10")).toMatchObject({ complete: true, currency: "USD", direction: "receivable", timeZone: "Asia/Baghdad",
      opening: "80.00", period: { increases: "30.20", payments: "5.00", net: "25.20" }, closing: "105.20" });
  });
  it("supports unbounded, before-first, after-last and one-sided periods", async () => {
    expect(await read()).toMatchObject({ opening: "0.00", closing: "105.20" });
    expect(await read(undefined, "2026-11-30")).toMatchObject({ opening: "0.00", closing: "0.00" });
    expect(await read("2027-01-01")).toMatchObject({ opening: "105.20", closing: "105.20", period: { net: "0.00" } });
    expect(await read(undefined, "2026-12-05")).toMatchObject({ opening: "0.00", closing: "80.00" });
  });
  it.each(["0.00", "10.00"])("never places undated legacy seed %s into a period", async seed => {
    d.legacyOpening = seed; suppressed(await read(), "legacy_opening"); expect(state.rows).toHaveBeenCalledTimes(1);
  });
  it("never invents an opening from missing movement evidence, even for zero total", async () => {
    movements = []; d.total = "0.00"; d.paid = "0.00"; d.remaining = "0.00"; receipts = [];
    suppressed(await read(), "missing_movements");
  });
  it.each(["total", "paid", "remaining"] as const)("suppresses a %s mismatch", async key => {
    d[key] = "1.00"; suppressed(await read(), "unreconciled");
  });
  it("does not clamp overpayments into a fabricated balance", async () => {
    d.paid = "200.00"; d.remaining = "0.00"; receipts = [{ ...receipts[0], amount: "200.00" }];
    suppressed(await read(), "unreconciled");
  });
  it.each(["2026-02-29", "2026-13-01", "", "2026-12-01T00:00:00Z"])("rejects invalid transaction day %s even outside the selected period", async day => {
    movements[0].date = day; suppressed(await read("2026-12-10"), "invalid_evidence");
  });
  it("rejects invalid payment dates instead of substituting timestamps", async () => {
    receipts[0].date = "2026-02-30"; suppressed(await read(), "invalid_evidence");
  });
  it.each(["legacy", "", "unknown"])("rejects unrecognized movement kind %s", async kind => {
    movements[0].kind = kind; suppressed(await read(), "invalid_evidence");
  });
  it("preserves legitimate equal-date equal-amount records; rejects duplicate IDs", async () => {
    movements = [{ id: "t1", date: "2026-12-01", amount: "50.00", kind: "purchase" }, { id: "t2", date: "2026-12-01", amount: "50.00", kind: "purchase" }];
    d.total = "100.00"; d.paid = "0.00"; d.remaining = "100.00"; receipts = [];
    expect(await read()).toMatchObject({ complete: true, closing: "100.00" });
    movements[1].id = "t1"; suppressed(await read(), "invalid_evidence");
  });
  it("handles signed adjustments and payment refunds without netting currencies or directions", async () => {
    d.currency = "IQD"; d.direction = "payable"; d.total = "80.00"; d.paid = "15.00"; d.remaining = "65.00";
    movements = [{ ...movements[0], amount: "100.00" }, { ...movements[1], amount: "-20.00", kind: "adjustment" }];
    receipts = [{ ...receipts[0], amount: "20.00" }, { ...receipts[1], amount: "-5.00" }];
    expect(await read("2026-12-10")).toMatchObject({ complete: true, currency: "IQD", direction: "payable", opening: "80.00", period: { net: "-15.00" }, closing: "65.00" });
  });
  it("never rounds fractional IQD or malformed decimals", async () => {
    d.currency = "IQD"; suppressed(await read(), "invalid_evidence");
    d.currency = "USD"; movements[0].amount = "100.100"; suppressed(await read(), "invalid_evidence");
  });
  it("keeps amounts beyond Number precision exact", async () => {
    d.total = "9007199254740993.12"; d.paid = "0.02"; d.remaining = "9007199254740993.10";
    movements = [{ ...movements[0], amount: d.total }]; receipts = [{ ...receipts[0], amount: "0.02" }];
    expect(await read()).toMatchObject({ complete: true, closing: "9007199254740993.10" });
  });
  it("validates strict canonical range and IDs before authorization", async () => {
    for (const input of [{ id: "party-1", debtId: "d", from: "2026-02-29" }, { id: "party-1", debtId: "d", from: "2026-12-10", to: "2026-12-01" }, { id: "party-1", debtId: "d", extra: true }]) expect(historySchema.safeParse(input).success).toBe(false);
    await expect(read("invalid")).rejects.toThrow(); expect(state.authorized).not.toHaveBeenCalled();
  });
});

describe("history access is exact and read-only", () => {
  it("honors authorization and requireParty before child reads", async () => {
    await read(); expect(state.authorized).toHaveBeenCalledWith(tx, ctx);
    expect(state.requireParty).toHaveBeenCalledWith(tx, ctx, "party:party-1", false);
    expect(state.requireParty.mock.invocationCallOrder[0]).toBeLessThan(state.rows.mock.invocationCallOrder[0]);
    for (const call of state.rows.mock.calls) {
      const compiled = new MySqlDialect().sqlToQuery(call[1] as SQL);
      expect(compiled.sql).toMatch(/^SELECT/); expect(compiled.sql).not.toMatch(/INSERT|UPDATE|DELETE|FOR UPDATE|sales|created_at/i);
      expect(compiled.params).toContain("store-1"); expect(compiled.params).toContain("profile-1"); expect(compiled.params).toContain("debt-1");
      expect(compiled.sql).toContain("BINARY");
    }
  });
  it("requires debtsView independently of other permissions", async () => {
    state.authorized.mockResolvedValue({ storeId: "store-1", rights: { can: { debt: false, sale: true } } });
    await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(state.rows).not.toHaveBeenCalled();
  });
  it.each(["storeId", "customerProfileId", "id"] as const)("denies foreign or case-mismatched %s before child probing", async key => {
    d[key] = "FOREIGN"; await expect(readHistory(tx, ctx, { id: party.id, debtId: "debt-1" })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(state.rows).toHaveBeenCalledTimes(1);
  });
  it("does not infer ownership from names, phones, supplier role or missing profile", async () => {
    state.byId.mockResolvedValue({ ...party, links: [{ role: "supplier", sourceKey: "supplier:profile-1", name: "Customer" }] });
    await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(state.rows).not.toHaveBeenCalled();
  });
  it("does not bypass party denial", async () => {
    state.requireParty.mockRejectedValue(new Error("denied")); await expect(read()).rejects.toThrow("denied"); expect(state.rows).not.toHaveBeenCalled();
  });
});

const line: UnifiedLine = { key: "debt:debt-1", section: "debt", sourceId: "debt-1", ref: "debt-1", date: "2026-12-01", label: "active", currency: "USD", amount: "130.30", remaining: "105.20", side: "receivable", due: null, paid: "25.10", method: null, reversalOf: null, incomplete: false };
async function mount(props: Partial<React.ComponentProps<typeof UnifiedOriginal>> = {}) {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root!.render(createElement(UnifiedOriginal, { line, party, lang: "en", ...props })));
}
async function click() { await act(async () => host!.querySelector("button")!.click()); }
describe("original debt explicit click integration", () => {
  it("never queries on mount; sends party ID, original debt ID and optional period only on click", async () => {
    state.history = await read("2026-12-10", "2026-12-10");
    await mount({ from: "2026-12-10", to: "2026-12-10" }); expect(state.query).not.toHaveBeenCalled();
    await click(); expect(state.query).toHaveBeenCalledWith({ id: "party-1", debtId: "debt-1", from: "2026-12-10", to: "2026-12-10" }, expect.objectContaining({ retry: false, placeholderData: undefined }));
    expect(host!.textContent).toContain("Opening balance"); expect(host!.textContent).toContain("105.20 USD");
    await mount({ from: "2026-12-11" }); expect(host!.querySelector("button")).not.toBeNull();
  });
  it("does not turn movement IDs into debt history IDs", async () => {
    await mount({ line: { ...line, key: "debt-transaction:t1", sourceId: "t1" } });
    expect(host!.querySelector("button")).toBeNull(); expect(state.query).not.toHaveBeenCalled();
  });
  it.each(["en", "ar", "ckb"] as const)("shows localized incomplete evidence without numeric balances in %s", async lang => {
    d.legacyOpening = "10.00"; state.history = await read(); await mount({ lang }); await click();
    expect(host!.querySelector('[role="status"]')).not.toBeNull(); expect(host!.querySelector("dl")).toBeNull();
  });
  it("suppresses stale party data rather than showing historical balances", async () => {
    state.history = { ...await read(), id: "other-party" }; await mount(); await click();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull(); expect(host!.querySelector("dl")).toBeNull();
  });
});
