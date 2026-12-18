import { createHash, timingSafeEqual } from "node:crypto";

export const platformOwnerEnabled = () => process.env.PLATFORM_OWNER_ACCESS_ENABLED === "1";
export const platformDelegationEnabled = () => process.env.PLATFORM_DELEGATION_ENABLED === "1";
export const platformAccountGuardsEnabled = () => process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED === "1";

/** No default/invented identity, username, client hint or store role can select the owner.
 * Operations must pin a verified openId and its independently checked SHA-256 digest.
 * This is an identity predicate, NOT authentication; callers must verify the live session first.
 */
export function pinnedPlatformOwnerId(): string | null {
  if (!platformOwnerEnabled()) return null;
  const id = process.env.PLATFORM_OWNER_OPEN_ID;
  const digest = process.env.PLATFORM_OWNER_OPEN_ID_SHA256;
  if (!id || id.length > 64 || !digest || !/^[a-f0-9]{64}$/.test(digest)) return null;
  const actual = createHash("sha256").update(id).digest();
  return timingSafeEqual(actual, Buffer.from(digest, "hex")) ? id : null;
}

export function isPinnedPlatformOwner(userId: string): boolean {
  const pinned = pinnedPlatformOwnerId();
  return pinned !== null && userId === pinned;
}
