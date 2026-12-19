/**
 * Geometry contract for StoreAppLauncher using a DOM-order-preserving flex wrap.
 *
 * For card `index`, use `rowColumns[index]` to calculate:
 * `calc((100% - ${(rowColumns[index] - 1) * 16}px) / ${rowColumns[index]})`.
 * Consecutive values describe complete rows, so no placeholders, reordered DOM,
 * or fake padding cards are required.
 */
export interface LauncherGridPlan {
  /** Largest number of cards in any rendered row. */
  columns: number;
  /** Number of cards in each rendered row, in DOM order. */
  rowCounts: number[];
  /** Number of columns for the row containing each card, in DOM order. */
  rowColumns: number[];
}

export const LAUNCHER_GRID_GAP = 16;
export const LAUNCHER_MIN_CARD_WIDTH = 176;
export const LAUNCHER_MAX_COLUMNS = 6;

/**
 * Plans balanced launcher rows for the supplied content width.
 *
 * The capacity calculation reserves a real 16px gap between cards. Cards are
 * distributed evenly across the necessary rows: five cards at a three-card
 * capacity become 3 + 2, while six cards at a five-card capacity become 3 + 3.
 */
export function planLauncherGrid(count: number, availableWidth: number, minCardWidth = LAUNCHER_MIN_CARD_WIDTH): LauncherGridPlan {
  const itemCount = normalizeCount(count);

  if (itemCount === 0) {
    return { columns: 0, rowCounts: [], rowColumns: [] };
  }

  const capacity = launcherGridCapacity(availableWidth, minCardWidth);
  const rowTotal = Math.ceil(itemCount / capacity);
  const smallerRowSize = Math.floor(itemCount / rowTotal);
  const largerRowCount = itemCount % rowTotal;
  const rowCounts = Array.from(
    { length: rowTotal },
    (_, rowIndex) => smallerRowSize + (rowIndex < largerRowCount ? 1 : 0),
  );
  const rowColumns = rowCounts.flatMap((rowCount) => Array.from({ length: rowCount }, () => rowCount));

  return {
    columns: Math.max(...rowCounts),
    rowCounts,
    rowColumns,
  };
}

export function launcherGridCapacity(availableWidth: number, minCardWidth = LAUNCHER_MIN_CARD_WIDTH): number {
  const width = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : 0;
  const minimum = Number.isFinite(minCardWidth) && minCardWidth > 0 ? minCardWidth : LAUNCHER_MIN_CARD_WIDTH;
  const cardAndGap = minimum + LAUNCHER_GRID_GAP;
  const capacity = Math.floor((width + LAUNCHER_GRID_GAP) / cardAndGap);

  return Math.min(LAUNCHER_MAX_COLUMNS, Math.max(1, capacity));
}

function normalizeCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}
