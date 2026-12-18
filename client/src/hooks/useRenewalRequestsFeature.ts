import { trpc } from "@/lib/trpc";

export const RENEWAL_REQUESTS_CLIENT = import.meta.env.VITE_MILON_RENEWAL_REQUESTS === "1";

/** Call only inside the opt-in feature boundary; capability is public and account-independent. */
export function useRenewalRequestsFeature(): boolean {
  const result = trpc.renewals.enabled.useQuery(undefined, {
    enabled: RENEWAL_REQUESTS_CLIENT,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  return RENEWAL_REQUESTS_CLIENT && !result.isError && result.data === true;
}
