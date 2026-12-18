export type ExternalMaintenanceQueueStatus =
  | "received"
  | "in_progress"
  | "waiting_for_parts"
  | "awaiting_approval"
  | "qa_pending"
  | "completed"
  | "delivered"
  | "cancelled";

export function buildExternalMaintenanceQueueSummary(rows: Array<{ status: string; count: number | string | null }>) {
  const summary = {
    received: 0,
    inProgress: 0,
    waitingForParts: 0,
    awaitingApproval: 0,
    qaPending: 0,
    completed: 0,
    delivered: 0,
    cancelled: 0,
    active: 0,
  };
  for (const row of rows) {
    const value = Math.max(0, Number(row.count || 0));
    if (!Number.isFinite(value)) continue;
    if (row.status === "received") summary.received += value;
    else if (row.status === "in_progress") summary.inProgress += value;
    else if (row.status === "waiting_for_parts") summary.waitingForParts += value;
    else if (row.status === "awaiting_approval") summary.awaitingApproval += value;
    else if (row.status === "qa_pending") summary.qaPending += value;
    else if (row.status === "completed") summary.completed += value;
    else if (row.status === "delivered") summary.delivered += value;
    else if (row.status === "cancelled") summary.cancelled += value;
  }
  summary.active = summary.received + summary.inProgress + summary.waitingForParts + summary.awaitingApproval + summary.qaPending + summary.completed;
  return summary;
}
