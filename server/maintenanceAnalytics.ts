import { serviceDepositTotal, eventMetadata } from "./maintenanceFinancialRules";
import { businessDate } from "../shared/businessDate";
import { isMaintenanceCostUnrecorded } from "../shared/simpleMaintenance";
export type MaintenanceAnalyticsRepair = {
  id: string;
  status: string;
  customerName?: string | null;
  deviceModel?: string | null;
  receivedDate: string;
  expectedCompletionDate?: string | null;
  completedDate?: string | null;
  createdAt: Date | string;
  startedAt?: Date | string | null;
  qaPassedAt?: Date | string | null;
  deliveredAt?: Date | string | null;
  assignedTechnicianEmployeeId?: string | null;
  assignedTechnicianNameSnapshot?: string | null;
  completedByEmployeeId?: string | null;
  laborMinutes?: number | null;
  chargeAmount?: number | null;
  partsCost?: number | null;
  laborCost?: number | null;
  paymentMethod?: string | null;
  linkedDebtId?: string | null;
  workflowTemplateSnapshot?: string | null;
};

export type MaintenanceAnalyticsEvent = {
  maintenanceId: string;
  eventType: string;
  toStatus?: string | null;
  createdAt: Date | string;
  metadata?: string | null;
};

export type MaintenanceAnalyticsEstimate = {
  id: string;
  externalMaintenanceId: string;
  version: number;
  status: string;
  totalAmount: number;
  partsTotal: number;
  laborTotal: number;
  otherTotal: number;
  discountAmount: number;
  decidedAt?: Date | string | null;
  createdAt: Date | string;
};

export type MaintenanceAnalyticsQa = {
  externalMaintenanceId: string;
  result: string;
  createdAt: Date | string;
};

export type MaintenanceAnalyticsPartRequest = {
  externalMaintenanceId: string;
  depositAmount?: number | null;
  depositRefundAmount?: number | null;
  depositReceivedAt?: Date | string | null;
  depositRefundedAt?: Date | string | null;
};

export type MaintenanceAnalyticsDebt = { id: string; remainingAmount: number | string | null };

export type MaintenanceAnalyticsWarrantyClaim = {
  maintenanceId?: string | null;
  status: string;
  resolution?: string | null;
  costDinar?: number | null;
  claimDate?: string | null;
  resolvedDate?: string | null;
  createdAt: Date | string;
};

export type MaintenanceStageKey = "received" | "awaiting_approval" | "waiting_for_parts" | "in_progress" | "qa_pending" | "completed";

const ACTIVE_STAGES = new Set<MaintenanceStageKey>(["received", "awaiting_approval", "waiting_for_parts", "in_progress", "qa_pending", "completed"]);

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function dateKey(value: Date | string | null | undefined): string | null {
  // A plain YYYY-MM-DD string is already a business date; an instant is dated on the Baghdad calendar, not UTC.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = asDate(value);
  return date ? businessDate(date) : null;
}

function inRange(value: Date | string | null | undefined, startDate: string, endDate: string): boolean {
  const key = dateKey(value);
  return Boolean(key && key >= startDate && key <= endDate);
}

function hoursBetween(start: Date | string | null | undefined, end: Date | string | null | undefined): number | null {
  const startDate = asDate(start);
  const endDate = asDate(end);
  if (!startDate || !endDate || endDate < startDate) return null;
  return (endDate.getTime() - startDate.getTime()) / 3_600_000;
}

function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

function percent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? rounded((numerator / denominator) * 100) : null;
}

function average(values: number[]): number | null {
  return values.length > 0 ? rounded(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
}

function firstEvent(events: MaintenanceAnalyticsEvent[], eventTypes: string[], after?: Date | null): MaintenanceAnalyticsEvent | undefined {
  return events.find((event) => eventTypes.includes(event.eventType) && (!after || (asDate(event.createdAt)?.getTime() || 0) >= after.getTime()));
}

function currentStageStartedAt(repair: MaintenanceAnalyticsRepair, events: MaintenanceAnalyticsEvent[]): Date {
  const statusEvent = [...events].reverse().find((event) => event.toStatus === repair.status);
  if (statusEvent) return asDate(statusEvent.createdAt) || asDate(repair.createdAt)!;
  if (repair.status === "in_progress") return asDate(repair.startedAt) || asDate(repair.createdAt)!;
  if (repair.status === "completed") return asDate(repair.qaPassedAt) || asDate(repair.completedDate) || asDate(repair.createdAt)!;
  return asDate(repair.createdAt)!;
}

function selectedApprovedEstimate(estimates: MaintenanceAnalyticsEstimate[], repairId: string): MaintenanceAnalyticsEstimate | null {
  return estimates
    .filter((estimate) => estimate.externalMaintenanceId === repairId && ["approved", "superseded"].includes(estimate.status))
    .sort((a, b) => b.version - a.version)[0] || null;
}

export function buildMaintenanceAnalytics(input: {
  startDate: string;
  endDate: string;
  now: Date;
  repairs: MaintenanceAnalyticsRepair[];
  events: MaintenanceAnalyticsEvent[];
  estimates: MaintenanceAnalyticsEstimate[];
  qaInspections: MaintenanceAnalyticsQa[];
  partRequests: MaintenanceAnalyticsPartRequest[];
  debts: MaintenanceAnalyticsDebt[];
  warrantyClaims: MaintenanceAnalyticsWarrantyClaim[];
}) {
  const eventsByRepair = new Map<string, MaintenanceAnalyticsEvent[]>();
  for (const event of input.events) {
    const existing = eventsByRepair.get(event.maintenanceId) || [];
    existing.push(event);
    eventsByRepair.set(event.maintenanceId, existing);
  }
  Array.from(eventsByRepair.values()).forEach((events) => events.sort((a: MaintenanceAnalyticsEvent, b: MaintenanceAnalyticsEvent) => (asDate(a.createdAt)?.getTime() || 0) - (asDate(b.createdAt)?.getTime() || 0)));

  const qaByRepair = new Map<string, MaintenanceAnalyticsQa[]>();
  for (const inspection of input.qaInspections) {
    const existing = qaByRepair.get(inspection.externalMaintenanceId) || [];
    existing.push(inspection);
    qaByRepair.set(inspection.externalMaintenanceId, existing);
  }

  const periodReceived = input.repairs.filter((repair) => inRange(repair.receivedDate, input.startDate, input.endDate));
  const historicalCompleted = input.repairs.filter((repair) => inRange(repair.completedDate, input.startDate, input.endDate));
  const periodCompleted = historicalCompleted.filter(repair => ["completed", "delivered"].includes(repair.status));
  const periodDelivered = input.repairs.filter((repair) => inRange(repair.deliveredAt, input.startDate, input.endDate));
  const activeRepairs = input.repairs.filter((repair) => ACTIVE_STAGES.has(repair.status as MaintenanceStageKey));

  const queueRows = activeRepairs.map((repair) => {
    const events = eventsByRepair.get(repair.id) || [];
    const startedAt = currentStageStartedAt(repair, events);
    return {
      repairId: repair.id,
      customerName: repair.customerName || "غير محدد",
      deviceModel: repair.deviceModel || "غير محدد",
      stage: repair.status as MaintenanceStageKey,
      stageStartedAt: startedAt.toISOString(),
      ageHours: rounded(hoursBetween(startedAt, input.now) || 0),
      technicianEmployeeId: repair.assignedTechnicianEmployeeId || null,
      technicianName: repair.assignedTechnicianNameSnapshot || "غير مسند",
    };
  });

  const queueByStage = Array.from(ACTIVE_STAGES).map((stage) => {
    const rows = queueRows.filter((row) => row.stage === stage);
    return { stage, count: rows.length, averageAgeHours: average(rows.map((row) => row.ageHours)), oldestAgeHours: rows.length ? Math.max(...rows.map((row) => row.ageHours)) : null };
  });

  const stageSamples: Record<string, number[]> = { diagnosis: [], approval: [], parts: [], repair: [], qa: [], pickup: [] };
  for (const repair of periodReceived) {
    const events = eventsByRepair.get(repair.id) || [];
    const received = firstEvent(events, ["received"]);
    const diagnosis = firstEvent(events, ["diagnosis_recorded"]);
    const estimateSent = firstEvent(events, ["estimate_sent"]);
    const estimateDecision = firstEvent(events, ["estimate_approved", "estimate_rejected"], asDate(estimateSent?.createdAt));
    const partRequested = firstEvent(events, ["part_requested"]);
    const partReady = firstEvent(events, ["part_received", "part_cancelled"], asDate(partRequested?.createdAt));
    const workStarted = events.find((event) => event.eventType === "status_changed" && event.toStatus === "in_progress");
    const submittedQa = firstEvent(events, ["submitted_for_qa"]);
    const qaFinished = firstEvent(events, ["qa_passed", "qa_overridden"], asDate(submittedQa?.createdAt));
    const delivered = firstEvent(events, ["delivered"]);
    const pairs: Array<[keyof typeof stageSamples, Date | string | null | undefined, Date | string | null | undefined]> = [
      ["diagnosis", received?.createdAt || repair.createdAt, diagnosis?.createdAt],
      ["approval", estimateSent?.createdAt, estimateDecision?.createdAt],
      ["parts", partRequested?.createdAt, partReady?.createdAt],
      ["repair", repair.startedAt || workStarted?.createdAt, submittedQa?.createdAt],
      ["qa", submittedQa?.createdAt, qaFinished?.createdAt || repair.qaPassedAt],
      ["pickup", repair.qaPassedAt || qaFinished?.createdAt, repair.deliveredAt || delivered?.createdAt],
    ];
    for (const [stage, start, end] of pairs) {
      const duration = hoursBetween(start, end);
      if (duration !== null) stageSamples[stage].push(duration);
    }
  }

  const stageDurations = Object.entries(stageSamples).map(([stage, values]) => ({ stage, averageHours: average(values), sampleSize: values.length })).sort((a, b) => (b.averageHours || 0) - (a.averageHours || 0));
  const completedWithTarget = periodCompleted.filter((repair) => Boolean(repair.expectedCompletionDate));
  const onTimeCompleted = completedWithTarget.filter((repair) => Boolean(repair.completedDate && repair.expectedCompletionDate && repair.completedDate <= repair.expectedCompletionDate)).length;
  const decidedEstimates = input.estimates.filter((estimate) => ["approved", "rejected", "superseded"].includes(estimate.status) && inRange(estimate.decidedAt, input.startDate, input.endDate));
  const acceptedEstimates = decidedEstimates.filter((estimate) => ["approved", "superseded"].includes(estimate.status)).length;
  const qaRepairs = new Set(input.qaInspections.filter((inspection) => inRange(inspection.createdAt, input.startDate, input.endDate)).map((inspection) => inspection.externalMaintenanceId));
  const qaReworkRepairs = new Set(input.qaInspections.filter((inspection) => inspection.result === "failed" && inRange(inspection.createdAt, input.startDate, input.endDate)).map((inspection) => inspection.externalMaintenanceId));
  const periodWarrantyClaims = input.warrantyClaims.filter((claim) => inRange(claim.claimDate || claim.createdAt, input.startDate, input.endDate) && ["approved", "in_progress", "resolved"].includes(claim.status));
  const warrantyComebackRepairs = new Set(periodWarrantyClaims.map((claim) => claim.maintenanceId).filter((maintenanceId): maintenanceId is string => Boolean(maintenanceId)));

  const technicianMap = new Map<string, { employeeId: string | null; name: string; completed: number; laborMinutes: number; onTime: number; withTarget: number; firstPassQa: number }>();
  for (const repair of periodCompleted) {
    const employeeId = repair.completedByEmployeeId || repair.assignedTechnicianEmployeeId || null;
    const key = employeeId || "unassigned";
    const current = technicianMap.get(key) || { employeeId, name: repair.assignedTechnicianNameSnapshot || "غير مسند", completed: 0, laborMinutes: 0, onTime: 0, withTarget: 0, firstPassQa: 0 };
    current.completed += 1;
    current.laborMinutes += Number(repair.laborMinutes || 0);
    if (repair.expectedCompletionDate) {
      current.withTarget += 1;
      if (repair.completedDate && repair.completedDate <= repair.expectedCompletionDate) current.onTime += 1;
    }
    const inspections = qaByRepair.get(repair.id) || [];
    if (inspections.length > 0 && !inspections.some((inspection) => inspection.result === "failed")) current.firstPassQa += 1;
    technicianMap.set(key, current);
  }
  const technicians = Array.from(technicianMap.values()).map((row) => ({ ...row, averageLaborMinutes: row.completed ? Math.round(row.laborMinutes / row.completed) : 0, onTimeRate: percent(row.onTime, row.withTarget), firstPassQaRate: percent(row.firstPassQa, row.completed) })).sort((a, b) => b.completed - a.completed || b.firstPassQa - a.firstPassQa);

  let estimatedRevenue = 0;
  let quotedParts = 0;
  let quotedLabor = 0;
  let earnedRevenue = 0;
  let actualPartsCost = 0;
  let actualLaborCost = 0;
  let missingCostCount = 0;
  let outstandingCollections = 0;
  let currentNetDeposits = 0;
  let depositCollectionsInPeriod = 0;
  let deliveryCollectionsInPeriod = 0;
  const debtById = new Map(input.debts.map((debt) => [debt.id, Number(debt.remainingAmount || 0)]));
  for (const repair of periodCompleted) {
    const estimate = selectedApprovedEstimate(input.estimates, repair.id);
    estimatedRevenue += Number(estimate?.totalAmount || 0);
    quotedParts += Number(estimate?.partsTotal || 0);
    quotedLabor += Number(estimate?.laborTotal || 0);
    earnedRevenue += Number(repair.chargeAmount || 0);
    actualPartsCost += Number(repair.partsCost || 0);
    actualLaborCost += Number(repair.laborCost || 0);
    if (isMaintenanceCostUnrecorded(repair.workflowTemplateSnapshot)) missingCostCount += 1;
  }
  const activeRepairIds = new Set(activeRepairs.map((repair) => repair.id));
  for (const event of input.events) {
    if (!["service_deposit", "service_deposit_refund"].includes(event.eventType)) continue;
    const m = eventMetadata(event);
    const amount = event.eventType === "service_deposit" ? m.amountIqd : -m.amountIqd;
    if (inRange(m.effectiveDate || event.createdAt, input.startDate, input.endDate)) depositCollectionsInPeriod += amount;
    if (activeRepairIds.has(event.maintenanceId)) currentNetDeposits += amount;
  }
  for (const request of input.partRequests) {
    const deposit = Number(request.depositAmount || 0);
    const refund = Number(request.depositRefundAmount || 0);
    if (activeRepairIds.has(request.externalMaintenanceId)) currentNetDeposits += Math.max(0, deposit - refund);
    if (deposit > 0 && inRange(request.depositReceivedAt, input.startDate, input.endDate)) depositCollectionsInPeriod += deposit;
    if (refund > 0 && inRange(request.depositRefundedAt, input.startDate, input.endDate)) depositCollectionsInPeriod -= refund;
  }
  // A debt can be shared by several delivered repairs (grouped invoice) or be a cumulative customer account.
  // Each debt is counted once, and never beyond what its linked repairs charged; a larger balance means the account
  // mixes other items, so it is flagged for review instead of being allocated to maintenance.
  const deliveredChargeByDebt = new Map<string, number>();
  for (const repair of input.repairs) {
    if (repair.status === "delivered" && repair.linkedDebtId) {
      deliveredChargeByDebt.set(repair.linkedDebtId, (deliveredChargeByDebt.get(repair.linkedDebtId) || 0) + Math.max(0, Number(repair.chargeAmount || 0)));
    }
  }
  let reviewDebtCount = 0;
  for (const [debtId, linkedCharge] of deliveredChargeByDebt) {
    const remaining = Math.max(0, debtById.get(debtId) || 0);
    if (remaining > linkedCharge) reviewDebtCount += 1;
    outstandingCollections += Math.min(remaining, linkedCharge);
  }
  for (const repair of input.repairs) {
    if (repair.status === "completed") {
      const repairDeposits = input.partRequests.filter((request) => request.externalMaintenanceId === repair.id).reduce((sum, request) => sum + Math.max(0, Number(request.depositAmount || 0) - Number(request.depositRefundAmount || 0)), 0);
      outstandingCollections += Math.max(0, Number(repair.chargeAmount || 0) - repairDeposits - serviceDepositTotal(input.events.filter(e => e.maintenanceId === repair.id)));
    }
  }
  for (const repair of periodDelivered) {
    const delivery = input.events.find(e => e.maintenanceId === repair.id && e.eventType === "delivered");
    const deliveryMeta = delivery ? eventMetadata(delivery) : null;
    if (deliveryMeta?.allocations) { deliveryCollectionsInPeriod += Number(deliveryMeta.amountCollected || 0); continue; }
    if (repair.paymentMethod === "credit") continue;
    const repairDeposits = input.partRequests.filter((request) => request.externalMaintenanceId === repair.id).reduce((sum, request) => sum + Math.max(0, Number(request.depositAmount || 0) - Number(request.depositRefundAmount || 0)), 0);
    deliveryCollectionsInPeriod += Math.max(0, Number(repair.chargeAmount || 0) - repairDeposits - serviceDepositTotal(input.events.filter(e => e.maintenanceId === repair.id)));
  }
  const warrantyAlternativeCost = input.warrantyClaims.filter((claim) => ["replaced", "refunded"].includes(claim.resolution || "") && inRange(claim.resolvedDate, input.startDate, input.endDate)).reduce((sum, claim) => sum + Number(claim.costDinar || 0), 0);
  // An unrecorded manual part cost is unknown, never zero: profit is withheld (null) rather than overstated.
  const operatingProfit = missingCostCount > 0 ? null : earnedRevenue - actualPartsCost - actualLaborCost - warrantyAlternativeCost;

  return {
    period: { startDate: input.startDate, endDate: input.endDate },
    asOf: input.now.toISOString(),
    counts: { received: periodReceived.length, completed: periodCompleted.length, historicalCompleted: historicalCompleted.length, delivered: periodDelivered.length, active: activeRepairs.length },
    service: {
      onTimeRate: percent(onTimeCompleted, completedWithTarget.length), onTimeCompleted, completedWithTarget: completedWithTarget.length,
      estimateAcceptanceRate: percent(acceptedEstimates, decidedEstimates.length), acceptedEstimates, decidedEstimates: decidedEstimates.length,
      qaReworkRate: percent(qaReworkRepairs.size, qaRepairs.size), qaReworkRepairs: qaReworkRepairs.size, qaInspectedRepairs: qaRepairs.size,
      warrantyComebackRate: percent(warrantyComebackRepairs.size, periodDelivered.length), warrantyComebacks: warrantyComebackRepairs.size, deliveredRepairs: periodDelivered.length,
    },
    queue: { total: queueRows.length, byStage: queueByStage, oldest: queueRows.sort((a, b) => b.ageHours - a.ageHours).slice(0, 8) },
    stageDurations,
    technicians,
    profitability: {
      estimatedRevenue, earnedRevenue, estimateVariance: earnedRevenue - estimatedRevenue,
      quotedParts, actualPartsCost, partsMargin: missingCostCount > 0 ? null : quotedParts - actualPartsCost, missingCostCount,
      quotedLabor, actualLaborCost, laborMargin: quotedLabor - actualLaborCost,
      warrantyAlternativeCost, operatingProfit,
      currentNetDeposits, depositCollectionsInPeriod, deliveryCollectionsInPeriod,
      totalCollectionsInPeriod: depositCollectionsInPeriod + deliveryCollectionsInPeriod,
      currentOutstandingCollections: outstandingCollections, reviewDebtCount,
    },
    definitions: {
      periodCohort: "مؤشرات الخدمة تعتمد الطلبات المستلمة أو المكتملة أو المسلمة داخل النطاق بحسب المؤشر.",
      queue: "لقطة حالية لكل الطلبات غير المسلمة وغير الملغاة، مستقلة عن نطاق التقرير.",
      profitability: "الإيراد المكتسب بتاريخ إكمال العمل ناقص كلفة القطع والعمل الفعلية وحلول الضمان البديلة غير المضمنة في كلفة إصلاح.",
      collections: "رصيد حالي لطلبات الفترة يشمل صافي الودائع والذمم المرتبطة؛ ليس تقرير تدفق نقدي تاريخياً.",
      comeback: "مطالبات الضمان المقبولة أو الجارية أو المحلولة في الفترة ÷ طلبات الصيانة المسلمة في الفترة.",
    },
  };
}
