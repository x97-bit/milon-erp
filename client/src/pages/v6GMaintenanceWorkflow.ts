import { useV4containerMaintenanceScope } from "@/hooks/v4containerMaintenanceScope";
import { useMaintenanceLocalLeave } from "@/components/maintenance/MaintenanceLocalLeaveGuard";
import { isMaintenanceWorkspace, requestMaintenanceAdvanced, type MaintenanceAdvanced } from "./v6GMaintenanceCommands";

/** Own local navigation decisions; source documents, transaction submissions,
 * recovery and data loading remain in their existing maintenance workspaces.
 */
export function useV6GMaintenanceWorkflow() {
  const scope = useV4containerMaintenanceScope();
  const leave = useMaintenanceLocalLeave();
  const setAdvanced = (next: MaintenanceAdvanced) => requestMaintenanceAdvanced(
    scope.advanced, next, () => leave?.confirm() ?? false, scope.setAdvanced,
  );
  const toggleAdvanced = (value: Exclude<MaintenanceAdvanced, null>) => setAdvanced(scope.advanced === value ? null : value);
  const selectWorkspace = (value: string) => {
    if (isMaintenanceWorkspace(value)) scope.selectWorkspace(value);
  };
  return { ...scope, setAdvanced, toggleAdvanced, selectWorkspace };
}
