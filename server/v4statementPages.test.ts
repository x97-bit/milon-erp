// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { joinStatementPages, useStatementPages } from "../client/src/components/statements/v4statementPages";
const totals = { IQD: { opening: 10, closing: 30, current: 40 }, USD: { opening: 0.1, closing: 0.3, current: 0.4 } };
const entry = (id: string) => ({ id });
const page = (index: number) => ({ entries: [entry(`e${index}`)], paging: { page: index, nextPage: index ? null : 1, incomplete: false }, totalsByCurrency: totals, periodTotalsByCurrency: { IQD: { entryCount: 1 }, USD: { entryCount: 1 } }, supplier: { id: "s1", balanceIQD: "40" } });
describe("v4 statement client completeness", () => {
  it("shows a bounded first page but cannot declare complete until exact entry count is loaded", () => {
    const first = joinStatementPages([], page(0), true);
    expect(first.valid).toBe(true); expect(first.complete).toBe(false); expect(first.data?.entries).toHaveLength(1);
    const all = joinStatementPages([page(0)], page(1), true);
    expect(all.valid).toBe(true); expect(all.complete).toBe(true); expect(all.data?.entries.map(r => r.id)).toEqual(["e0", "e1"]);
  });
  it.each([
    { entries: [entry("e0")] },
    { totalsByCurrency: { ...totals, IQD: { ...totals.IQD, current: 999 } } },
    { supplier: { id: "s1", balanceIQD: "41" } },
    { periodTotalsByCurrency: { IQD: { entryCount: 9 }, USD: { entryCount: 1 } } },
    { paging: { page: 5, nextPage: null, incomplete: false } },
    { paging: { page: 1, nextPage: 5, incomplete: false } },
  ])("rejects changed, duplicate or misordered pages: %j", change => {
    const result = joinStatementPages([page(0)], { ...page(1), ...change }, true);
    expect(result.valid).toBe(false); expect(result.data).toBeUndefined(); expect(result.complete).toBe(false);
  });
  it("missing paging, source identity mismatch, terminal cap and row-count gap never enable export", () => {
    expect(joinStatementPages([], { ...page(0), paging: undefined }, true).valid).toBe(false);
    expect(joinStatementPages([], page(0), false).data).toBeUndefined();
    for (const change of [{ paging: { page: 1, nextPage: null, incomplete: true } }, { entries: [] }]) {
      expect(joinStatementPages([page(0)], { ...page(1), ...change }, true).complete).toBe(false);
    }
  });
  it("retains earlier payment/reversal metadata and carries both currency balances between pages", () => {
    const first = { ...page(0), timeline: [{ id: "payment-a", currency: "USD", runningBalance: 0.2, runningBalanceIQD: 10, runningBalanceUSD: 0.2, cashTransactionId: "cash", reversal: { id: "reversal" } }] };
    const second = { ...page(1), timeline: [{ id: "purchase-b", currency: "IQD", runningBalance: 30, runningBalanceIQD: 30, runningBalanceUSD: 0.1, cashTransactionId: null, reversal: null }] };
    const result = joinStatementPages([first], second, true);
    expect(result.data?.timeline?.[0]).toMatchObject({ cashTransactionId: "cash", reversal: { id: "reversal" } });
    expect(result.data?.timeline?.[1]).toMatchObject({ runningBalanceIQD: 30, runningBalanceUSD: 0.2 });
  });
});
let root: Root, container: HTMLDivElement, scope = "s1", api: ReturnType<typeof useStatementPages<ReturnType<typeof page>>>;
function Hook() { api = useStatementPages<ReturnType<typeof page>>(scope); return React.createElement("span", null, api.page); }
beforeEach(() => { sessionStorage.clear(); scope = "s1"; (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
async function render() { await act(async () => root.render(React.createElement(Hook))); }
describe("v4 statement local scope lifecycle", () => {
  it("advances only on explicit action and ignores double-click duplicate append", async () => {
    await render(); expect(api.page).toBe(0);
    await act(async () => { api.next(page(0)); api.next(page(0)); }); expect(api.page).toBe(1);
    await act(async () => api.restart()); expect(api.page).toBe(0);
  });
  it("party/period changes start at page zero and do not append another scope's history", async () => {
    await render(); await act(async () => api.next(page(0))); expect(api.page).toBe(1);
    scope = "s2:2026-12"; await render(); expect(api.page).toBe(0);
    expect(api.result(page(0), false).data).toBeUndefined();
    await act(async () => api.next(page(0))); expect(api.page).toBe(1);
  });
  it("store switching fails closed even if a stale same-party response arrives", async () => {
    sessionStorage.setItem("currentStoreId", "a"); await render(); expect(api.result(page(0), true).valid).toBe(true);
    sessionStorage.setItem("currentStoreId", "b"); await render(); expect(api.result(page(0), true).valid).toBe(false);
  });
});
