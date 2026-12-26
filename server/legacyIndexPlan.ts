// Strict historical-index preflight. No implicit DDL or relaxation of schemaCompleteness.
import { readSchemaMetadataEngine, requireMariaDbIgnoredMetadata, type SchemaMetadataConnection, type SchemaMetadataEngine } from "./schemaMetadata";
export const historicalKeys = [
  ['agents','referral_code'], ['agents','username'], ['backup_runs','backup_key'],
  ['daily_financial_summary','summary_date'], ['sales','invoiceNumber'],
  ['stores','slug'], ['subscription_plans','plan_key'], ['users','openId'],
] as const;
export type IndexPart={tableName:string;indexName:string;columnName:string;position:number;nonUnique:number;direction:string;method:string;prefix:number|null;visible:string;expression:string|null};
export function legacyIndexPlan(parts:IndexPart[]){
  return historicalKeys.map(([table,column])=>{
    const expected=`${table}_${column}_unique`;
    const current=parts.filter(r=>r.tableName===table&&r.indexName===expected);
    const historical=parts.filter(r=>r.tableName===table&&r.indexName===column);
    const selected=current.length?current:historical;
    const row=selected[0];
    if(current.length&&historical.length||selected.length!==1||row.columnName!==column||row.position!==1||row.nonUnique!==0||row.direction!=='A'||row.method!=='BTREE'||row.prefix!==null||row.visible!=='YES'||row.expression!==null)throw new Error(`Index preflight rejected ${table}.${column}`);
    return {table,column,expected,actual:row.indexName,sql:current.length?null:`ALTER TABLE \`${table}\` RENAME INDEX \`${column}\` TO \`${expected}\``};
  });
}
export const historicalIndexQuery = `SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, COLUMN_NAME AS columnName, SEQ_IN_INDEX AS position, NON_UNIQUE AS nonUnique, COLLATION AS direction, INDEX_TYPE AS method, SUB_PART AS prefix, IS_VISIBLE AS visible, EXPRESSION AS expression FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('agents','backup_runs','daily_financial_summary','sales','stores','subscription_plans','users')`;

/** MariaDB 10.6+ reports ignored indexes via IGNORED rather than IS_VISIBLE.
 * Generated-column expressions come from COLUMNS: no synthetic expression or visibility. */
export async function readHistoricalIndexParts(connection: SchemaMetadataConnection, engine?: SchemaMetadataEngine): Promise<IndexPart[]> {
  const identity = engine ?? await readSchemaMetadataEngine(connection);
  if (identity.kind === "mariadb") requireMariaDbIgnoredMetadata(identity);
  const sql = identity.kind === "mariadb"
    ? `SELECT s.TABLE_NAME AS tableName, s.INDEX_NAME AS indexName, s.COLUMN_NAME AS columnName, s.SEQ_IN_INDEX AS position, s.NON_UNIQUE AS nonUnique, s.COLLATION AS direction, s.INDEX_TYPE AS method, s.SUB_PART AS prefix, s.IGNORED AS ignored, c.IS_GENERATED AS generated, c.GENERATION_EXPRESSION AS expression FROM information_schema.STATISTICS s LEFT JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = s.TABLE_SCHEMA AND c.TABLE_NAME = s.TABLE_NAME AND c.COLUMN_NAME = s.COLUMN_NAME WHERE s.TABLE_SCHEMA=DATABASE() AND s.TABLE_NAME IN ('agents','backup_runs','daily_financial_summary','sales','stores','subscription_plans','users')`
    : historicalIndexQuery;
  const [rows] = await connection.query(sql);
  if (!Array.isArray(rows)) throw new Error("Invalid historical index metadata result");
  return rows.map((value: Record<string, unknown>) => {
    let visible = value.visible, expression = value.expression;
    if (identity.kind === "mariadb") {
      if (value.ignored !== "YES" && value.ignored !== "NO") throw new Error("Unknown MariaDB index IGNORED metadata");
      if (typeof value.columnName !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value.columnName)) {
        throw new Error("Unsupported MariaDB functional index metadata");
      }
      if (value.generated !== "NEVER" || expression !== null && expression !== "") {
        throw new Error("Unknown or unsupported MariaDB generated-column expression metadata");
      }
      visible = value.ignored === "NO" ? "YES" : "NO";
      expression = null;
    }
    if (visible !== "YES" && visible !== "NO" || expression !== null && typeof expression !== "string") {
      throw new Error("Unknown historical index visibility or expression metadata");
    }
    if (!Object.hasOwn(value, "prefix") || value.prefix === undefined) throw new Error("Missing historical index prefix metadata");
    const integer = (raw: unknown): boolean => (typeof raw === "number" && Number.isSafeInteger(raw)) || (typeof raw === "string" && /^(0|[1-9]\d*)$/.test(raw) && Number.isSafeInteger(Number(raw)));
    if (![value.tableName, value.indexName, value.columnName, value.direction, value.method].every(field => typeof field === "string" && field.length > 0)
      || !integer(value.position) || Number(value.position) < 1
      || !integer(value.nonUnique) || ![0, 1].includes(Number(value.nonUnique))
      || value.prefix !== null && (!integer(value.prefix) || Number(value.prefix) < 1)) {
      throw new Error("Invalid historical index metadata fields");
    }
    return {
      tableName: String(value.tableName), indexName: String(value.indexName), columnName: String(value.columnName),
      position: Number(value.position), nonUnique: Number(value.nonUnique), direction: String(value.direction),
      method: String(value.method), prefix: value.prefix === null ? null : Number(value.prefix),
      visible: visible as string, expression: expression as string | null,
    };
  });
}
