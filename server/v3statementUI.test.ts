// @vitest-environment jsdom
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ customer: vi.fn(), supplier: vi.fn(), report: vi.fn(), refetch: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { accounting: { statements: { customer: { useQuery: h.customer }, supplier: { useQuery: h.supplier } } }, statementActivity: { documents: { useQuery: () => ({ data: undefined, isFetching: false, isError: false, refetch: h.refetch }) } } } }));
vi.mock("../client/src/components/statements/ClaimSource", () => ({ ClaimSource: () => null }));
vi.mock("../client/src/components/statements/Report", () => ({ Report: (props: any) => { h.report(props); return React.createElement("div", { "data-report": "", "data-blocked": String(props.exportBlocked) }, JSON.stringify(props.data)); } }));
import { StatementBody } from "../client/src/components/statements/StatementBody";
let root: Root, container: HTMLDivElement;
const totals = { IQD: { opening: 100, closing: 300, current: 400 }, USD: { opening: 0, closing: 0, current: 0 } };
const periodTotals = { IQD: { increases: 250, decreases: 50, entryCount: 2 }, USD: { increases: 0, decreases: 0, entryCount: 0 } };
const entry = (id: string) => ({ id, referenceId: id, date: "2026-12-15", type: "purchase", description: id, currency: "IQD", debit: 1, credit: 0, runningBalance: 101, quantity: 1 });
const page = (index: number) => ({ customerName: "Name", statementKey: "legacy:Name", auditStatus: "matched", warnings: [], entries: [entry(`row${index}`)], totalsByCurrency: totals, periodTotalsByCurrency: periodTotals, paging: { page: index, nextPage: index === 0 ? 1 : null, incomplete: false } });
function query(data: any) { return { data, isFetching: false, isError: false, refetch: h.refetch }; }
async function render(kind: "customer" | "supplier" = "customer") {
 await act(async () => { root.render(React.createElement(StatementBody, { card: { kind, id: kind === "customer" ? "c1" : "s1", name: "Name", legacyName: kind === "customer" ? "Name" : undefined } as any, lang: "en", compact: false })); });
}
async function next() { const button = [...container.querySelectorAll("button")].find(value => value.textContent === "Load next movement page"); expect(button).toBeTruthy(); await act(async () => { button!.click(); }); }
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement("div"); document.body.append(container); root = createRoot(container); h.customer.mockImplementation((input: any) => query(page(input.page))); h.supplier.mockImplementation((input: any) => query({ ...page(input.page), supplier: { id: "s1" }, periodTotalsByCurrency: { IQD: { ...periodTotals.IQD, purchaseQuantity: 40, purchases: 250, payments: 50, reversals: 0 }, USD: { ...periodTotals.USD, purchaseQuantity: 0, purchases: 0, payments: 0, reversals: 0 } } })); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
describe("v3 customer/supplier statement consumers", () => {
 it("requests one page, uses SQL period totals instead of loaded rows and blocks partial export", async () => {
  await render();
  expect(h.customer.mock.calls[0][0]).toMatchObject({ customerName: "Name", page: 0 });
  const props = h.report.mock.lastCall![0];
  expect(props.exportBlocked).toBe(true); expect(props.data.status).toBe("incomplete");
  expect(props.data.summary).toContainEqual({ label: "Increases", value: "250 IQD" });
  expect(props.data.summary).toContainEqual({ label: "Decreases", value: "50 IQD" });
 });
 it("loads the next customer page without duplicate entries and unblocks complete export", async () => {
  await render(); await next();
  expect(h.customer.mock.calls.at(-2)?.[0].page ?? h.customer.mock.lastCall![0].page).toBe(1);
  const props = h.report.mock.lastCall![0]; expect(props.data.rows).toHaveLength(2); expect(props.exportBlocked).toBe(false);
  expect(props.data.notes.some((value: string) => value.includes("Not a cross-request snapshot"))).toBe(true);
 });
 it("rejects changed balances across customer pages instead of producing an inconsistent export", async () => {
  h.customer.mockImplementation((input: any) => query(input.page === 0 ? page(0) : { ...page(1), totalsByCurrency: { ...totals, IQD: { ...totals.IQD, current: 999 } } }));
  await render(); await next(); expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
 it("rejects duplicate movement IDs across customer pages", async () => {
  h.customer.mockImplementation((input: any) => query({ ...page(input.page), entries: [entry("duplicate")] }));
  await render(); await next(); expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
 it("supplier requests bounded pages and shows full-period units and purchase totals", async () => {
  await render("supplier"); expect(h.supplier.mock.calls[0][0]).toMatchObject({ supplierId: "s1", page: 0 });
  const props = h.report.mock.lastCall![0]; expect(props.exportBlocked).toBe(true);
  expect(props.data.summary).toContainEqual({ label: "Units purchased", value: "40" });
  expect(props.data.summary).toContainEqual({ label: "Purchases", value: "250 IQD" });
  await next(); expect(h.report.mock.lastCall![0].data.rows).toHaveLength(2); expect(h.report.mock.lastCall![0].exportBlocked).toBe(false);
 });
 it("rejects store switches while a statement is open", async () => {
  await render(); sessionStorage.setItem("currentStoreId", "other-store"); await next();
  expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
 it("rejects a terminal customer page with missing entries even when totals are unchanged", async () => {
  h.customer.mockImplementation((input: any) => query(input.page ? { ...page(1), entries: [] } : page(0)));
  await render(); await next(); expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
 it("rejects a nonsequential next-page pointer before exposing another-page action", async () => {
  h.customer.mockImplementation(() => query({ ...page(0), paging: { page: 0, nextPage: 9, incomplete: false } }));
  await render(); expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
 it("rejects changed supplier opening-proof identity despite unchanged numeric totals", async () => {
  h.supplier.mockImplementation((input: any) => query({ ...page(input.page), supplier: { id: "s1" }, openingProofId: input.page ? "changed" : "original" }));
  await render("supplier"); await next(); expect(container.textContent).toContain("Statement unavailable. Export disabled.");
 });
});
