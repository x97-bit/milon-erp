import { describe, expect, it } from "vitest";
import { decodeGeohash, locationLinkMessage, parseLocationLink, roundPoint } from "../client/src/lib/attendance/locationLink";

const STORE = { lat: 33.3152, lng: 44.3661 };

function point(input: string) {
  const r = parseLocationLink(input);
  if (!r.ok) throw new Error(`expected a point for ${input}, got ${r.reason}`);
  return r;
}

describe("store location link parser (map picker paste box)", () => {
  it("reads plain coordinates in common written forms", () => {
    expect(point("33.3152, 44.3661")).toMatchObject({ point: STORE, source: "coordinates" });
    expect(point("33.3152,44.3661").point).toEqual(STORE);
    expect(point("  33.315200 ,  44.366100 ").point).toEqual(STORE);
    expect(point("-33.8688, 151.2093").point).toEqual({ lat: -33.8688, lng: 151.2093 });
  });

  it("reads Waze links: ll=, to=ll., navigate links and share links with a geohash", () => {
    expect(point("https://waze.com/ul?ll=33.3152%2C44.3661&navigate=yes")).toMatchObject({ point: STORE, source: "waze" });
    expect(point("https://www.waze.com/ar/live-map/directions?to=ll.33.3152%2C44.3661").point).toEqual(STORE);
    expect(point("https://www.waze.com/live-map/directions?navigate=yes&to=ll.33.3152,44.3661&from=place.x").point).toEqual(STORE);
    const share = point("https://waze.com/ul/hsvzt98f7j5");
    expect(share.source).toBe("waze");
    expect(Math.abs(share.point.lat - STORE.lat)).toBeLessThan(0.00002);
    expect(Math.abs(share.point.lng - STORE.lng)).toBeLessThan(0.00002);
  });

  it("reads Google Maps links: @lat,lng, q=, query=, and the !3d!4d place pin (preferred over the camera)", () => {
    expect(point("https://www.google.com/maps/@33.3152,44.3661,17z")).toMatchObject({ point: STORE, source: "google" });
    expect(point("https://maps.google.com/?q=33.3152,44.3661").point).toEqual(STORE);
    expect(point("https://www.google.com/maps/search/?api=1&query=33.3152%2C44.3661").point).toEqual(STORE);
    expect(point("https://www.google.com/maps/place/Milon/@33.3100,44.3600,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d33.3152!4d44.3661").point).toEqual(STORE);
  });

  it("explains short links instead of guessing, and rejects text without coordinates", () => {
    expect(parseLocationLink("https://maps.app.goo.gl/AbCdEf123")).toEqual({ ok: false, reason: "short_link" });
    expect(parseLocationLink("goo.gl/maps/xyz")).toEqual({ ok: false, reason: "short_link" });
    expect(parseLocationLink("")).toEqual({ ok: false, reason: "empty" });
    expect(parseLocationLink("ميلون ستور بغداد")).toEqual({ ok: false, reason: "not_found" });
    expect(parseLocationLink("https://example.com/store")).toEqual({ ok: false, reason: "not_found" });
    expect(parseLocationLink("0, 0")).toMatchObject({ ok: false });
    expect(parseLocationLink("95.1, 44.3")).toEqual({ ok: false, reason: "out_of_range" });
    for (const reason of ["empty", "short_link", "out_of_range", "not_found"] as const) {
      expect(locationLinkMessage(reason)).toMatch(/[\u0600-\u06FF]/);
    }
  });

  it("decodes geohashes and rounds to the stored 6-decimal precision", () => {
    const p = decodeGeohash("svzt98f7j5")!;
    expect(Math.abs(p.lat - 33.3152)).toBeLessThan(0.00001);
    expect(Math.abs(p.lng - 44.3661)).toBeLessThan(0.00001);
    expect(decodeGeohash("svzt98a")).toBeNull(); // 'a' is not a geohash character
    expect(roundPoint({ lat: 33.31520049, lng: 44.36609951 })).toEqual({ lat: 33.3152, lng: 44.3661 });
  });
});
