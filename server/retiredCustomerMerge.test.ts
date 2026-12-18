import { expect, it, vi } from "vitest";
import { debtRouter } from "./debtRouter";
import { approvedPrimary, memberKey, mergeHash } from "./customerMergeDecision";

it("retains debt management but exposes neither legacy merge procedure", () => {
  const paths = Object.keys(debtRouter._def.procedures);
  expect(paths).toEqual(expect.arrayContaining(["accountOptions", "correctPayment", "relieve"]));
  expect(paths.filter(path => /merge/i.test(path))).toEqual([]);
});

const ids = ["a", "b"];
const key = memberKey("shop", "customer", "IQD", ids);
const receipt = "0".repeat(64);
const details = JSON.stringify({ v: 1, currency: "IQD", primaryId: "a", debtId: "b", members: ids, receipt });
const decision = { id: key, storeId: "shop", action: "customer_receivable.merged", resource: "store_customers", resourceId: "customer", userId: "manager", details };
const confirmation = { id: receipt, storeId: "shop", action: "customer_receivable.confirmed", resource: "debts", resourceId: "b", userId: "manager", details: JSON.stringify([key, mergeHash([key, details])]) };
function readOnly(confirmed = true) {
  const rows = [[decision], confirmed ? [confirmation] : []];
  const query = { from: () => query, where: () => query, limit: () => rows.shift() };
  return { select: vi.fn(() => query) } as unknown as Parameters<typeof approvedPrimary>[0];
}
it("can read an already-confirmed primary without any write API", async () => {
  expect(await approvedPrimary(readOnly(), "shop", "customer", "IQD", ["b", "a"], false)).toBe("a");
});
it("fails closed without both historical audit records", async () => {
  expect(await approvedPrimary(readOnly(false), "shop", "customer", "IQD", ids, false)).toBeNull();
});
it.each([
  ["other", "customer", "IQD", ids],
  ["shop", "other", "IQD", ids],
  ["shop", "customer", "USD", ids],
  ["shop", "customer", "IQD", ["a", "b", "c"]],
] as [string, string, string, string[]][])("rejects changed scope: %s %s %s %j", async (store, profile, currency, accounts) => {
  expect(await approvedPrimary(readOnly(), store, profile, currency, accounts, false)).toBeNull();
});
