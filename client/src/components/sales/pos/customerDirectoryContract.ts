import { trpc } from "@/lib/trpc";
import type {
  CustomerDirectoryItem,
  CustomerDirectorySearchResult,
} from "@shared/customerDirectory";

/** Directory identity only. Debt ownership and balances are not part of this API. */
export type PosCustomerProfile = CustomerDirectoryItem;
export type PosCustomerSearchResult = CustomerDirectorySearchResult;
export const customerDirectory = trpc.customerDirectory;

export function useCustomerDirectoryAvailability() {
  // Optional access preserves older synthetic mocks; real transport is generated.
  const availability = customerDirectory?.availability?.useQuery(undefined, {
    refetchOnWindowFocus: false,
  });
  const state = !availability
    ? "disabled"
    : availability.isError
      ? "error"
      : availability.isLoading || !availability.data
        ? "loading"
        : availability.data.enabled
          ? "enabled"
          : "disabled";
  return {
    enabled: state === "enabled",
    workflow: availability?.data?.workflow === true,
    state,
    retry: () => availability?.refetch(),
  };
}

export function customerProfileMatchesDraft(
  profile: PosCustomerProfile | null,
  name: string,
  phone: string,
): profile is PosCustomerProfile {
  // Deliberately no phone/name inference or normalization-based reattachment.
  return Boolean(
    profile && profile.name === name && (profile.phone || "") === phone,
  );
}
