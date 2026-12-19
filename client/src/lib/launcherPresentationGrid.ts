import { launcherGridCapacity } from "./launcherGrid";

/** Seven readable icon tracks fit only once the actual grid has this width. */
export const LAUNCHER_WIDE_GRID_MIN_WIDTH = 1008;

export interface LauncherPresentationGridPlan {
  columns: number;
  rowCounts: number[];
  rowColumns: number[];
  /** Start line on a doubled-track grid; only the incomplete row needs one. */
  columnStarts: Array<number | undefined>;
}

/** Keep the shared planner's public defaults unchanged; this is launcher-only. */
export function launcherPresentationCapacity(availableWidth: number): number {
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : 0;
  return width >= LAUNCHER_WIDE_GRID_MIN_WIDTH
    ? 7
    : launcherGridCapacity(width, 100);
}

/** Fill complete rows in DOM order, then center the short row at equal tile width. */
export function planLauncherPresentationGrid(
  count: number,
  availableWidth: number
): LauncherPresentationGridPlan {
  const itemCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (itemCount === 0) {
    return { columns: 0, rowCounts: [], rowColumns: [], columnStarts: [] };
  }
  const columns = Math.min(itemCount, launcherPresentationCapacity(availableWidth));
  const rowCounts: number[] = [];
  for (let offset = 0; offset < itemCount; offset += columns) {
    rowCounts.push(Math.min(columns, itemCount - offset));
  }
  const rowColumns = rowCounts.flatMap(rowCount => Array<number>(rowCount).fill(rowCount));
  const columnStarts = Array<number | undefined>(itemCount).fill(undefined);
  const remainder = itemCount % columns;
  if (remainder > 0) {
    // Each tile spans two tracks, so an odd missing count can be split evenly too.
    columnStarts[itemCount - remainder] = columns - remainder + 1;
  }
  return { columns, rowCounts, rowColumns, columnStarts };
}
