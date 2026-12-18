/**
 * Server-side place search for the owner's store-location map picker.
 *
 * The browser never talks to a maps API directly: the owner types an area, street or shop name,
 * the server asks a provider and returns at most 5 points. Providers, in order:
 *   1. Manus maps service with the server key (Google Places text search, then Geocoding), Iraq bias.
 *   2. OpenStreetMap Nominatim (Iraq only), throttled to 1 request/second as its usage policy asks.
 * Keys never leave the server and never appear in errors or logs.
 */
import { ENV } from "../_core/env";

export type PlaceHit = { label: string; lat: number; lng: number; source: "google" | "osm" };
export type LatLng = { lat: number; lng: number };

type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const TIMEOUT_MS = 8000;
const MAX_HITS = 5;
const OSM_USER_AGENT = "MilonERP/1.0 (+https://x-milon.com; store location picker)";

function validPoint(lat: unknown, lng: unknown): lat is number {
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function clean(label: unknown, fallback: string) {
  const s = typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
  return (s || fallback).slice(0, 160);
}

function dedupe(hits: PlaceHit[]): PlaceHit[] {
  const seen = new Set<string>();
  const out: PlaceHit[] = [];
  for (const h of hits) {
    const k = `${h.lat.toFixed(4)},${h.lng.toFixed(4)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
    if (out.length >= MAX_HITS) break;
  }
  return out;
}

async function getJson(fetchImpl: FetchLike, url: string, headers?: Record<string, string>): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new Error(`http_${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

type GoogleResult = { name?: string; formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } };

function googleHits(body: unknown): PlaceHit[] {
  const b = body as { status?: string; results?: GoogleResult[] } | null;
  if (!b || !Array.isArray(b.results)) return [];
  const hits: PlaceHit[] = [];
  for (const r of b.results) {
    const lat = r.geometry?.location?.lat;
    const lng = r.geometry?.location?.lng;
    if (!validPoint(lat, lng)) continue;
    const addr = clean(r.formatted_address, "");
    const name = clean(r.name, "");
    const label = name && addr && !addr.startsWith(name) ? `${name}، ${addr}` : (addr || name || "موقع");
    hits.push({ label: label.slice(0, 160), lat: round6(lat), lng: round6(lng as number), source: "google" });
  }
  return hits;
}

async function searchGoogle(fetchImpl: FetchLike, query: string, near?: LatLng): Promise<PlaceHit[] | null> {
  const base = ENV.forgeApiUrl.replace(/\/+$/, "");
  const key = ENV.forgeApiKey;
  if (!base || !key) return null;
  const common = { language: "ar", region: "iq", key };
  const text = new URLSearchParams({ ...common, query });
  if (near) { text.set("location", `${near.lat},${near.lng}`); text.set("radius", "50000"); }
  const textHits = googleHits(await getJson(fetchImpl, `${base}/v1/maps/proxy/maps/api/place/textsearch/json?${text}`));
  if (textHits.length) return textHits;
  const geo = new URLSearchParams({ ...common, address: query, components: "country:IQ" });
  return googleHits(await getJson(fetchImpl, `${base}/v1/maps/proxy/maps/api/geocode/json?${geo}`));
}

let osmChain: Promise<unknown> = Promise.resolve();
let osmLast = 0;
/** Nominatim usage policy: at most one request per second for the whole application. */
function osmThrottle<T>(fn: () => Promise<T>): Promise<T> {
  const run = osmChain.then(async () => {
    const wait = osmLast + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    osmLast = Date.now();
    return fn();
  });
  osmChain = run.catch(() => undefined);
  return run;
}

async function searchOsm(fetchImpl: FetchLike, query: string, near?: LatLng): Promise<PlaceHit[]> {
  const p = new URLSearchParams({ format: "jsonv2", limit: String(MAX_HITS), countrycodes: "iq", "accept-language": "ar", q: query });
  if (near) {
    const d = 0.5; // ~50 km box, a preference only (bounded=0)
    p.set("viewbox", `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
  }
  const body = await osmThrottle(() => getJson(fetchImpl, `https://nominatim.openstreetmap.org/search?${p}`, { "User-Agent": OSM_USER_AGENT, "Accept-Language": "ar" }));
  if (!Array.isArray(body)) return [];
  const hits: PlaceHit[] = [];
  for (const r of body as Array<{ display_name?: string; lat?: string; lon?: string }>) {
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!validPoint(lat, lng)) continue;
    hits.push({ label: clean(r.display_name, "موقع"), lat: round6(lat), lng: round6(lng), source: "osm" });
  }
  return hits;
}

export class PlaceSearchUnavailable extends Error {
  constructor() { super("place_search_unavailable"); }
}

/**
 * Returns up to 5 places for the query. Empty array = nothing found.
 * Throws PlaceSearchUnavailable only when every provider failed (network/timeouts/denied).
 */
export async function searchPlaces(query: string, near?: LatLng, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<PlaceHit[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 120);
  if (q.length < 2) return [];
  const nearOk = near && validPoint(near.lat, near.lng) ? near : undefined;
  let anyProviderAnswered = false;
  try {
    const g = await searchGoogle(fetchImpl, q, nearOk);
    if (g) {
      anyProviderAnswered = true;
      if (g.length) return dedupe(g);
    }
  } catch {
    // fall through to OpenStreetMap; never surface provider URLs or keys
  }
  try {
    const o = await searchOsm(fetchImpl, q, nearOk);
    return dedupe(o);
  } catch {
    if (anyProviderAnswered) return [];
    throw new PlaceSearchUnavailable();
  }
}

/** Test hook: reset the OpenStreetMap throttle between tests. */
export function __resetPlaceSearchThrottle() {
  osmChain = Promise.resolve();
  osmLast = 0;
}
