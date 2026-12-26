import type { CustomerDirectoryItem } from "@shared/customerDirectory";

/** Supply customerDirectory.debtById.fetch, never sales-only detail or name search. */
export async function resolveUnifiedDebtCustomer(
  profileId: string,
  debtById: (input: { id: string }) => Promise<CustomerDirectoryItem | null>,
  current: () => boolean,
): Promise<CustomerDirectoryItem | null> {
  // Do not reinterpret party IDs, public codes, names or phones as customer IDs.
  if (!profileId || profileId !== profileId.trim() || profileId.length > 64 || !current()) return null;
  const profile = await debtById({ id: profileId });
  if (!current() || !profile || profile.id !== profileId) return null;
  return profile;
}
