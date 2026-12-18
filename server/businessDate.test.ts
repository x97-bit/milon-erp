import { describe, expect, it } from "vitest";
import {
  addBusinessDays,
  BUSINESS_TIME_ZONE,
  businessDate,
  businessDayEndUtcExclusive,
  businessDayStartUtc,
  businessMonthStart,
} from "../shared/businessDate";
import { discountFactorFor } from "./discountFactor";

/**
 * Fix 7 of the accounting review: business dates follow the Baghdad calendar,
 * not the server's UTC clock. Between 00:00 and 03:00 Baghdad time the UTC
 * date is still yesterday, which used to date expenses, payroll and journal
 * lines one day early.
 */
describe("Baghdad business calendar", () => {
  it("uses Asia/Baghdad", () => {
    expect(BUSINESS_TIME_ZONE).toBe("Asia/Baghdad");
  });

  it("moves to the next day at 00:00 Baghdad (21:00 UTC), not at UTC midnight", () => {
    expect(businessDate(new Date("2026-10-10T20:59:59.999Z"))).toBe("2026-10-10");
    expect(businessDate(new Date("2026-10-10T21:00:00.000Z"))).toBe("2026-10-11");
    // 01:30 Baghdad: UTC calendar still says the 10th.
    expect(new Date("2026-10-10T22:30:00Z").toISOString().slice(0, 10)).toBe("2026-10-10");
    expect(businessDate(new Date("2026-10-10T22:30:00Z"))).toBe("2026-10-11");
  });

  it("agrees with the platform time-zone database for every hour of a year", () => {
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit" });
    const start = Date.UTC(2026, 0, 1);
    for (let hour = 0; hour < 366 * 24; hour += 1) {
      const instant = start + hour * 3_600_000;
      expect(businessDate(instant)).toBe(formatter.format(instant));
    }
  });

  it("converts a business day into its UTC bounds", () => {
    expect(businessDayStartUtc("2026-10-11").toISOString()).toBe("2026-10-10T21:00:00.000Z");
    expect(businessDayEndUtcExclusive("2026-10-11").toISOString()).toBe("2026-10-11T21:00:00.000Z");
    // Every instant of the day maps back to the same business date.
    expect(businessDate(businessDayStartUtc("2026-10-11"))).toBe("2026-10-11");
    expect(businessDate(businessDayEndUtcExclusive("2026-10-11").getTime() - 1)).toBe("2026-10-11");
  });

  it("adds days across month and year ends and leap days", () => {
    expect(addBusinessDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addBusinessDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addBusinessDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addBusinessDays("2026-10-11", -7)).toBe("2026-10-04");
    expect(addBusinessDays("2026-10-11", 30)).toBe("2026-11-10");
    expect(businessMonthStart("2026-10-11")).toBe("2026-10-01");
  });

  it("rejects malformed dates instead of producing a wrong day", () => {
    expect(() => businessDayStartUtc("11/10/2026")).toThrow(RangeError);
    expect(() => businessDate(Number.NaN)).toThrow(RangeError);
  });
});

/** Fix 6: the invoice discount is shared across its items' revenue and profit. */
describe("invoice discount allocation", () => {
  it("returns the paid share of the list price", () => {
    expect(discountFactorFor({ subtotalDinar: 30_000, totalPriceDinar: 25_000, discountAmount: 5_000 })).toBeCloseTo(25_000 / 30_000, 12);
  });

  it("is neutral without a discount", () => {
    expect(discountFactorFor({ subtotalDinar: 30_000, totalPriceDinar: 30_000, discountAmount: 0 })).toBe(1);
    expect(discountFactorFor({ subtotalDinar: null, totalPriceDinar: 30_000, discountAmount: null })).toBe(1);
  });

  it("falls back to total + discount for legacy rows without a subtotal", () => {
    expect(discountFactorFor({ subtotalDinar: 0, totalPriceDinar: 25_000, discountAmount: 5_000 })).toBeCloseTo(25_000 / 30_000, 12);
  });

  it("makes item profit reconcile with the invoice gross profit", () => {
    // Two chargers at 15,000 list (cost 6,000 each) with a 5,000 invoice discount.
    const factor = discountFactorFor({ subtotalDinar: 30_000, totalPriceDinar: 25_000, discountAmount: 5_000 });
    const itemProfit = 2 * Math.round(15_000 * factor - 6_000);
    expect(itemProfit).toBe(25_000 - 12_000);
  });

  it("never goes negative for a discount larger than the base", () => {
    expect(discountFactorFor({ subtotalDinar: 1_000, totalPriceDinar: 0, discountAmount: 5_000 })).toBe(0);
  });
});
