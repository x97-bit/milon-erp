import { describe, expect, it, vi } from "vitest";
import type { UnifiedHit } from "../shared/unified";
import { resolveMaintenanceUnifiedCustomer } from "../client/src/components/maintenance/maintenanceUnifiedCustomer";

const profile = { id: "profile-a", name: "Operational customer name", phone: "07701234567", publicCode: "C-A" };
const party: UnifiedHit = {
  id: "party-different-id", name: "Unrelated account name", phone: "00000000000", code: "P-A",
  kind: "person", version: 4,
  links: [{ role: "customer", sourceKey: `customer:${profile.id}`, name: "Another display name" }],
};

describe("maintenance exact unified customer identity", () => {
  it("resolves customer:<id> by the operational ID even when all display names differ", async () => {
    const read = vi.fn().mockResolvedValue(profile);
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, read, () => true)).toEqual(profile);
    expect(read.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("does not require a searchable name or trust unified contact snapshots", async () => {
    const read = vi.fn().mockResolvedValue(profile);
    const hit = { ...party, name: " ", links: [{ ...party.links[0], name: "" }] };
    const result = await resolveMaintenanceUnifiedCustomer(profile.id, hit, read, () => true);
    expect(result).toEqual(profile);
    expect(result?.name).not.toBe(hit.name);
    expect(result?.phone).not.toBe(hit.phone);
    expect(result?.id).not.toBe(hit.id);
    expect(read.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it.each([
    [],
    [{ role: "customer", sourceKey: profile.id, name: profile.name }],
    [{ role: "customer", sourceKey: "customer:other", name: profile.name }],
    [{ role: "supplier", sourceKey: `customer:${profile.id}`, name: profile.name }],
    [{ role: "customer", sourceKey: `supplier:${profile.id}`, name: profile.name }],
    [party.links[0], { ...party.links[0], sourceKey: "customer:other" }],
  ] as UnifiedHit["links"][])("refuses missing, untyped, mismatched or ambiguous customer links: %j", async (...links) => {
    // it.each spreads array rows into arguments; restore the link list.
    const read = vi.fn().mockResolvedValue(profile);
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, { ...party, links }, read, () => true)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([null, { ...profile, id: party.id }, { ...profile, id: "same-phone-other-customer" }])(
    "never substitutes a returned profile, including one with identical name and phone", async result => {
      const read = vi.fn().mockResolvedValue(result);
      expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, read, () => true)).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  it("performs no read for an empty ID or a stale/unauthorized caller", async () => {
    const read = vi.fn();
    expect(await resolveMaintenanceUnifiedCustomer("", party, read, () => true)).toBeNull();
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, read, () => false)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("discards a by-ID response after the caller cancels, resets or loses permission", async () => {
    let finish!: (value: typeof profile) => void;
    let current = true;
    const read = vi.fn(() => new Promise<typeof profile>(resolve => { finish = resolve; }));
    const result = resolveMaintenanceUnifiedCustomer(profile.id, party, read, () => current);
    current = false;
    finish(profile);
    expect(await result).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each(["FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED", "unavailable"])(
    "propagates %s without name, phone, pagination or first-result fallback", async reason => {
      const read = vi.fn().mockRejectedValue(new Error(reason));
      await expect(resolveMaintenanceUnifiedCustomer(profile.id, party, read, () => true)).rejects.toThrow(reason);
      expect(read.mock.calls).toEqual([[{ id: profile.id }]]);
    },
  );
});
