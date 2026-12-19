import { describe, expect, it } from "vitest";
import {
  ADMIN_EMPTY_DATE,
  formatAdminDate,
  formatAdminDateTime,
  formatAdminShortDay,
  formatAdminTime,
} from "../client/src/lib/adminDateFormat";

// Bidi / formatting marks that Intl inserts for ar-IQ and that break copy/paste and column alignment.
const BIDI_MARKS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;

describe("super-admin date format (Baghdad, DD/MM/YYYY HH:mm)", () => {
  it("formats a UTC instant on the Baghdad calendar with a 24-hour clock", () => {
    const v = "2026-11-28T19:15:07Z"; // 22:15 Baghdad
    expect(formatAdminDate(v)).toBe("28/11/2026");
    expect(formatAdminDateTime(v)).toBe("28/11/2026 22:15");
    expect(formatAdminTime(v)).toBe("22:15");
    expect(formatAdminTime(v, true)).toBe("22:15:07");
    expect(formatAdminShortDay(v)).toBe("28/11");
  });

  it("moves to the next Baghdad day after 21:00 UTC", () => {
    const v = new Date("2026-11-28T21:30:00Z");
    expect(formatAdminDate(v)).toBe("29/11/2026");
    expect(formatAdminDateTime(v)).toBe("29/11/2026 00:30");
    expect(formatAdminDateTime(v.getTime())).toBe("29/11/2026 00:30");
  });

  it("reorders a plain YYYY-MM-DD business day without shifting it", () => {
    expect(formatAdminDate("2026-11-28")).toBe("28/11/2026");
    expect(formatAdminShortDay("2026-01-05")).toBe("05/01");
  });

  it("returns a dash for missing or invalid values and never throws", () => {
    for (const v of [null, undefined, "", "not-a-date", Number.NaN, {}, new Date("x")]) {
      expect(formatAdminDate(v)).toBe(ADMIN_EMPTY_DATE);
      expect(formatAdminDateTime(v)).toBe(ADMIN_EMPTY_DATE);
      expect(formatAdminTime(v)).toBe(ADMIN_EMPTY_DATE);
      expect(formatAdminShortDay(v)).toBe("");
    }
  });

  it("uses Latin digits only and no bidi marks", () => {
    const out = [
      formatAdminDate("2026-03-09T08:05:00Z"),
      formatAdminDateTime("2026-03-09T08:05:00Z"),
      formatAdminTime("2026-03-09T08:05:00Z", true),
    ].join(" ");
    expect(out).toBe("09/03/2026 09/03/2026 11:05 11:05:00");
    expect(out).not.toMatch(BIDI_MARKS);
    expect(out).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
  });

  it("does not depend on the process time zone", () => {
    const previous = process.env.TZ;
    const results: string[] = [];
    try {
      for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo", "Asia/Baghdad"]) {
        process.env.TZ = tz;
        results.push(formatAdminDateTime("2026-11-28T21:30:00Z") + "|" + formatAdminDate("2026-11-28"));
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
    expect(new Set(results)).toEqual(new Set(["29/11/2026 00:30|28/11/2026"]));
  });
});
