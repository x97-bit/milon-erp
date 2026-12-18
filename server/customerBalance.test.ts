import { describe, expect, it } from "vitest";
import { checkoutBalance } from "./customerBalance";
const current = {
  id: "account",
  status: "active",
  totalAmount: "350000.00",
  paidAmount: "100000.00",
  remainingAmount: "250000.00",
};
describe("customer checkout receipt snapshot", () => {
  it("protects invisible values without granting the cashier access to a balance", () => {
    const hidden = checkoutBalance([current], "shop", "p", false);
    expect(hidden.remaining).toBeNull();
    expect(hidden.version).toMatch(/^[a-f0-9]{64}$/);
    expect(checkoutBalance([current], "shop", "p", true)).toEqual({
      ...hidden,
      remaining: 250000,
    });
  });
  it("changes after another till pays, changes account or changes store", () => {
    const sig = checkoutBalance([current], "shop", "p", true).version;
    for (const alternative of [
      checkoutBalance(
        [{ ...current, paidAmount: "150000.00", remainingAmount: "200000.00" }],
        "shop",
        "p",
        true,
      ),
      checkoutBalance([current], "elsewhere", "p", true),
      checkoutBalance([current], "shop", "other", true),
      checkoutBalance([], "shop", "p", true),
    ])
      expect(alternative.version).not.toEqual(sig);
  });
  it("distinguishes a verified empty account from conflict and invalid IQD", () => {
    expect(checkoutBalance([], "s", "p", true).remaining).toBe(0);
    expect(() => checkoutBalance([current, current], "s", "p", true)).toThrow();
    expect(() =>
      checkoutBalance(
        [{ ...current, remainingAmount: "0.01" }],
        "s",
        "p",
        true,
      ),
    ).toThrow();
  });
});
