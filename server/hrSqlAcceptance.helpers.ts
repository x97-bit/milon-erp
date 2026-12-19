/** Credential- and SQL-free diagnostic for the isolated HR backport acceptance. */
export function safeSqlDiagnostic(error: unknown): string {
  const value = error as { code?: unknown; name?: unknown; cause?: unknown } | undefined;
  if (typeof value?.code === "string" && /^[a-zA-Z0-9_]{2,100}$/.test(value.code)) return `code:${value.code}`;
  if (value?.cause) return safeSqlDiagnostic(value.cause);
  return `name:${typeof value?.name === "string" ? value.name.slice(0, 100) : "UnknownError"}`;
}
