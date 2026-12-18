import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createDirectoryCustomer } from "./customerDirectoryService";

const payload = { name: "Fixture", phone: "1234", requestId: "request-a" };
const visible = { id: "customer-a", publicCode: "C-00000-00000", name: payload.name, phone: payload.phone, note: null };
const payloadHash = createHash("sha256").update(JSON.stringify({ name: payload.name, phone: payload.phone, note: null })).digest("hex");
function fixture(committed: object | undefined, failure: unknown = { cause: { errno: 9007 } }) {
  const limit = vi.fn().mockResolvedValue(committed ? [committed] : []);
  const select = vi.fn(() => ({ from: () => ({ where: () => ({ limit }) }) }));
  const transaction = vi.fn().mockRejectedValue(failure);
  return { database: { select, transaction } as any, select, limit, transaction };
}
describe("directory record only: outer commit conflict", () => {
  it("locks an active store before insert and refuses missing/deactivated parent without writes", async () => {
    const events: string[] = [];
    const tx = {
      select: () => ({ from: () => ({ where: () => ({ limit: () => ({ for: async () => { events.push("store-lock"); return []; } }) }) }) }),
      insert: vi.fn(),
    };
    const database = { transaction: async (callback: any) => callback(tx), select: vi.fn() } as any;
    await expect(createDirectoryCustomer(database, "missing-store", payload)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(events).toEqual(["store-lock"]); expect(tx.insert).not.toHaveBeenCalled();
  });
  it("returns only a committed matching profile without repeating writes or exposing payload hashes", async () => {
    const f = fixture({ ...visible, payloadHash });
    await expect(createDirectoryCustomer(f.database, "fixture-store", payload)).resolves.toEqual(visible);
    expect(f.transaction).toHaveBeenCalledTimes(1); expect(f.limit).toHaveBeenCalledWith(1);
  });
  it("rejects the same request key with a different committed payload", async () => {
    const f = fixture({ ...visible, payloadHash: "other" });
    await expect(createDirectoryCustomer(f.database, "fixture-store", payload)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.transaction).toHaveBeenCalledTimes(1);
  });
  it("bounds retries of a rolled-back insert and never assumes success", async () => {
    const f = fixture(undefined);
    await expect(createDirectoryCustomer(f.database, "fixture-store", payload)).rejects.toMatchObject({ cause: { errno: 9007 } });
    expect(f.transaction).toHaveBeenCalledTimes(3);
  });
  it("does not silently reissue an operation on an unknown network error", async () => {
    const f = fixture(undefined, new Error("connection lost"));
    await expect(createDirectoryCustomer(f.database, "fixture-store", payload)).rejects.toThrow("connection lost");
    expect(f.select).not.toHaveBeenCalled(); expect(f.transaction).toHaveBeenCalledTimes(1);
  });
});
