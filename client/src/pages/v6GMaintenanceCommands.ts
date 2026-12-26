export type MaintenanceAdvanced = "analytics" | "enterprise" | null;

/** A local optional-tool switch bypasses the shell route guard. Confirm only when
 * leaving an active tool, and never clear its state when the draft guard refuses.
 */
export function requestMaintenanceAdvanced(
  current: MaintenanceAdvanced,
  requested: MaintenanceAdvanced,
  confirmLeave: () => boolean,
  apply: (next: MaintenanceAdvanced) => void,
): boolean {
  if (requested === current) return true;
  if (current !== null && !confirmLeave()) return false;
  apply(requested);
  return true;
}

export function isMaintenanceWorkspace(value: string): value is "external" | "internal" {
  return value === "external" || value === "internal";
}
