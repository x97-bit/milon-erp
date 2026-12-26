import { describe, expect, it } from "vitest";
import { assertInventoryReservationAvailable } from "./maintenancePartRequest";

describe("XM-06-06 reservation balance validation", () => {
  it.each([
    { quantity: 2.5, reservedQuantity: 0 },
    { quantity: 3, reservedQuantity: 0.5 },
    { quantity: 3, reservedQuantity: -1 },
    { quantity: -1, reservedQuantity: 0 },
    { quantity: 3, reservedQuantity: 4 },
    { quantity: Number.NaN, reservedQuantity: 0 },
    { quantity: 3, reservedQuantity: Number.NaN },
    { quantity: Number.POSITIVE_INFINITY, reservedQuantity: 0 },
    { quantity: Number.MAX_SAFE_INTEGER + 1, reservedQuantity: 0 },
  ])("refuses corrupt stock without truncating it: %j", balance => {
    expect(() => assertInventoryReservationAvailable({ ...balance, requestedQuantity: 1 }))
      .toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("protects a fully reserved shelf and permits only the unreserved remainder", () => {
    expect(() => assertInventoryReservationAvailable({ quantity: 2, reservedQuantity: 2, requestedQuantity: 1 }))
      .toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(assertInventoryReservationAvailable({ quantity: 3, reservedQuantity: 2, requestedQuantity: 1 })).toBe(1);
  });
});
