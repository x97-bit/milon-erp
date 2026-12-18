import { describe, expect, it } from "vitest";
import { assertAccountingPeriodOwner } from "./accountingPeriodAuthorization";

describe("accounting period owner approval", () => {
  it("rejects a regular employee even if the caller reaches the accounting endpoint", () => {
    expect(() => assertAccountingPeriodOwner("user")).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("allows the store owner role to approve close or reopen", () => {
    expect(() => assertAccountingPeriodOwner("store_admin")).not.toThrow();
  });

  it("allows system administration while rejecting unknown roles", () => {
    expect(() => assertAccountingPeriodOwner("admin")).not.toThrow();
    expect(() => assertAccountingPeriodOwner("untrusted_role")).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});
