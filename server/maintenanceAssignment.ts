import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { schema } from "./db";

export const MAINTENANCE_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type MaintenancePriority = (typeof MAINTENANCE_PRIORITIES)[number];

export const MAINTENANCE_PRIORITY_RANK: Record<MaintenancePriority, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  low: 1,
};

export async function resolveActiveMaintenanceTechnician(executor: any, storeId: string, employeeId: string) {
  const [employee] = await executor.select({
    id: schema.hrEmployees.id,
    name: schema.hrEmployees.name,
    jobTitle: schema.hrEmployees.jobTitle,
    status: schema.hrEmployees.status,
    isArchived: schema.hrEmployees.isArchived,
  }).from(schema.hrEmployees).where(and(
    eq(schema.hrEmployees.id, employeeId),
    eq(schema.hrEmployees.storeId, storeId),
    eq(schema.hrEmployees.status, "active"),
    eq(schema.hrEmployees.isArchived, false),
  )).limit(1);

  if (!employee) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "يجب اختيار فني نشط من موظفي المتجر نفسه" });
  }
  return employee;
}

export function calculateElapsedMinutes(from: Date, to: Date) {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
}

export function calculateTrackedLaborMinutes(input: {
  startedAt?: Date | null;
  completedAt: Date;
  pausedAt?: Date | null;
  totalPausedMinutes?: number | null;
}) {
  if (!input.startedAt) return 0;
  const completedAt = input.completedAt;
  const pausedMinutes = Number(input.totalPausedMinutes || 0)
    + (input.pausedAt ? calculateElapsedMinutes(input.pausedAt, completedAt) : 0);
  return Math.max(0, calculateElapsedMinutes(input.startedAt, completedAt) - pausedMinutes);
}
