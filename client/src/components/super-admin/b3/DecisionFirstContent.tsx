import type { ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import "@/styles/admin-brand-home.css";
import { NeedsAction } from "./NeedsAction";
import { AdminApps } from "./AdminApps";
import { RenewalDecisionJourney } from "./RenewalDecisionJourney";

/** Mounted inside SuperAdminRoute's live full-admin boundary, never the delegate workspace. */
export function DecisionFirstContent({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const search = useSearch();
  if (location !== "/super-admin" && location !== "/super-admin/") return <>{children}</>;
  if (new URLSearchParams(search).get("decision") === "renewals") return <RenewalDecisionJourney />;
  return <div className="xm-admin-home"><NeedsAction /><AdminApps /><div id="admin-metrics">{children}</div></div>;
}
