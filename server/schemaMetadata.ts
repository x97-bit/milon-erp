/** Read-only metadata dialect identification. Never infer an engine from a failed query. */
/** information_schema SELECTs without ORDER BY have no row-order contract.
 * Retain every raw value, duplicate and nested array order; sort only whole rows. */
export function schemaMetadataRowsSignature(rows: readonly unknown[]): string {
  return JSON.stringify(rows.map(row => JSON.stringify(row)).sort());
}

export type SchemaMetadataEngine = {
  kind: "mysql" | "mariadb" | "tidb";
  version: string;
  sqlMode: string;
};
export type SchemaMetadataConnection = { query: (sql: string) => Promise<[unknown, unknown]> };

/** Qualification is specific to one exact server build, never a MySQL-compatible label. */
export type SchemaVerificationTarget = { kind: "mysql" | "tidb"; version: string; database: string };
export function assertSchemaVerificationTarget(engine: SchemaMetadataEngine, target: SchemaVerificationTarget): void {
  if (!target || !["mysql", "tidb"].includes(target.kind) || !target.database?.trim() || !target.version?.trim()) {
    throw new Error("Explicit schema verification engine, exact version and database are required");
  }
  if (engine.kind !== target.kind || engine.version !== target.version) throw new Error("Schema verification engine/version does not match target");
  if (target.kind === "mysql" && !/^8\.\d+\.\d+(?:[-+].*)?$/.test(engine.version)) throw new Error("Schema verification requires targeted MySQL 8");
  if (target.kind === "tidb" && !/TiDB-v\d+\.\d+\.\d+(?:[-+].*)?$/i.test(engine.version)) throw new Error("Schema verification requires an exact TiDB build");
}

export function identifySchemaMetadataEngine(version: string, versionComment: string, sqlMode: string): SchemaMetadataEngine {
  const identity = `${version} ${versionComment}`;
  if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error("Invalid schema metadata engine identity");
  if (/mariadb/i.test(identity)) return { kind: "mariadb", version, sqlMode };
  if (/tidb/i.test(identity)) return { kind: "tidb", version, sqlMode };
  // Ubuntu's official mysql-server-8.0 package reports only "(Ubuntu)" in
  // @@version_comment. Require its full package-version shape, not a generic
  // MySQL-compatible label; unknown distributions and forks remain rejected.
  const ubuntuMySql = versionComment === "(Ubuntu)" && /^8\.0\.\d+-0ubuntu0\.\d+\.\d+\.\d+$/.test(version);
  if ((/mysql/i.test(versionComment) || ubuntuMySql) && !/percona|aurora/i.test(identity)) return { kind: "mysql", version, sqlMode };
  throw new Error("Unsupported schema metadata engine identity");
}

export async function readSchemaMetadataEngine(connection: SchemaMetadataConnection): Promise<SchemaMetadataEngine> {
  const [rows] = await connection.query("SELECT VERSION() AS version, @@version_comment AS versionComment, @@sql_mode AS sqlMode");
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error("Invalid schema metadata engine identity result");
  const row = rows[0] as Record<string, unknown>;
  if (typeof row.version !== "string" || typeof row.versionComment !== "string" || typeof row.sqlMode !== "string") {
    throw new Error("Incomplete schema metadata engine identity");
  }
  return identifySchemaMetadataEngine(row.version, row.versionComment, row.sqlMode);
}

/** MariaDB exposes SQL expressions, including unquoted NULL, instead of MySQL's literal values.
 * Quoted 'NULL' is a string, not SQL NULL. Unknown engines retain strict MySQL semantics. */
export function schemaMetadataDefault(value: unknown, engine?: SchemaMetadataEngine): unknown {
  if (engine?.kind !== "mariadb" || typeof value !== "string") return value;
  if (/^NULL$/i.test(value)) return null;
  const noBackslash = engine.sqlMode.split(",").some(mode => mode.trim().toUpperCase() === "NO_BACKSLASH_ESCAPES");
  const quoted = noBackslash ? /^'(?:[^']|'')*'$/ : /^'(?:[^'\\]|''|\\[\s\S])*'$/;
  if (!quoted.test(value)) return value;
  const literal = value.slice(1, -1);
  if (noBackslash) return literal.replace(/''/g, "'");
  const escapes: Record<string, string> = { "0": "\0", b: "\b", n: "\n", r: "\r", t: "\t", Z: "\x1a", "\\": "\\", "'": "'", '"': '"' };
  return literal.replace(/''|\\([\s\S])/g, (match, escaped: string | undefined) => match === "''" ? "'" : escapes[escaped!] ?? (escaped === "%" || escaped === "_" ? `\\${escaped}` : escaped!));
}

export function requireMariaDbIgnoredMetadata(engine: SchemaMetadataEngine): void {
  const match = engine.version.match(/^(\d+)\.(\d+)\./);
  const major = Number(match?.[1]), minor = Number(match?.[2]);
  if (!match || engine.kind !== "mariadb" || major < 10 || major === 10 && minor < 6) {
    throw new Error("MariaDB index compatibility requires IGNORED metadata (10.6 or later)");
  }
}
