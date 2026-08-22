/*
 * GlobalPrefetcher: Preloads all critical data immediately after authentication
 * This ensures instant navigation between tabs - no loading screens after initial load
 * Data is cached aggressively and refreshed in the background
 */
import { useEffect, useRef } from "react";
import { trpc } from "@/lib/trpc";

export function GlobalPrefetcher() {
  const utils = trpc.useUtils();
  const hasPrefetched = useRef(false);

  useEffect(() => {
    // Only prefetch once per session
    if (hasPrefetched.current) return;
    const isAuth = sessionStorage.getItem("isAuthenticated");
    if (!isAuth) return;

    hasPrefetched.current = true;

    // Prefetch all critical data in parallel with a small stagger
    // to avoid overwhelming the server
    const prefetchAll = async () => {
      // Batch 1: Most used pages (immediate)
      await Promise.allSettled([
        utils.sales.list.prefetch(),
        utils.inventory.list.prefetch(),
        utils.suppliers.list.prefetch(),
        utils.settings.getAll.prefetch(),
      ]);

      // Batch 2: Secondary pages (50ms delay)
      setTimeout(() => {
        Promise.allSettled([
          utils.supplierPurchases.list.prefetch(),
          utils.maintenance.list.prefetch(),
          utils.lowStockAlerts.count.prefetch(),
        ]);
      }, 50);

      // Batch 3: Reports and accounting (100ms delay)
      setTimeout(() => {
        Promise.allSettled([
          utils.accounting.overview.prefetch({ period: "month" }),
          utils.installments.list.prefetch({ status: "all", limit: 50, offset: 0 }),
          utils.installments.stats.prefetch(),
          utils.debts.stats.prefetch(),
        ]);
      }, 100);

      // Batch 4: Less critical data (200ms delay)
      setTimeout(() => {
        Promise.allSettled([
          utils.loyalty.stats.overview.prefetch(),
          utils.returns.list.prefetch(),
          utils.exchanges.list.prefetch(),
        ]);
      }, 200);
    };

    prefetchAll();
  }, [utils]);

  return null; // This component renders nothing
}
