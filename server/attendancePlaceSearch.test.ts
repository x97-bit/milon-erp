import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./_core/env", () => ({ ENV: { forgeApiUrl: "https://forge.example.test/", forgeApiKey: "srv-secret-key" } }));
import { __resetPlaceSearchThrottle, PlaceSearchUnavailable, searchPlaces } from "./attendance/placeSearch";

type Call = { url: string; headers?: Record<string, string> };
function fakeFetch(routes: Array<(url: string) => { status: number; body: unknown } | null>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, headers: init?.headers });
    for (const r of routes) {
      const hit = r(url);
      if (hit) {
        if (hit.status === -1) throw new Error("network down");
        return { ok: hit.status >= 200 && hit.status < 300, status: hit.status, json: async () => hit.body };
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  return { impl, calls };
}
const googleOk = (results: unknown[]) => ({ status: 200, body: { status: results.length ? "OK" : "ZERO_RESULTS", results } });

describe("searchPlaces (server-side store location search)", () => {
  beforeEach(() => __resetPlaceSearchThrottle());
  afterEach(() => vi.useRealTimers());

  it("uses the maps service text search with the server key, Arabic + Iraq bias, near the map centre", async () => {
    const { impl, calls } = fakeFetch([
      (u) => u.includes("/place/textsearch/json") ? googleOk([
        { name: "ساحة الفارس العربي", formatted_address: "الكرخ، بغداد", geometry: { location: { lat: 33.31522049, lng: 44.36607051 } } },
        { name: "ساحة الفارس العربي", formatted_address: "الكرخ، بغداد", geometry: { location: { lat: 33.315221, lng: 44.366071 } } },
        { name: "بلا موقع", geometry: {} },
      ]) : null,
    ]);
    const hits = await searchPlaces("  ساحة   الفارس العربي ", { lat: 33.3, lng: 44.4 }, impl as any);
    expect(hits).toEqual([{ label: "ساحة الفارس العربي، الكرخ، بغداد", lat: 33.31522, lng: 44.366071, source: "google" }]);
    expect(calls).toHaveLength(1);
    const u = new URL(calls[0].url);
    expect(u.origin + u.pathname).toBe("https://forge.example.test/v1/maps/proxy/maps/api/place/textsearch/json");
    expect(u.searchParams.get("query")).toBe("ساحة الفارس العربي");
    expect(u.searchParams.get("language")).toBe("ar");
    expect(u.searchParams.get("region")).toBe("iq");
    expect(u.searchParams.get("location")).toBe("33.3,44.4");
    expect(u.searchParams.get("key")).toBe("srv-secret-key");
  });

  it("falls back to geocoding, then to OpenStreetMap (Iraq only, identified User-Agent)", async () => {
    const { impl, calls } = fakeFetch([
      (u) => u.includes("/place/textsearch/json") ? googleOk([]) : null,
      (u) => u.includes("/geocode/json") ? { status: 500, body: {} } : null,
      (u) => u.startsWith("https://nominatim.openstreetmap.org/search") ? { status: 200, body: [
        { display_name: "شارع الربيعي، حي المثنى، بغداد الجديدة", lat: "33.3240612", lon: "44.4505134" },
        { display_name: "خارج", lat: "0", lon: "0" },
      ] } : null,
    ]);
    const hits = await searchPlaces("شارع الربيعي", undefined, impl as any);
    expect(hits).toEqual([{ label: "شارع الربيعي، حي المثنى، بغداد الجديدة", lat: 33.324061, lng: 44.450513, source: "osm" }]);
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/v1/maps/proxy/maps/api/place/textsearch/json",
      "/v1/maps/proxy/maps/api/geocode/json",
      "/search",
    ]);
    const geo = new URL(calls[1].url);
    expect(geo.searchParams.get("components")).toBe("country:IQ");
    const osm = new URL(calls[2].url);
    expect(osm.searchParams.get("countrycodes")).toBe("iq");
    expect(osm.searchParams.get("accept-language")).toBe("ar");
    expect(osm.searchParams.get("key")).toBeNull();
    expect(calls[2].headers?.["User-Agent"]).toMatch(/^MilonERP\/1\.0/);
  });

  it("returns [] when providers answer with nothing, and throws PlaceSearchUnavailable when all are down", async () => {
    const empty = fakeFetch([
      (u) => u.includes("forge.example.test") ? googleOk([]) : null,
      (u) => u.includes("nominatim") ? { status: 200, body: [] } : null,
    ]);
    await expect(searchPlaces("مكان", undefined, empty.impl as any)).resolves.toEqual([]);
    const down = fakeFetch([(u) => ({ status: -1, body: null })]);
    const err = await searchPlaces("مكان", undefined, down.impl as any).catch((e) => e);
    expect(err).toBeInstanceOf(PlaceSearchUnavailable);
    expect(String(err.message)).not.toContain("srv-secret-key");
  });

  it("ignores too-short queries without calling any provider", async () => {
    const { impl } = fakeFetch([]);
    await expect(searchPlaces(" a ", undefined, impl as any)).resolves.toEqual([]);
    expect(impl).not.toHaveBeenCalled();
  });

  it("throttles OpenStreetMap to one request per second across callers", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const times: number[] = [];
    const impl = vi.fn(async (url: string) => {
      if (url.includes("forge.example.test")) return { ok: false, status: 503, json: async () => ({}) };
      times.push(Date.now());
      return { ok: true, status: 200, json: async () => [] };
    });
    const a = searchPlaces("الكرادة", undefined, impl as any);
    const b = searchPlaces("المنصور", undefined, impl as any);
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([a, b]);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1100);
  });
});
