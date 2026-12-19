import { describe, expect, it } from "vitest";
import {
  LAUNCHER_GRID_GAP,
  LAUNCHER_MIN_CARD_WIDTH,
  launcherGridCapacity,
  planLauncherGrid,
} from "../client/src/lib/launcherGrid";

function widthForRow(columns: number, availableWidth: number): number {
  return (availableWidth - (columns - 1) * LAUNCHER_GRID_GAP) / columns;
}

describe("launcher grid geometry", () => {
  it.each([
    [320, { columns: 1, rowCounts: [1, 1, 1, 1, 1], rowColumns: [1, 1, 1, 1, 1] }],
    [390, { columns: 2, rowCounts: [2, 2, 1], rowColumns: [2, 2, 2, 2, 1] }],
    [768, { columns: 3, rowCounts: [3, 2], rowColumns: [3, 3, 3, 2, 2] }],
    [944, { columns: 5, rowCounts: [5], rowColumns: [5, 5, 5, 5, 5] }],
    [1024, { columns: 5, rowCounts: [5], rowColumns: [5, 5, 5, 5, 5] }],
    [1440, { columns: 5, rowCounts: [5], rowColumns: [5, 5, 5, 5, 5] }],
  ])("gives five cards a balanced layout at %ipx", (width, expected) => {
    expect(planLauncherGrid(5, width)).toEqual(expected);
  });

  it("keeps six cards as 3 + 3 before six cards fit on one wide row", () => {
    expect(planLauncherGrid(6, 1024)).toEqual({
      columns: 3,
      rowCounts: [3, 3],
      rowColumns: [3, 3, 3, 3, 3, 3],
    });

    expect(planLauncherGrid(6, 1440)).toEqual({
      columns: 6,
      rowCounts: [6],
      rowColumns: [6, 6, 6, 6, 6, 6],
    });
  });

  it.each([
    [320, [[1], [1, 1], [1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1]]],
    [390, [[1], [2], [2, 1], [2, 2], [2, 2, 1], [2, 2, 2], [2, 2, 2, 1], [2, 2, 2, 2]]],
    [768, [[1], [2], [3], [4], [3, 2], [3, 3], [4, 3], [4, 4]]],
    [1024, [[1], [2], [3], [4], [5], [3, 3], [4, 3], [4, 4]]],
    [1440, [[1], [2], [3], [4], [5], [6], [4, 3], [4, 4]]],
  ])("balances counts one through eight at %ipx", (width, expectedRows) => {
    for (let count = 1; count <= 8; count += 1) {
      const plan = planLauncherGrid(count, width);
      const expectedRowCounts = expectedRows[count - 1];

      expect(plan.rowCounts).toEqual(expectedRowCounts);
      expect(plan.rowColumns).toEqual(expectedRowCounts.flatMap((rowCount) => Array(rowCount).fill(rowCount)));
      expect(plan.columns).toBe(Math.max(...expectedRowCounts));
      expect(plan.rowColumns).toHaveLength(count);

      for (const rowCount of plan.rowCounts) {
        expect(widthForRow(rowCount, width)).toBeGreaterThanOrEqual(LAUNCHER_MIN_CARD_WIDTH);
      }
    }
  });

  it("returns an empty, safe plan when there are no cards", () => {
    expect(planLauncherGrid(0, 1024)).toEqual({ columns: 0, rowCounts: [], rowColumns: [] });
  });

  it("changes row capacity only at a real minimum-width plus gap boundary", () => {
    const boundary = 5 * LAUNCHER_MIN_CARD_WIDTH + 4 * LAUNCHER_GRID_GAP;
    expect(launcherGridCapacity(boundary - 0.1)).toBe(4);
    expect(launcherGridCapacity(boundary)).toBe(5);
    expect(launcherGridCapacity(boundary + 1)).toBe(5);
    expect(launcherGridCapacity(Number.NaN)).toBe(1);
    expect(launcherGridCapacity(100000)).toBe(6);
  });
});
