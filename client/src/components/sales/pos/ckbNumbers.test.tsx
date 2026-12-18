import { describe, expect, it, vi } from "vitest";
import { soraniAmountInWords, soraniLines, soraniUnits, spellSoraniInteger } from "./ckbNumbers";
import { searchStock, searchStockWithTypeLabels, type PosStockRow } from "./posLogic";

// SaleStockBalance also exports UI: these pure tests need no locale provider.
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: "ar", text: (ar: string) => ar }) }));

describe("Sorani POS display-only wording", () => {
  it.each([0, 1, 2, 3, 12, 125])("keeps existing digits for count %s", (n) => {
    expect(soraniLines(n)).toBe(`${n} جۆر`);
    expect(soraniUnits(n)).toBe(`${n} دانە`);
  });
  it.each([
    ["0", "سفر"], ["1", "یەک"], ["12", "دوازدە"],
    ["25", "بیست و پێنج"], ["125", "سەد و بیست و پێنج"],
    ["25,000", "بیست و پێنج هەزار"], ["1,000,001", "یەک ملیۆن و یەک"],
    ["2,000,000,000", "دوو ملیار"],
  ])("spells %s without changing its value", (input, expected) => {
    expect(spellSoraniInteger(input)).toBe(expected);
  });
  it("uses IQD and the original display rounding", () => {
    expect(soraniAmountInWords(0)).toBe("سفر دیناری عێراقی");
    expect(soraniAmountInWords(25000)).toBe("بیست و پێنج هەزار دیناری عێراقی تەنها");
    expect(soraniAmountInWords(1.5)).toBe("دوو دیناری عێراقی تەنها");
    expect(soraniAmountInWords(-25)).toBe("بیست و پێنج دیناری عێراقی تەنها");
  });
  it.each(["-1", "1.5", "invalid", "9007199254740992"])("leaves unsupported %s unchanged", (input) => {
    expect(spellSoraniInteger(input)).toBe(input);
  });
});

describe("Sorani stock enum search", () => {
  const rows: PosStockRow[] = [
    { id: "enum", name: "Synthetic charger", productType: "accessory", barcode: "111" },
    { id: "name", name: "پاشکۆ Synthetic", productType: "phone", imei: "222" },
    { id: "code", name: "Synthetic spare", productType: "spare_part", barcode: "پاشکۆ" },
  ];
  const labels = { accessory: "پاشکۆ", phone: "مۆبایل", spare_part: "پارچەی یەدەگ" };
  it("matches translated enum fragments with exact-code/name/type priority", () => {
    expect(searchStockWithTypeLabels(rows, "پاشکۆ", labels).map((r) => r.id)).toEqual(["code", "name", "enum"]);
    expect(searchStockWithTypeLabels(rows, "پاش", labels, 1, "accessory")).toEqual([rows[0]]);
  });
  it("preserves rows, Arabic search, ordinary user data and empty-search limits", () => {
    const before = JSON.stringify(rows);
    for (const q of ["إكسسوار", "111", "Synthetic", "", "no match"]) {
      expect(searchStockWithTypeLabels(rows, q, labels, 2)).toEqual(searchStock(rows, q, 2));
    }
    expect(JSON.stringify(rows)).toBe(before);
  });
});
