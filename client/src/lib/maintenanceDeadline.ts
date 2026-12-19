export type MaintenanceDeadlineState = "overdue" | "today" | "approaching" | null;

export function getMaintenanceDeadlineState(expectedCompletionDate: string | null | undefined, status: string, todayKey: string, approachingWindowDays: number): MaintenanceDeadlineState {
  if (!expectedCompletionDate || ["completed", "delivered"].includes(status)) return null;
  const daysUntil = Math.round((new Date(`${expectedCompletionDate}T00:00:00`).getTime() - new Date(`${todayKey}T00:00:00`).getTime()) / 86_400_000);
  if (daysUntil < 0) return "overdue";
  if (daysUntil === 0) return "today";
  return daysUntil <= approachingWindowDays ? "approaching" : null;
}
