/* Code-only warming. Authorization remains with the access boundaries; importing
 * a lazy module never mounts it or runs its business-data hooks. */
import { useEffect } from "react";
import { useLocation } from "wouter";
import { warmProtectedRouteCode } from "@/lib/routeWarming";

export function GlobalPrefetcher() {
  const [pathname] = useLocation();
  useEffect(() => {
    warmProtectedRouteCode(pathname);
  }, [pathname]);
  return null;
}
