import { describe, expect, it } from "vitest";
import { escapeReceiptHtml, formatReceiptAmount, generateCustomerPurchaseReceipt } from "../client/src/utils/customerPurchaseReceipt";
import { customerPurchaseCreateInput } from "./customerPurchaseRouter";

const settings: any = {
  storeNameArabic: 'متجر <img src=x onerror="alert(1)">',
  storeNameEnglish: "Lab",
  phone: "",
  address: "",
  storeNumber: "",
  logoUrl: "",
};
const data = {
  receiptNumber: "cpur-<b>1</b>",
  purchaseDate: "2026-11-24",
  sellerName: '<script>alert("seller")</script>',
  sellerPhone: "0770 000 0001",
  sellerIdNumber: '"><svg onload=alert(2)>',
  hasIdPhoto: true,
  deviceName: "iPhone 13",
  model: "iPhone 13",
  color: "أزرق",
  storage: "128GB",
  imei: "356000000000001",
  condition: "good",
  batteryHealth: 86,
  conditionNotes: "<iframe src=https://evil.invalid>",
  currency: "USD",
  amount: 250.5,
  settlement: "payable",
};

describe("customer purchase receipt", () => {
  it("escapes every dynamic value and never embeds the private ID photo", () => {
    const html = generateCustomerPurchaseReceipt(data, settings);
    expect(html).not.toMatch(/<script>alert|<svg onload|<iframe src|<img src=x/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("محفوظة لدى المتجر");
    expect(html).not.toContain("private/");
    expect(html).toContain("356000000000001");
    expect(html).toContain("دين علينا");
  });
  it("keeps currencies apart and marks voided receipts", () => {
    expect(formatReceiptAmount(250.5, "USD")).toContain("250.50");
    expect(formatReceiptAmount(450000, "IQD")).toContain("450,000");
    const html = generateCustomerPurchaseReceipt({ ...data, currency: "IQD", amount: 450000, settlement: "cash", status: "voided", voidReason: "<b>x</b>" }, settings);
    expect(html).toContain("450,000");
    expect(html).toContain("هذا الشراء مُلغى");
    expect(html).not.toContain("<b>x</b>");
    expect(escapeReceiptHtml(`<&>"'`)).toBe("&lt;&amp;&gt;&quot;&#39;");
  });
});

describe("customer purchase create input", () => {
  const base = {
    purchaseDate: "2026-11-24",
    seller: { name: "زبون", phone: "07700000001" },
    device: { productType: "phone", name: "iPhone", imei: "356000000000001" },
    condition: { grade: "good" },
    currency: "IQD", price: 1000, settlement: "cash",
  };
  it("requires IMEI for phones only and maintenance for phones only", () => {
    expect(customerPurchaseCreateInput.safeParse(base).success).toBe(true);
    expect(customerPurchaseCreateInput.safeParse({ ...base, device: { productType: "phone", name: "iPhone" } }).success).toBe(false);
    expect(customerPurchaseCreateInput.safeParse({ ...base, device: { productType: "accessory", name: "شاحن" } }).success).toBe(true);
    expect(customerPurchaseCreateInput.safeParse({ ...base, device: { productType: "accessory", name: "شاحن" }, destination: "maintenance" }).success).toBe(false);
  });
  it("rejects bad phones, zero prices, unknown keys and out-of-range battery", () => {
    expect(customerPurchaseCreateInput.safeParse({ ...base, seller: { name: "زبون", phone: "abc" } }).success).toBe(false);
    expect(customerPurchaseCreateInput.safeParse({ ...base, price: 0 }).success).toBe(false);
    expect(customerPurchaseCreateInput.safeParse({ ...base, supplierId: "x" }).success).toBe(false);
    expect(customerPurchaseCreateInput.safeParse({ ...base, condition: { grade: "good", batteryHealth: 101 } }).success).toBe(false);
    expect(customerPurchaseCreateInput.safeParse({ ...base, device: { ...base.device, imei: "12" } }).success).toBe(false);
  });
});
