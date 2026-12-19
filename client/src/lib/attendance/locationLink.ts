/**
 * Read a store location out of something the owner pastes: plain coordinates,
 * a Waze link (ll=, to=ll., or the share form waze.com/ul/h<geohash>) or a full
 * Google Maps link (@lat,lng / q= / query= / !3d..!4d..).
 * Short links (maps.app.goo.gl, goo.gl/maps) hold no coordinates and are reported as such.
 */
export type LatLngPoint = { lat: number; lng: number };
export type LocationLinkResult =
  | { ok: true; point: LatLngPoint; source: "coordinates" | "waze" | "google" }
  | { ok: false; reason: "empty" | "short_link" | "not_found" | "out_of_range" };

const NUM = String.raw`[-+]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`(${NUM})\s*,\s*(${NUM})`);

function valid(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/** Round to 6 decimals (~0.1 m), the precision stored for the store fence. */
export function roundPoint(p: LatLngPoint): LatLngPoint {
  return { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 };
}

const GEOHASH = "0123456789bcdefghjkmnpqrstuvwxyz";

/** Decode a geohash to its cell centre; returns null for invalid input. */
export function decodeGeohash(hash: string): LatLngPoint | null {
  const h = hash.toLowerCase();
  if (!h || h.length > 22) return null;
  let even = true;
  const lat: [number, number] = [-90, 90];
  const lng: [number, number] = [-180, 180];
  for (const ch of h) {
    const v = GEOHASH.indexOf(ch);
    if (v < 0) return null;
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lng : lat;
      const mid = (range[0] + range[1]) / 2;
      if ((v >> bit) & 1) range[0] = mid; else range[1] = mid;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lng: (lng[0] + lng[1]) / 2 };
}

function fromPair(text: string | null | undefined): LatLngPoint | null | "range" {
  if (!text) return null;
  const m = PAIR.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return valid(lat, lng) ? { lat, lng } : "range";
}

export function parseLocationLink(input: string): LocationLinkResult {
  const raw = (input || "").trim();
  if (!raw) return { ok: false, reason: "empty" };
  let text = raw;
  try { text = decodeURIComponent(raw.replace(/\+/g, " ")); } catch { /* keep raw */ }

  let outOfRange = false;
  const take = (v: LatLngPoint | null | "range", source: "coordinates" | "waze" | "google"): LocationLinkResult | null => {
    if (v === "range") { outOfRange = true; return null; }
    return v ? { ok: true, point: roundPoint(v), source } : null;
  };

  const lower = text.toLowerCase();
  const isWaze = lower.includes("waze.com");
  const isGoogle = /google\.[a-z.]+\/maps|maps\.google\.|goo\.gl|maps\.app\.goo\.gl/.test(lower);

  if (/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(text)) return { ok: false, reason: "short_link" };

  if (isWaze) {
    const share = /waze\.com\/(?:[a-z-]+\/)?ul\/h([0-9b-hj-km-np-z]{5,22})/i.exec(text);
    if (share) {
      const p = decodeGeohash(share[1]);
      if (p && valid(p.lat, p.lng)) return { ok: true, point: roundPoint(p), source: "waze" };
    }
    for (const re of [/[?&]ll=([^&#]+)/i, /[?&]to=ll\.([^&#]+)/i, /[?&]latlng=([^&#]+)/i, /[?&]from=ll\.([^&#]+)/i]) {
      const m = re.exec(text);
      const r = m && take(fromPair(m[1]), "waze");
      if (r) return r;
    }
    const lat = /[?&]lat=([-+]?\d+(?:\.\d+)?)/i.exec(text);
    const lon = /[?&](?:lon|lng)=([-+]?\d+(?:\.\d+)?)/i.exec(text);
    if (lat && lon) {
      const r = take(valid(Number(lat[1]), Number(lon[1])) ? { lat: Number(lat[1]), lng: Number(lon[1]) } : "range", "waze");
      if (r) return r;
    }
  }

  if (isGoogle || /^https?:\/\//i.test(text)) {
    const place = /!3d([-+]?\d+(?:\.\d+)?)!4d([-+]?\d+(?:\.\d+)?)/.exec(text);
    if (place) {
      const r = take(valid(Number(place[1]), Number(place[2])) ? { lat: Number(place[1]), lng: Number(place[2]) } : "range", "google");
      if (r) return r;
    }
    for (const re of [/[?&](?:q|query|ll|center|destination|daddr)=(?:loc:)?([^&#]+)/i, /@([^/?#]+)/]) {
      const m = re.exec(text);
      const r = m && take(fromPair(m[1]), isWaze ? "waze" : "google");
      if (r) return r;
    }
    if (outOfRange) return { ok: false, reason: "out_of_range" };
    return { ok: false, reason: "not_found" };
  }

  const plain = take(fromPair(text), "coordinates");
  if (plain) return plain;
  return { ok: false, reason: outOfRange ? "out_of_range" : "not_found" };
}

export function locationLinkMessage(reason: Exclude<LocationLinkResult, { ok: true }>["reason"]): string {
  switch (reason) {
    case "empty": return "الصق رابط الموقع أو الإحداثيات أولاً";
    case "short_link": return "الرابط المختصر لا يحتوي الإحداثيات. افتحه ثم انسخ الرابط الكامل من شريط العنوان، أو انسخ الإحداثيات";
    case "out_of_range": return "الإحداثيات خارج النطاق الصحيح";
    default: return "لم أجد إحداثيات في هذا النص. الصق رابط Waze أو Google Maps الكامل أو إحداثيات مثل 33.3152, 44.3661";
  }
}
