import { describe, expect, it } from "vitest";
import {
  amountInWords,
  applyKeypadKey,
  arabicLines,
  arabicUnits,
  cashChange,
  computeSaleTotals,
  digitsOnly,
  findByExactCode,
  installmentMonthly,
  maxSellable,
  productDetail,
  productImageSrc,
  searchStock,
  unitCost,
} from "../client/src/components/sales/pos/posLogic";

describe("cashier totals mirror the server", () => {
  const lines = [
    { priceDinar: 750, quantity: 2 },
    { priceDinar: 2000, quantity: 3 },
    { priceDinar: 500 },
  ];

  it("multiplies unit price by quantity and counts units", () => {
    expect(computeSaleTotals(lines, "fixed", 0)).toEqual({ subtotal: 8000, units: 6, discount: 0, net: 8000 });
  });

  it("caps a fixed discount at the subtotal and rounds a percentage to the dinar", () => {
    expect(computeSaleTotals(lines, "fixed", 99_999).discount).toBe(8000);
    expect(computeSaleTotals([{ priceDinar: 333, quantity: 1 }], "percentage", 10)).toMatchObject({ discount: 33, net: 300 });
    expect(computeSaleTotals(lines, "percentage", 150).net).toBe(0);
  });

  it("computes change or the shortfall for a cash counter", () => {
    expect(cashChange(25_000, null)).toEqual({ kind: "none" });
    expect(cashChange(25_000, 30_000)).toEqual({ kind: "change", amount: 5000 });
    expect(cashChange(25_000, 25_000)).toEqual({ kind: "change", amount: 0 });
    expect(cashChange(25_000, 20_000)).toEqual({ kind: "short", amount: 5000 });
  });

  it("matches the server's monthly instalment ceil((net - down) / months)", () => {
    expect(installmentMonthly(100_000, 10_000, 3)).toBe(30_000);
    expect(installmentMonthly(100_000, 0, 3)).toBe(33_334);
    expect(installmentMonthly(100_000, 0, 0)).toBeNull();
  });
});

describe("stock helpers", () => {
  const rows = [
    { id: "1", name: "ايفون 15 برو", productType: "phone", imei: "356789012345678", quantity: 1, color: "أسود", storage: "256GB" },
    { id: "2", name: "شاحن أصلي 20W", productType: "accessory", barcode: "6900001", quantity: 10, reservedQuantity: 3, totalCostDinar: 9000, purchasePriceDinar: 8000 },
    { id: "3", name: "كفر ايفون", productType: "accessory", quantity: 4, purchasePriceDinar: 2500 },
    { id: "4", name: "شاشة سامسونج", model: "A55", productType: "spare_part", quantity: 2 },
  ];

  it("excludes reserved units and limits phones to one", () => {
    expect(maxSellable(rows[1])).toBe(7);
    expect(maxSellable(rows[0])).toBe(1);
    expect(maxSellable(undefined)).toBe(0);
  });

  it("uses landed cost first for the below-cost warning", () => {
    expect(unitCost(rows[1])).toBe(9000);
    expect(unitCost(rows[2])).toBe(2500);
    expect(unitCost(rows[3])).toBe(0);
  });

  it("finds exact IMEI or barcode scans", () => {
    expect(findByExactCode(rows, " 356789012345678 ")?.id).toBe("1");
    expect(findByExactCode(rows, "6900001")?.id).toBe("2");
    expect(findByExactCode(rows, "69000")).toBeUndefined();
  });

  it("ranks exact codes, then name prefixes, then other matches, and filters by type", () => {
    expect(searchStock(rows, "ايفون").map((row) => row.id)).toEqual(["1", "3"]);
    expect(searchStock(rows, "a55").map((row) => row.id)).toEqual(["4"]);
    expect(searchStock(rows, "345678").map((row) => row.id)).toEqual(["1"]);
    expect(searchStock(rows, "", 8, "accessory").map((row) => row.id)).toEqual(["2", "3"]);
    expect(searchStock(rows, "قطع غيار").map((row) => row.id)).toEqual(["4"]);
  });

  it("describes a phone by colour, storage and IMEI tail", () => {
    expect(productDetail(rows[0])).toBe("أسود · 256GB · IMEI …345678");
    expect(productDetail(rows[1])).toBe("إكسسوار");
  });
});

describe("keypad entry", () => {
  it("builds numbers, ignores leading zeros and caps at 10 digits", () => {
    let entry = "";
    for (const key of ["0", "2", "5", "000"]) entry = applyKeypadKey(entry, key);
    expect(entry).toBe("25000");
    expect(applyKeypadKey("25000", "back")).toBe("2500");
    expect(applyKeypadKey("25000", "clear")).toBe("");
    expect(applyKeypadKey("", "000")).toBe("");
    expect(applyKeypadKey("1234567890", "1")).toBe("1234567890");
    expect(applyKeypadKey("12345678", "000")).toBe("12345678");
  });

  it("accepts Arabic-Indic digits typed on Arabic keyboards", () => {
    expect(digitsOnly("٢٥٬٠٠٠")).toBe("25000");
    expect(digitsOnly("۱۲۳")).toBe("123");
    expect(digitsOnly("007")).toBe("7");
    expect(digitsOnly("12a34", 3)).toBe("123");
  });
});

describe("Arabic wording", () => {
  it("writes Iraqi dinar amounts in words", () => {
    expect(amountInWords(0)).toBe("صفر دينار عراقي");
    expect(amountInWords(25_000)).toBe("خمسة وعشرون ألف دينار عراقي فقط لا غير");
    expect(amountInWords(1_000)).toBe("ألف دينار عراقي فقط لا غير");
    expect(amountInWords(2_000)).toBe("ألفان دينار عراقي فقط لا غير");
    expect(amountInWords(3_500)).toBe("ثلاثة آلاف وخمسمائة دينار عراقي فقط لا غير");
    expect(amountInWords(200_000)).toBe("مئتا ألف دينار عراقي فقط لا غير");
    expect(amountInWords(101_000)).toBe("مائة وواحد ألف دينار عراقي فقط لا غير");
    expect(amountInWords(1_250_000)).toBe("مليون ومئتان وخمسون ألف دينار عراقي فقط لا غير");
    expect(amountInWords(11_000)).toBe("أحد عشر ألف دينار عراقي فقط لا غير");
  });

  it("agrees item and piece counts with the number", () => {
    expect([1, 2, 3, 10, 11, 103].map(arabicLines)).toEqual(["صنف واحد", "صنفان", "3 أصناف", "10 أصناف", "11 صنفاً", "103 أصناف"]);
    expect([1, 2, 5, 21].map(arabicUnits)).toEqual(["قطعة واحدة", "قطعتان", "5 قطع", "21 قطعة"]);
  });
});

describe("product photos", () => {
  it("accepts stored, absolute and inline image addresses only", () => {
    expect(productImageSrc("/manus-storage/products/a_1.webp")).toBe("/manus-storage/products/a_1.webp");
    expect(productImageSrc(" https://cdn.example.com/p.png ")).toBe("https://cdn.example.com/p.png");
    expect(productImageSrc("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(productImageSrc("blob:https://x-milon.com/123")).toBe("blob:https://x-milon.com/123");
    for (const bad of [null, undefined, "", "   ", "javascript:alert(1)", "//evil.example/p.png", "data:text/html;base64,AA", "data:image/svg+xml;base64,AA", "p.png"]) {
      expect(productImageSrc(bad as any)).toBeNull();
    }
  });
});
