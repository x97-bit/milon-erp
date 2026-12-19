/**
 * Database transport uses UTC. MySQL TIMESTAMP values arrive in the UTC session;
 * DATETIME itself has no timezone, but Drizzle date-mode writes it as UTC too.
 * Only apply this to timestamp fields, never business DATE/calendar strings.
 */
export function databaseTimestamp(value: Date | string | null | undefined): Date | null {
  if (value == null || value === "") return null;
  // JS interprets an offset-less SQL/ISO datetime in the host timezone. SQL
  // values from our UTC session need Z; already zoned values and Date objects
  // are instants and must not receive another Baghdad/UTC adjustment.
  const utcValue = typeof value === "string" && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const date = utcValue instanceof Date ? utcValue : new Date(utcValue);
  return Number.isFinite(date.getTime()) ? date : null;
}
