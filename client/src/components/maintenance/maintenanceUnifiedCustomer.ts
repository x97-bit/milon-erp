import type { UnifiedHit } from "@shared/unified";
import type { PosCustomerProfile } from "@/components/sales/pos/customerDirectoryContract";

/** Only an explicit typed customer link and an authoritative ID read establish identity. */
export async function resolveMaintenanceUnifiedCustomer(
  profileId: string,
  party: UnifiedHit,
  readById: (input: { id: string }) => Promise<PosCustomerProfile | null>,
  isCurrent: () => boolean,
): Promise<PosCustomerProfile | null> {
  if (!profileId || !isCurrent()) return null;
  const links = party.links.filter((entry) => entry.role === "customer");
  if (links.length !== 1 || links[0].sourceKey !== `customer:${profileId}`) return null;
  // Names, party IDs and phones cannot locate or substitute for the selected ID.
  // The existing endpoint retains its own store, feature and permission checks.
  const profile = await readById({ id: profileId });
  if (!isCurrent() || !profile || profile.id !== profileId) return null;
  return profile;
}
