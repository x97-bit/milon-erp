import { useEffect, useState } from "react";
import { useSearch } from "wouter";
import { useMaintenanceLocalLeave } from "@/components/maintenance/MaintenanceLocalLeaveGuard";
type Workspace = "external" | "internal";
/** A local switch must go through the draft/pending guard, never a blind tab reset. */
export function useV4containerMaintenanceScope() {
  const localLeave = useMaintenanceLocalLeave();
  const query = useSearch();
  const repairParams = new URLSearchParams(query);
  const repairId = repairParams.get("id");
  const fromClaim = repairParams.get("from") === "warranty-claim";
  const claimId = repairParams.get("claim");
  const [workspace, setWorkspace] = useState<Workspace>(() => {
    if (repairId !== null) return "external";
    if (typeof window === "undefined") return "external";
    try { return window.localStorage.getItem("milon-maintenance-workspace") === "internal" ? "internal" : "external"; }
    catch { return "external"; }
  });
  const [advanced, setAdvanced] = useState<"analytics" | "enterprise" | null>(
    null
  );
  useEffect(() => { if (repairId !== null) setWorkspace("external"); }, [repairId]);
  useEffect(() => {
    try { window.localStorage.setItem("milon-maintenance-workspace", workspace); } catch { /* Preference is optional; drafts stay in their workspace. */ }
  }, [workspace]);
  const selectWorkspace = (value: string) => {
    if (repairId === null && value !== workspace && localLeave?.confirm()) setWorkspace(value as Workspace);
  };
  return { repairId, fromClaim, claimId, workspace, advanced, setAdvanced, selectWorkspace };
}
