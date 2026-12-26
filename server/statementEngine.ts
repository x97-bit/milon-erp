import { sql, type SQL } from "drizzle-orm";

type EngineProbe = { execute: (query: SQL) => Promise<unknown> };
const engines = new WeakMap<EngineProbe, Promise<boolean>>();

// Only engine metadata is shared, never statement results or identities.
// Probe before BEGIN: retrying a failed transaction could replay work or
// leave an unsupported START TRANSACTION modifier on a checked-out session.
export function statementUsesTiDB(pool: EngineProbe): Promise<boolean> {
  const pending = engines.get(pool);
  if (pending) return pending;
  const probe = pool.execute(sql`SELECT VERSION() AS engine_version`).then(result => {
    const rows: unknown = Array.isArray(result) ? result[0] : undefined;
    const version: unknown = Array.isArray(rows) && rows.length === 1 ? rows[0]?.engine_version : undefined;
    if (typeof version !== "string" || !version.trim()) throw new Error("Missing statement engine version");
    return /(?:^|-)TiDB(?:-|$)/i.test(version);
  }).catch(error => { engines.delete(pool); throw error; });
  engines.set(pool, probe);
  return probe;
}
