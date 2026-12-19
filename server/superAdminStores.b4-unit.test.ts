import { describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ db: {} }));
vi.mock("./trpc", () => ({ superAdminProcedure: { input() { return { query() {} }; } } }));
import { canonicalStoreSubscription, storeBrowseInput, storePickerInput, browseStores } from "./superAdminStores";
const now = new Date("2026-12-09T12:00:00Z");
describe("B4 stores portable no-SQL units", () => {
  it("selects canonical paid row over newer expired trial", () => {
    const paid = { id:"paid", status:"active", endDate:new Date("2027-01-01"), createdAt:new Date("2026-01-01") } as any;
    const trial = { id:"trial", status:"expired", endDate:new Date("2026-10-01"), createdAt:new Date("2026-06-01") } as any;
    expect(canonicalStoreSubscription([trial,paid],now).subscription?.id).toBe("paid");
  });
  it("distinguishes confirmed none, unknown and suspended", () => {
    expect(canonicalStoreSubscription([],now).subscriptionState).toBe("none");
    expect(canonicalStoreSubscription([{ id:"unknown",status:"legacy" }] as any,now).subscriptionState).toBe("unknown");
    expect(canonicalStoreSubscription([{ id:"frozen",status:"suspended" }] as any,now).subscriptionState).toBe("suspended");
  });
  it("bounds and validates pages but does not restrict picker by status", () => {
    for (const input of [{page:0},{page:1.5},{limit:101},{limit:-1}]) expect(storeBrowseInput.safeParse(input).success).toBe(false);
    expect(storeBrowseInput.parse({})).toEqual({status:"all",page:1,limit:20});
    expect(storePickerInput.parse({status:"inactive",search:"  النهاية  "})).toEqual({search:"النهاية",page:1,limit:20});
  });
  it("propagates a read failure without returning a fake empty subscription", async () => {
    await expect(browseStores({select(){throw new Error("Synthetic read failure");}} as any,storeBrowseInput.parse({}),now)).rejects.toThrow("Synthetic read failure");
  });
});
