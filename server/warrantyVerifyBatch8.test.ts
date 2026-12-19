// TEN-06: public warranty verification is bound to a signed key and never resolves
// an ambiguous store-local number.
import { beforeEach, describe, expect, it, vi } from "vitest";

const queue: any[] = [];
vi.mock("./db", () => {
  const chain: any = {};
  for (const m of ["from", "where", "orderBy", "innerJoin", "leftJoin"]) chain[m] = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(queue.shift() ?? []));
  // Un-limited selects (the multi-store lookup) resolve through then().
  chain.then = (resolve: any, reject: any) => Promise.resolve(queue.shift() ?? []).then(resolve, reject);
  return { db: { select: vi.fn(() => chain) } };
});

import { warrantyVerifyHandler } from "./warrantyVerify";
import { signWarrantyVerifyKey, verifyWarrantyVerifyKey } from "./warrantyVerifyKey";

const SAVED = { ...process.env };
function row(storeId: string, number = "WR-2026-0001") {
  return { storeId, warrantyNumber: number, status: "active", warrantyType: "comprehensive", startDate: "2026-01-01", endDate: "2099-01-01", durationDays: 365 };
}
async function call(number: string, key?: string) {
  let body: any;
  const res: any = { status: vi.fn(() => res), json: vi.fn((b: any) => { body = b; return res; }) };
  await warrantyVerifyHandler({ params: { warrantyNumber: number }, query: key === undefined ? {} : { k: key } } as any, res);
  return body;
}

describe("TEN-06 public warranty verification", () => {
  beforeEach(() => {
    queue.length = 0;
    process.env.JWT_SECRET = "test-secret-for-warranty-key";
    delete process.env.WARRANTY_VERIFY_REQUIRE_KEY;
  });

  it("signs a key bound to store and number, and rejects other stores or numbers", () => {
    const k = signWarrantyVerifyKey("storeA", "WR-2026-0001")!;
    expect(verifyWarrantyVerifyKey(k, "storeA", "WR-2026-0001")).toBe(true);
    expect(verifyWarrantyVerifyKey(k, "storeB", "WR-2026-0001")).toBe(false);
    expect(verifyWarrantyVerifyKey(k, "storeA", "WR-2026-0002")).toBe(false);
    delete process.env.JWT_SECRET;
    expect(signWarrantyVerifyKey("storeA", "WR-2026-0001")).toBeNull();
    expect(verifyWarrantyVerifyKey(k, "storeA", "WR-2026-0001")).toBe(false);
  });

  it("selects the store whose key matches when two stores share the same number", async () => {
    const k = signWarrantyVerifyKey("storeB", "WR-2026-0001")!;
    queue.push([row("storeA"), row("storeB")], [{ name: "Store B" }]);
    const body = await call("WR-2026-0001", k);
    expect(body.verified).toBe(true);
    expect(body.store).toEqual({ name: "Store B" });
  });

  it("answers uniformly invalid when the key matches no row", async () => {
    queue.push([row("storeA"), row("storeB")]);
    const body = await call("WR-2026-0001", "A".repeat(32));
    expect(body.verified).toBe(false);
  });

  it("refuses an ambiguous number presented without a key (never picks an arbitrary store)", async () => {
    queue.push([row("storeA"), row("storeB")], [{ name: "x" }]);
    const body = await call("WR-2026-0001");
    expect(body.verified).toBe(false);
  });

  it("keeps a legacy keyless link working only while unambiguous and the flag is off", async () => {
    queue.push([row("storeA")], [{ name: "Store A" }]);
    expect((await call("WR-2026-0001")).verified).toBe(true);
    process.env.WARRANTY_VERIFY_REQUIRE_KEY = "1";
    queue.push([row("storeA")], [{ name: "Store A" }]);
    expect((await call("WR-2026-0001")).verified).toBe(false);
  });

  it("rejects malformed keys", async () => {
    queue.push([row("storeA")], [{ name: "Store A" }]);
    const body = await call("WR-2026-0001", "bad key!");
    expect(body.verified).toBe(false);
  });

  it("restores env", () => {
    process.env = SAVED as any;
    expect(true).toBe(true);
  });
});
