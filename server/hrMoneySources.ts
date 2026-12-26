import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "./db";
import { hrAdvanceFunding } from "../drizzle/rem24hr";
import { sourceKey, type SourceInfo } from "../shared/dailyMoney";

/** Integration hook for dailyMoneyReport.loadSources; originals remain readable
 * after reversal, since their historical channel must not become unknown.
 * Opening evidence is not a cash event and is deliberately excluded.
 */
export async function loadHrAdvanceMoneySources(executor: Pick<typeof db, "select">, storeId: string, refs: Array<{ referenceType?: string | null; referenceId?: string | null }>): Promise<Record<string, SourceInfo>> {
  const ids = [...new Set(refs.filter(r => r.referenceType === "hr_advance" && r.referenceId).map(r => r.referenceId!))];
  if (!ids.length) return {};
  const funding = await executor.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId, storeId), inArray(hrAdvanceFunding.advanceId, ids)));
  const advances = await executor.select({ id: schema.hrAdvances.id, employeeId: schema.hrAdvances.employeeId }).from(schema.hrAdvances).where(and(eq(schema.hrAdvances.storeId, storeId), inArray(schema.hrAdvances.id, ids)));
  const employeeIds = [...new Set(advances.map(a => a.employeeId))];
  const employees = employeeIds.length ? await executor.select({ id: schema.hrEmployees.id, name: schema.hrEmployees.name }).from(schema.hrEmployees).where(and(eq(schema.hrEmployees.storeId, storeId), inArray(schema.hrEmployees.id, employeeIds))) : [];
  const names = new Map(employees.map(e => [e.id, e.name]));
  const sources: Record<string, SourceInfo> = {};
  for (const f of funding) {
    const advance = advances.find(a => a.id === f.advanceId);
    if (!advance || f.kind === "opening" || !["cash", "bank_transfer"].includes(f.kind)) continue;
    sources[sourceKey("hr_advance", f.advanceId)] = { method: f.kind, reference: f.reference, party: names.get(advance.employeeId) ?? null };
  }
  return sources;
}
