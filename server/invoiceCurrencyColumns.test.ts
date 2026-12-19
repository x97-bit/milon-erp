import { describe, expect, it } from "vitest";
import { generatePDFHTML } from "@/components/InvoiceModal";

// Synthetic data only. UIX-06 (Phase E Batch 4): the customer invoice must show
// each currency that was recorded, never convert and never add IQD to USD.
const base: any = { id: "synthetic-sale", invoiceNumber: "11", sellerName: "Synthetic seller", customerName: "Synthetic buyer", saleDate: "2026-11-25" };
const html = (entry: any) => generatePDFHTML({ ...base, ...entry }, {} as any, "", undefined, false);

describe("UIX-06 invoice shows IQD and USD amounts separately", () => {
  it("a USD-only sale prints the USD amount and no fake 0 IQD total", () => {
    const out = html({ priceDinar: 0, priceUSD: 120.49, items: [{ name: "Synthetic USD item", priceDinar: 0, priceUSD: 120.49, quantity: 1 }] });
    expect(out).toContain("$120.49");
    expect(out).not.toContain("0 IQD");
  });
  it("a dual-currency sale prints both totals, each in its own currency, with no conversion", () => {
    const out = html({
      priceDinar: 200_000, priceUSD: 50,
      items: [
        { name: "Synthetic IQD item", priceDinar: 200_000, priceUSD: 0, quantity: 1 },
        { name: "Synthetic USD item", priceDinar: 0, priceUSD: 50, quantity: 1 },
      ],
    });
    expect(out).toContain("200,000 IQD");
    expect(out).toContain("$50.00");
    expect(out).not.toContain("250,000");
    expect(out).not.toContain("$200,050");
    expect(out).toContain("الإجمالي النهائي (IQD)");
    expect(out).toContain("الإجمالي النهائي (USD)");
  });
  it("USD line price is quantity-aware and keeps cents", () => {
    const out = html({ priceDinar: 0, priceUSD: 241, items: [{ name: "Synthetic USD item", priceDinar: 0, priceUSD: 120.5, quantity: 2 }] });
    expect(out).toContain("$120.50");
    expect(out).toContain("$241.00");
  });
  it("an IQD-only sale is unchanged: no USD column or USD total", () => {
    const out = html({ priceDinar: 100_000, priceUSD: 0, items: [{ name: "Synthetic item", priceDinar: 100_000, priceUSD: 0, quantity: 1 }] });
    expect(out).toContain("100,000 IQD");
    expect(out).not.toContain("USD");
    expect(out).not.toContain("$");
  });
  it("a sale with no recorded amount still prints 0 IQD", () => {
    const out = html({ priceDinar: 0, priceUSD: 0, items: [{ name: "Synthetic item", priceDinar: 0, priceUSD: 0, quantity: 1 }] });
    expect(out).toContain("0 IQD");
  });
});
