// Ported unchanged from Dawam (github.com/x97-bit/dawam @082ab22, shared/engine/geo.ts).
// Keep in sync with Dawam; Milon-specific rules live in shared/attendance/*.ts, not here.
export type LatLng = { lat: number; lng: number };

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres (haversine). */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export type FenceBranch = LatLng & { id: number; radiusM: number; name: string };

export type FenceResult = {
  branch: FenceBranch | null;
  distanceM: number | null;
  /** Distance beyond the radius (0 when inside). */
  outsideByM: number | null;
  within: boolean;
};

/**
 * Pick the nearest allowed branch. A point is inside when its distance is within the radius.
 * Accuracy is NOT added to the radius (a poor fix is rejected separately by maxAccuracyM).
 */
export function evaluateFence(point: LatLng, allowed: FenceBranch[]): FenceResult {
  let best: FenceResult = { branch: null, distanceM: null, outsideByM: null, within: false };
  for (const b of allowed) {
    const d = haversineM(point, b);
    const outside = Math.max(0, d - b.radiusM);
    if (best.distanceM === null || outside < (best.outsideByM ?? Infinity) || (outside === 0 && d < best.distanceM)) {
      best = { branch: b, distanceM: d, outsideByM: outside, within: outside === 0 };
    }
  }
  return best;
}

/** True when moving between two fixes would need > maxKmh (and distance > minDistanceM). */
export function isImpossibleTravel(
  prev: (LatLng & { time: number }) | null,
  cur: LatLng & { time: number },
  maxKmh = 200,
  minDistanceM = 2000
): boolean {
  if (!prev) return false;
  const d = haversineM(prev, cur);
  if (d < minDistanceM) return false;
  const hours = Math.max((cur.time - prev.time) / 3_600_000, 1 / 3600);
  return d / 1000 / hours > maxKmh;
}

export function isValidLatLng(p: LatLng): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
}
