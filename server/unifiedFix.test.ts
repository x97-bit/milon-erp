import { describe, expect, it, vi } from "vitest";
import type { UnifiedHit } from "../shared/unified";
import { resolveMaintenanceUnifiedCustomer } from "../client/src/components/maintenance/maintenanceUnifiedCustomer";

const profile = {
  id: "customer-operational-id",
  name: "Authoritative customer",
  publicCode: "C-12345-ABCDE",
  phone: "07701234567",
};
const party: UnifiedHit = {
  id: "party-not-a-customer-id",
  name: "Party display name",
  code: "P-001",
  phone: "00000000000",
  kind: "person",
  version: 1,
  links: [{ role: "customer", sourceKey: `customer:${profile.id}`, name: "Directory lookup name" }],
};

describe("maintenance unified identity adapter", () => {
  it("recovers authoritative profile fields through one exact operational ID read", async () => {
    const readById = vi.fn().mockResolvedValue(profile);
    const result = await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => true);
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
    expect(result).toEqual(profile);
    expect(result?.id).not.toBe(party.id);
    expect(result?.name).not.toBe(party.name);
    expect(result?.phone).not.toBe(party.phone);
  });

  it("never links a different profile with the same name or phone or tries another read", async () => {
    const readById = vi.fn().mockResolvedValueOnce({ ...profile, id: "other-customer" }).mockResolvedValue(profile);
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => true)).toBeNull();
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("does not treat a matching party ID as the operational customer ID", async () => {
    const readById = vi.fn().mockResolvedValue({ ...profile, id: party.id });
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => true)).toBeNull();
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("resolves a renamed directory source by ID even when all snapshot names are blank or obsolete", async () => {
    const renamed = { ...profile, name: "New authoritative name", phone: null };
    const staleNames = { ...party, name: " ", links: [{ ...party.links[0], name: "Old directory name" }] };
    const readById = vi.fn().mockResolvedValue(renamed);
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, staleNames, readById, () => true)).toEqual(renamed);
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("does not query after the caller cancels or loses permission", async () => {
    const readById = vi.fn();
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => false)).toBeNull();
    expect(readById).not.toHaveBeenCalled();
  });

  it("discards an in-flight result after guest, legacy selection, reset or permission change", async () => {
    let complete!: (result: typeof profile) => void;
    let current = true;
    const readById = vi.fn(() => new Promise<typeof profile>(resolve => { complete = resolve; }));
    const result = resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => current);
    current = false;
    complete(profile);
    expect(await result).toBeNull();
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("discards an exact-ID response if context changes during the read without retry or pagination", async () => {
    let current = true;
    const readById = vi.fn(async () => {
      current = false;
      return profile;
    });
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => current)).toBeNull();
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("propagates directory failures without manufacturing identity or attempting a fallback", async () => {
    const readById = vi.fn().mockRejectedValueOnce(new Error("directory unavailable")).mockResolvedValue(profile);
    await expect(resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => true))
      .rejects.toThrow("directory unavailable");
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });

  it("refuses missing, untyped, wrong-role or ambiguous links without party-name or phone fallback", async () => {
    const readById = vi.fn().mockResolvedValue(profile);
    const invalidLinks: UnifiedHit["links"][] = [
      [],
      [{ ...party.links[0], sourceKey: profile.id }],
      [{ ...party.links[0], sourceKey: "customer:other" }],
      [{ ...party.links[0], role: "supplier" }],
      [party.links[0], { ...party.links[0], sourceKey: "customer:other" }],
      [party.links[0], party.links[0]],
    ];
    for (const links of invalidLinks) {
      expect(await resolveMaintenanceUnifiedCustomer(profile.id, { ...party, name: profile.name, phone: profile.phone, links }, readById, () => true)).toBeNull();
    }
    expect(readById).not.toHaveBeenCalled();
  });

  it("returns no identity for a missing ID or unavailable exact profile without searching incomplete pages", async () => {
    const readById = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(profile);
    expect(await resolveMaintenanceUnifiedCustomer("", party, readById, () => true)).toBeNull();
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, { ...party, name: " ", links: [] }, readById, () => true)).toBeNull();
    expect(readById).not.toHaveBeenCalled();
    expect(await resolveMaintenanceUnifiedCustomer(profile.id, party, readById, () => true)).toBeNull();
    expect(readById.mock.calls).toEqual([[{ id: profile.id }]]);
  });
});
