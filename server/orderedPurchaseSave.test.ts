import { describe, expect, it, vi } from "vitest";
import { savePurchasesInOrder } from "@/lib/orderedPurchaseSave";

describe("ordered supplier purchase UI coordinator", () => {
  it("does not send the next item before the current request confirms", async () => {
    let confirm!: () => void;
    const first = new Promise<void>(resolve => {
      confirm = resolve;
    });
    const calls: string[] = [];
    const saved: string[] = [];
    const done = savePurchasesInOrder(
      [{ id: "first" }, { id: "second" }],
      async item => {
        calls.push(item.id);
        if (item.id === "first") await first;
      },
      id => saved.push(id)
    );
    await Promise.resolve();
    expect(calls).toEqual(["first"]);
    expect(saved).toEqual([]);
    confirm();
    await done;
    expect(calls).toEqual(["first", "second"]);
    expect(saved).toEqual(["first", "second"]);
  });
  it("leaves the unconfirmed item and subsequent items untouched, with no blind retry or all-success callback", async () => {
    const saved = vi.fn();
    const failure = new Error("Unknown write outcome");
    const save = vi
      .fn()
      .mockResolvedValueOnce({ id: "confirmed" })
      .mockRejectedValueOnce(failure);
    await expect(
      savePurchasesInOrder(
        [{ id: "confirmed" }, { id: "uncertain" }, { id: "unsent" }],
        save,
        saved
      )
    ).rejects.toBe(failure);
    expect(save).toHaveBeenCalledTimes(2);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledWith("confirmed");
  });
  it("does not mutate the original draft or payload rows", async () => {
    const rows = Object.freeze([
      Object.freeze({ id: "one", imei: "000000000000001", priceOriginal: 10 }),
      Object.freeze({ id: "two", imei: "000000000000002", priceOriginal: 20 }),
    ]);
    const before = JSON.stringify(rows);
    const save = vi.fn(async (_item: (typeof rows)[number]) => undefined);
    await savePurchasesInOrder(rows, save, vi.fn());
    expect(JSON.stringify(rows)).toBe(before);
    expect(save.mock.calls.map(call => call[0])).toEqual(rows);
  });
});
