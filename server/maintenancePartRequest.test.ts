import { describe, expect, it } from "vitest";
import { assertInventoryReservationAvailable, assertMaintenanceDeposit, assertPartRequestTransition, calculateNetMaintenanceDeposit, calculateRemainingMaintenanceCollection } from "./maintenancePartRequest";

describe("maintenance part request rules", () => {
  it("allows only controlled request transitions", () => {
    expect(() => assertPartRequestTransition("reserved", "issued")).not.toThrow();
    expect(() => assertPartRequestTransition("ordered", "received")).not.toThrow();
    expect(() => assertPartRequestTransition("issued", "cancelled")).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("calculates availability net of existing reservations", () => {
    expect(assertInventoryReservationAvailable({ quantity: 5, reservedQuantity: 2, requestedQuantity: 3 })).toBe(3);
    expect(() => assertInventoryReservationAvailable({ quantity: 5, reservedQuantity: 3, requestedQuantity: 3 })).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("prevents duplicate or excessive customer deposits", () => {
    expect(() => assertMaintenanceDeposit({ currentRequestDeposit: 0, repairDeposits: 20_000, newDeposit: 30_000, approvedTotal: 50_000 })).not.toThrow();
    expect(() => assertMaintenanceDeposit({ currentRequestDeposit: 1, repairDeposits: 1, newDeposit: 1, approvedTotal: 50_000 })).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
    expect(() => assertMaintenanceDeposit({ currentRequestDeposit: 0, repairDeposits: 40_000, newDeposit: 20_000, approvedTotal: 50_000 })).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("collects only the approved balance remaining after deposits", () => {
    expect(calculateRemainingMaintenanceCollection(100_000, 25_000)).toBe(75_000);
    expect(() => calculateRemainingMaintenanceCollection(20_000, 25_000)).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });

  it("credits only the unrefunded portion of a customer deposit", () => {
    expect(calculateNetMaintenanceDeposit(25_000, 25_000)).toBe(0);
    expect(calculateNetMaintenanceDeposit(25_000, 5_000)).toBe(20_000);
    expect(() => calculateNetMaintenanceDeposit(10_000, 11_000)).toThrowError(expect.objectContaining({ code: "CONFLICT" }));
  });
});
