// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { acquireStoreAccessGate, storeAccessTicket } from "../client/src/lib/storeAccessGate";
import { publishSessionChange } from "../client/src/lib/sessionEvents";

const leases: ReturnType<typeof acquireStoreAccessGate>[] = [];
const lease = () => { const item = acquireStoreAccessGate(); leases.push(item); return item; };
const mine = ["renewals.mine", "renewals.submit", "renewals.reply"];
afterEach(() => { while (leases.length) leases.pop()!.release(); });

describe("renewal requests • store transport", () => {
  it.each(mine)("%s needs a live expired-owner scope, not simply a valid or missing gate", path => {
    expect(() => storeAccessTicket(path)).toThrow();
    const gate = lease();
    expect(() => storeAccessTicket(path)).toThrow();
    gate.open(null);
    expect(() => storeAccessTicket(path)).toThrow();
    gate.close();
    gate.expiredOwnerOnly();
    const ticket = storeAccessTicket(path);
    expect(ticket).not.toThrow();
    gate.close();
    expect(ticket).toThrow();
    gate.expiredOwnerOnly();
    expect(ticket).toThrow(); // a new verification is a different transport generation
    expect(storeAccessTicket(path)).not.toThrow();
  });
  it.each(["sales.list", "sales.create", "renewals.queue", "renewals.detail", "renewals.decide", "renewals.export", "agent.renewalQueue", "agent.renewalDecide", "renewals.mine,renewals.decide", "renewals.submit.extra", "/api/upload"])("expired-owner scope never admits %s", path => {
    lease().expiredOwnerOnly();
    expect(() => storeAccessTicket(path)).toThrow();
  });
  it("rejects both late request data and a write retry after session change", () => {
    lease().expiredOwnerOnly();
    const priorRead = storeAccessTicket("renewals.mine");
    const priorWrite = storeAccessTicket("renewals.submit");
    publishSessionChange();
    expect(priorRead).toThrow(); expect(priorWrite).toThrow();
  });
  it("does not carry an expired-owner exception across an overlapping pending boundary", () => {
    lease().expiredOwnerOnly();
    lease();
    expect(() => storeAccessTicket("renewals.enabled")).toThrow();
    expect(() => storeAccessTicket("renewals.reply")).toThrow();
    expect(storeAccessTicket("users.checkSubscription")).not.toThrow();
  });
  it("operator routes still have their normal transport outside the store boundary", () => {
    expect(storeAccessTicket("renewals.enabled")).not.toThrow();
    expect(storeAccessTicket("renewals.queue")).not.toThrow();
    expect(storeAccessTicket("agent.renewalDecide")).not.toThrow();
  });
});
