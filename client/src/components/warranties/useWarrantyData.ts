import { trpc } from "@/lib/trpc";

/** Queries retain their original inputs, target isolation and permission gates. */
export function useWarrantyData({ targetId, canResolveClaim, resolutionTarget }: { targetId?: string; canResolveClaim: boolean; resolutionTarget: unknown }) {
  const requested = trpc.warranties.getById?.useQuery?.(targetId ?? "", { enabled: !!targetId, retry: false });
  const { data: warranties = [], isLoading, isError: warrantiesError, isFetching: warrantiesFetching, refetch: refetchWarranties } = trpc.warranties.list.useQuery(undefined, {enabled: !targetId});
  const { data: stats, isLoading: statsLoading, isError: statsError, refetch: refetchStats } = trpc.warranties.stats.useQuery(undefined, {enabled: !targetId});
  const { data: expiringSoon = [], isLoading: expiringLoading, isError: expiringError, refetch: refetchExpiring } = trpc.warranties.expiringSoon.useQuery(undefined, {enabled: !targetId});
  const { data: claims = [], isLoading: claimsLoading, isError: claimsError, refetch: refetchClaims } = trpc.warranties.listClaims.useQuery(undefined, {enabled: !targetId});
  const { data: costReport, isLoading: costLoading, isError: costError, refetch: refetchCosts } = trpc.warranties.costReport.useQuery({ months: 12 }, {enabled: !targetId});
  const { data: problematicDevices = [], isLoading: devicesLoading, isError: devicesError, refetch: refetchDevices } = trpc.warranties.problematicDevices.useQuery(undefined, {enabled: !targetId});
  const { data: replacementInventory = [] } = trpc.warranties.replacementInventoryOptions.useQuery(undefined, { enabled: canResolveClaim && Boolean(resolutionTarget) });
  const utils = trpc.useUtils();

  return { requested, warranties, isLoading, warrantiesError, warrantiesFetching, refetchWarranties, stats, statsLoading, statsError, refetchStats, expiringSoon, expiringLoading, expiringError, refetchExpiring, claims, claimsLoading, claimsError, refetchClaims, costReport, costLoading, costError, refetchCosts, problematicDevices, devicesLoading, devicesError, refetchDevices, replacementInventory, utils };
}
