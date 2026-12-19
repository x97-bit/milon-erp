import { TRPCError } from "@trpc/server";
import type { SubscriptionLike } from "./subscriptionEffective";

export type SubscriptionAccessStatus = "active" | "expired" | "suspended" | "cancelled";
export type ExpiryOrigin = "trial" | "paid" | "unknown";

/** Malformed dates are not evidence of either activation or expiry. */
export function usableSubscriptionDate(value: unknown): Date | string | null {
  if (!(value instanceof Date) && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  return Number.isFinite(new Date(value).getTime()) ? value : null;
}

/** Interpret the effective row identically in verification and the protected-data gate. */
export function subscriptionAccessStatus(
  subscription: SubscriptionLike | undefined,
  now: Date = new Date(),
): SubscriptionAccessStatus {
  // Preserve the existing no-row policy and valid open-ended active rows.
  if (!subscription) return "active";
  // Explicit administrative states take precedence over the saved date.
  if (subscription.status === "suspended") return "suspended";
  if (subscription.status === "cancelled") return "cancelled";
  if (subscription.status === "expired") return "expired";
  if (subscription.status !== "active" ||
      (subscription.endDate != null && usableSubscriptionDate(subscription.endDate) === null)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "SUBSCRIPTION_UNVERIFIABLE" });
  }
  // Keep the existing strict past-date comparison; never replace stored dates with a trial duration.
  return subscription.endDate != null && new Date(subscription.endDate) < now ? "expired" : "active";
}

/** Labels the persisted product type, not a payment receipt or reactivation authority. */
export function subscriptionExpiryOrigin(
  subscription: (SubscriptionLike & { plan?: string | null }) | undefined,
): ExpiryOrigin {
  if (subscription?.plan === "trial") return "trial";
  // Basic is the paid product sold by the existing approved agent/admin flow.
  // Current catalog prices, notes, amount and payment method cannot rewrite its origin.
  if (subscription?.plan === "basic") return "paid";
  return "unknown";
}
