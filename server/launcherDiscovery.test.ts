import { describe, expect, it } from "vitest";
import { allNavItems } from "../client/src/config/storeNavigation";
import { normalizeAppSearch, rankAppMatch, suggestApps } from "../client/src/lib/launcherDiscovery";

describe("local launcher app discovery", () => {
  it("normalizes Arabic hamza, diacritics, whitespace, and Persian yeh", () => {
    expect(normalizeAppSearch("  إِعدادات   المَبيعات ")).toBe("اعدادات المبيعات");
    expect(normalizeAppSearch("كشوفات یومیة")).toBe("كشوفات يوميه");
  });

  it("ranks an exact label ahead of a prefix, a word prefix, then an infix", () => {
    expect(rankAppMatch({ label: "المبيعات", labelEn: "Sales" }, "sales")).toBe(0);
    expect(rankAppMatch({ label: "البيع", labelEn: "Sales reports" }, "sale")).toBe(1);
    expect(rankAppMatch({ label: "بيع جديد", labelEn: "New sale" }, "sale")).toBe(2);
    expect(rankAppMatch({ label: "بيع جديد", labelEn: "New sale" }, "ew sa")).toBe(3);
  });

  it("searches bilingual labels and returns only supplied, accessible entries", () => {
    const allowed = allNavItems.filter((item) => item.href !== "/admin" && item.href !== "/dashboard");
    expect(suggestApps(allowed, "staff accounts")).toEqual([]);
    expect(suggestApps(allowed, "SALE").map((item) => item.href)).toEqual(["/sales", "/new-sale"]);
    expect(suggestApps(allowed, "إعدادات").map((item) => item.href)).toEqual(["/settings"]);
    expect(suggestApps(allowed, "   ")).toEqual([]);
    expect(suggestApps(allowed, "sale", 1)).toHaveLength(1);
  });

  it("restricts suggestions to the selected category's supplied entries", () => {
    const daily = allNavItems.filter((item) => ["/sales", "/new-sale", "/inventory"].includes(item.href));
    expect(suggestApps(daily, "cash")).toEqual([]);
    expect(suggestApps(daily, "sale").map((item) => item.href)).toEqual(["/sales", "/new-sale"]);
  });
});
