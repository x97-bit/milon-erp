export type DockGeometry = {
  base: number;
  gap: number;
  /** Width available to icons only (padding/borders/gaps already removed). */
  iconBudget: number;
  center: number;
  rtl: boolean;
  maxScale: number;
};

/** CSS order is never reversed: index zero is the first *visible* item in RTL too. */
export function dockCenters(
  sizes: readonly number[],
  geometry: DockGeometry
): number[] {
  const total =
    sizes.reduce((sum, size) => sum + size, 0) +
    Math.max(0, sizes.length - 1) * geometry.gap;
  let edge = geometry.rtl
    ? geometry.center + total / 2
    : geometry.center - total / 2;
  return sizes.map(size => {
    const center = edge + (geometry.rtl ? -size / 2 : size / 2);
    edge += (geometry.rtl ? -1 : 1) * (size + geometry.gap);
    return center;
  });
}

/** Stable resting centers avoid a layout-read/magnify/read feedback loop. */
export function dockSizes(
  count: number,
  geometry: DockGeometry,
  pointerX: number | null
): number[] {
  if (count === 0) return [];
  const base = Math.min(
    geometry.base,
    Math.max(0, geometry.iconBudget) / count
  );
  const resting = Array<number>(count).fill(base);
  if (pointerX === null || base <= 0) return resting;
  const sigma = 1.35 * base;
  const additions = dockCenters(resting, geometry).map(
    center =>
      base *
      (geometry.maxScale - 1) *
      Math.exp(-((pointerX - center) ** 2) / (2 * sigma ** 2))
  );
  const extra = additions.reduce((sum, size) => sum + size, 0);
  // Never shrink resting targets to make room for magnification. Reduce only the
  // Gaussian's amplitude when a narrow viewport cannot fit its full 1.75/1.55 peak.
  const fit =
    extra > 0
      ? Math.min(1, Math.max(0, geometry.iconBudget - base * count) / extra)
      : 0;
  return additions.map(addition => base + addition * fit);
}

/** Inline artwork grows inside stationary, measured hit cells (never flexes them). */
export function inlineDockSizes(
  centers: readonly number[],
  base: number,
  peak: number,
  pointerX: number | null
): number[] {
  const spacing = centers
    .slice(1)
    .map((center, index) => Math.abs(center - centers[index]))
    .filter(distance => distance > 0)
    .sort((a, b) => a - b);
  // Median projected spacing works in RTL and with real, uneven label cells.
  const sigma = (spacing[Math.floor(spacing.length / 2)] ?? base * 1.6) * 0.85;
  return centers.map(center =>
    pointerX === null
      ? base
      : base +
        Math.max(0, peak - base) *
          Math.exp(-((center - pointerX) ** 2) / (2 * sigma ** 2))
  );
}

export function nearestDockItem(
  pointerX: number,
  sizes: readonly number[],
  geometry: DockGeometry
): number {
  const centers = dockCenters(sizes, geometry);
  return centers.reduce(
    (best, center, index) =>
      best < 0 ||
      Math.abs(pointerX - center) < Math.abs(pointerX - centers[best])
        ? index
        : best,
    -1
  );
}
