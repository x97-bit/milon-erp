// Batch 9 DBP-09: bounded fan-out helper.
import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "./utils/boundedConcurrency";
const tick = () => new Promise((r) => setTimeout(r, 1));
describe("DBP-09 mapWithConcurrency", () => {
  it("never runs more than the limit at once and keeps input order", async () => {
    let inFlight = 0, peak = 0;
    const out = await mapWithConcurrency(Array.from({ length: 23 }, (_, i) => i), 4, async (n) => {
      inFlight++; peak = Math.max(peak, inFlight); await tick(); inFlight--; return n * 2;
    });
    expect(peak).toBe(4);
    expect(out).toEqual(Array.from({ length: 23 }, (_, i) => i * 2));
  });
  it("rejects like Promise.all and starts no new item after a failure", async () => {
    const started: number[] = [];
    await expect(mapWithConcurrency([0, 1, 2, 3, 4, 5, 6, 7], 2, async (n) => {
      started.push(n); await tick(); if (n === 1) throw new Error("boom"); return n;
    })).rejects.toThrow("boom");
    expect(started.length).toBeLessThan(8);
  });
  it("handles empty input and rejects an invalid limit", async () => {
    await expect(mapWithConcurrency([], 4, async () => 1)).resolves.toEqual([]);
    await expect(mapWithConcurrency([1], 0, async () => 1)).rejects.toThrow("positive integer");
  });
});
