import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "client/src/pages/SupplierPurchases.tsx"), "utf8");

describe("supplier payment UI contract", () => {
  it("keeps the supplier settlement action visible from the purchases header", () => {
    expect(source).toContain("تسديد مورد");
    expect(source).toContain("setShowPaymentForm(true)");
  });

  it("requires choosing the supplier and supports documented cash or transfer settlement", () => {
    expect(source).toContain('id="supplier-payment-supplier"');
    expect(source).toContain('id="supplier-payment-method"');
    expect(source).toContain('value="cash"');
    expect(source).toContain('value="bank_transfer"');
    expect(source).toContain('id="supplier-payment-reference"');
  });
});
