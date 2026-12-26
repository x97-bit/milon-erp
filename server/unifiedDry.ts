import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import type { RowDataPacket } from "mysql2";
import type { Pool } from "mysql2/promise";

type Row = Record<string, unknown>;
type Column = RowDataPacket & {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  DATA_TYPE: string;
  EXTRA: string;
};
type ForeignKey = RowDataPacket & {
  TABLE_NAME: string;
  COLUMN_NAME: string;
  REFERENCED_TABLE_NAME: string;
  REFERENCED_COLUMN_NAME: string;
};
type TableProof = {
  count: number;
  hash: string;
  originalReferencesHash: string;
  amounts: Record<string, Record<string, string>>;
  quantities: Record<string, string>;
};
export type FinancialSnapshot = Record<string, TableProof>;

const financialTable =
  /^(sales|sale_items|sales_items|external_maintenance|debts|debt_.*|installments|installment_.*|inventory|inventory_.*|stock_.*|cash_register_.*|suppliers|supplier_.*|delivery_companies|delivery_transactions|delivery_.*|purchases|purchase_.*|customer_guest_sales|customer_contract_links|financial_reversals|customer_purchases|journal_entries|journal_entry_.*|xm_party_vouchers|xm_party_voucher_.*)$/;
const amountColumn =
  /(amount|balance|price|cost|profit|discount|fee|total|paid|remaining|receivable|payable)/i;
const quantityColumn = /(^|_)(quantity|qty|stock|reserved)(_|$)/i;
const referenceColumn = /(^id$|_id$|Id$|source|ref|invoice)/i;
const numericTypes = new Set([
  "decimal",
  "numeric",
  "int",
  "integer",
  "bigint",
  "smallint",
  "mediumint",
  "tinyint",
  "float",
  "double",
  "real",
]);

function identifier(value: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(value)) throw new Error("Unsafe SQL identifier");
  return `\`${value}\``;
}

function canonical(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Buffer.isBuffer(value)) return JSON.stringify(value.toString("hex"));
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(typeof value === "bigint" ? value.toString() : value);
}

function decimal(value: unknown): { units: bigint; scale: number } {
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    throw new Error("Non-decimal financial value cannot be proved exactly");
  }
  const [whole, fraction = ""] = text.split(".");
  return {
    units: BigInt(`${whole}${fraction}`),
    scale: fraction.length,
  };
}

function sum(values: unknown[]): string {
  if (!values.length || values.some(value => value == null))
    return "UNAVAILABLE";
  const parsed = values
    .filter(value => value !== null && value !== undefined)
    .map(decimal);
  const scale = Math.max(0, ...parsed.map(value => value.scale));
  const units = parsed.reduce(
    (total, value) => total + value.units * 10n ** BigInt(scale - value.scale),
    0n
  );
  const sign = units < 0n ? "-" : "";
  const digits = (units < 0n ? -units : units)
    .toString()
    .padStart(scale + 1, "0");
  return scale === 0
    ? `${sign}${digits}`
    : `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

function currency(row: Row, column: string): string {
  if (/iqd|dinar/i.test(column)) return "IQD";
  if (/usd|dollar/i.test(column)) return "USD";
  for (const name of [
    "currency",
    "proofCurrency",
    "purchase_currency",
    "payment_currency",
    "original_currency",
    "currency_code",
  ]) {
    const value = row[name];
    if (typeof value === "string" && /^[A-Z]{3}$/.test(value)) return value;
  }
  return "UNSPECIFIED";
}

export function createUnifiedDry(pool: Pool, storeId: string) {
  if (process.env.NODE_ENV !== "test" || !/^[a-f0-9-]{36}$/.test(storeId)) {
    throw new Error("Dry-run helper requires a synthetic test store");
  }
  // A per-run, deliberately unexported key prevents evidence hashes becoming an
  // offline dictionary of names, identifiers, or other low-entropy row values.
  const hashKey = randomBytes(32);
  const hash = (rows: Row[]) =>
    createHmac("sha256", hashKey)
      .update(rows.map(canonical).sort().join("\n"))
      .digest("hex");

  const metadata = async () => {
    const [columns] = await pool.query<Column[]>(
      "SELECT TABLE_NAME,COLUMN_NAME,DATA_TYPE,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION"
    );
    const [foreignKeys] = await pool.query<ForeignKey[]>(
      "SELECT TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL"
    );
    const tables = new Map<string, Column[]>();
    for (const column of columns) {
      const current = tables.get(column.TABLE_NAME) ?? [];
      current.push(column);
      tables.set(column.TABLE_NAME, current);
    }
    return { tables, foreignKeys };
  };

  const financial = async (): Promise<FinancialSnapshot> => {
    const { tables, foreignKeys } = await metadata();
    const result: FinancialSnapshot = {};
    const scope = (
      table: string,
      alias: string,
      seen: string[] = []
    ): string | undefined => {
      const columns = tables.get(table);
      if (!columns || seen.includes(table)) return undefined;
      if (columns.some(column => column.COLUMN_NAME === "store_id"))
        return `${alias}.store_id=?`;
      const inferred = [
        ["debt_id", "debts"],
        ["sale_id", "sales"],
        ["installment_id", "installments"],
        ["supplier_id", "suppliers"],
        ["purchase_id", "supplier_purchases"],
        ["delivery_company_id", "delivery_companies"],
        ["session_id", "cash_register_sessions"],
        ["voucher_id", "xm_party_vouchers"],
        ["journal_entry_id", "journal_entries"],
        ["inventory_id", "inventory"],
        ["inventory_item_id", "inventory"],
      ];
      const relations = foreignKeys.filter(key => key.TABLE_NAME === table);
      for (const [column, parent] of inferred) {
        if (
          columns.some(entry => entry.COLUMN_NAME === column) &&
          tables.has(parent) &&
          !relations.some(key => key.COLUMN_NAME === column)
        ) {
          relations.push({
            TABLE_NAME: table,
            COLUMN_NAME: column,
            REFERENCED_TABLE_NAME: parent,
            REFERENCED_COLUMN_NAME: "id",
          } as ForeignKey);
        }
      }
      for (const relation of relations) {
        const parentAlias = `p${seen.length}`;
        const parentScope = scope(relation.REFERENCED_TABLE_NAME, parentAlias, [
          ...seen,
          table,
        ]);
        if (parentScope) {
          return `EXISTS (SELECT 1 FROM ${identifier(relation.REFERENCED_TABLE_NAME)} ${parentAlias} WHERE ${parentAlias}.${identifier(relation.REFERENCED_COLUMN_NAME)}=${alias}.${identifier(relation.COLUMN_NAME)} AND ${parentScope})`;
        }
      }
      return undefined;
    };
    for (const [table, columns] of tables) {
      if (!financialTable.test(table)) continue;
      // This global coordination table contains only imei_key/created_at,
      // not store financial rows; do not read another store's lock keys.
      if (table === "inventory_imei_locks") continue;
      const predicate = scope(table, "r");
      if (!predicate)
        throw new Error(
          `Unscoped financial table: ${table}; columns: ${columns.map(column => column.COLUMN_NAME).join(",")}`
        );
      const parentCurrency =
        table === "debt_payments" || table === "debt_transactions"
          ? `,(SELECT d.currency FROM debts d WHERE d.id=r.debt_id AND d.store_id=?) AS proofCurrency`
          : table === "installment_payments" ||
              table === "installment_transactions"
            ? `,(SELECT i.currency FROM installments i WHERE i.id=r.installment_id AND i.store_id=?) AS proofCurrency`
            : "";
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT r.* ${parentCurrency} FROM ${identifier(table)} r WHERE ${predicate}`,
        parentCurrency ? [storeId, storeId] : [storeId]
      );
      const amounts: Record<string, Record<string, string>> = {};
      const quantities: Record<string, string> = {};
      for (const column of columns) {
        if (!numericTypes.has(column.DATA_TYPE)) continue;
        const name = column.COLUMN_NAME;
        if (quantityColumn.test(name))
          quantities[name] = sum(rows.map(row => row[name]));
        if (!amountColumn.test(name)) continue;
        const currencies = new Set(rows.map(row => currency(row, name)));
        for (const code of currencies) {
          amounts[code] ??= {};
          amounts[code][name] = sum(
            rows
              .filter(row => currency(row, name) === code)
              .map(row => row[name])
          );
        }
      }
      if (table === "cash_register_transactions") {
        for (const [code, column] of [
          ["IQD", "amount_iqd"],
          ["USD", "amount_usd"],
        ] as const) {
          amounts[code] ??= {};
          amounts[code].signedFlow = sum(
            rows.map(r => {
              if (r[column] == null || !["in", "out"].includes(r.direction))
                return null;
              const value = String(r[column]);
              return r.direction === "in"
                ? value
                : value.startsWith("-")
                  ? value.slice(1)
                  : "-" + value;
            })
          );
        }
      }
      result[table] = {
        count: rows.length,
        hash: hash(rows),
        originalReferencesHash: hash(
          rows.map(row =>
            Object.fromEntries(
              Object.entries(row).filter(([name]) => referenceColumn.test(name))
            )
          )
        ),
        amounts,
        quantities,
      };
    }
    for (const required of [
      "debts",
      "installments",
      "inventory",
      "cash_register_transactions",
      "suppliers",
      "delivery_transactions",
      "supplier_purchases",
      "sales",
      "xm_party_vouchers",
      "debt_payments",
    ]) {
      if (!result[required])
        throw new Error(`Required financial coverage missing: ${required}`);
    }
    return result;
  };

  const linkInventory = async () => {
    const [links] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM xm_party_links WHERE store_id=?",
      [storeId]
    );
    const { tables } = await metadata();
    if (!tables.has("store_customers"))
      throw new Error("Customer source table missing");
    const sourceTables = {
      customer: "store_customers",
      supplier: "suppliers",
      delivery: "delivery_companies",
      ...(tables.has("hr_employees") ? { employee: "hr_employees" } : {}),
    };
    const sources = new Set<string>();
    const roles: Record<string, { confirmed: number; unlinked: number }> = {};
    let roleConflicts = 0;
    for (const [role, table] of Object.entries(sourceTables)) {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT id FROM ${identifier(table)} WHERE store_id=?`,
        [storeId]
      );
      const keys = rows.map(row => `${role}:${String(row.id)}`);
      keys.forEach(value => sources.add(value));
      roles[role] = {
        confirmed: keys.filter(value =>
          links.some(link => link.source_key === value)
        ).length,
        unlinked: keys.filter(
          value => !links.some(link => link.source_key === value)
        ).length,
      };
    }
    const seenSources = new Set<string>();
    const seenRoles = new Set<string>();
    for (const link of links) {
      const sourceKey = String(link.source_key);
      const role = sourceKey.split(":")[0];
      const partyRole = `${String(link.party_id)}:${role}`;
      if (
        !sources.has(sourceKey) ||
        seenSources.has(sourceKey) ||
        seenRoles.has(partyRole) ||
        (typeof link.role === "string" && link.role !== role) ||
        (link.confirmed !== undefined &&
          ![true, 1, "1"].includes(
            link.confirmed as boolean | number | string
          )) ||
        (link.confirmed_at !== undefined && link.confirmed_at === null)
      )
        roleConflicts++;
      seenSources.add(sourceKey);
      seenRoles.add(partyRole);
    }
    return { roles, linkedRecords: links.length, roleConflicts };
  };

  const restoreSnapshotToTemporaryTable = async () => {
    const connection = await pool.getConnection();
    try {
      const [rows] = await connection.query<RowDataPacket[]>(
        "SELECT * FROM xm_party_links WHERE store_id=?",
        [storeId]
      );
      const name = `unified_dry_links_${randomUUID().replaceAll("-", "")}`;
      await connection.query(
        `CREATE TEMPORARY TABLE ${identifier(name)} LIKE xm_party_links`
      );
      const { tables } = await metadata();
      const writable = (tables.get("xm_party_links") ?? [])
        .filter(column => !/(VIRTUAL|STORED) GENERATED/i.test(column.EXTRA))
        .map(column => column.COLUMN_NAME);
      if (writable.length === 0)
        throw new Error("Link snapshot has no writable columns");
      for (const row of rows) {
        await connection.query(
          `INSERT INTO ${identifier(name)} (${writable.map(identifier).join(",")}) VALUES (${writable.map(() => "?").join(",")})`,
          writable.map(column => row[column])
        );
      }
      const [restored] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM ${identifier(name)}`
      );
      const originalHash = hash(rows);
      const restoredHash = hash(restored);
      if (rows.length !== restored.length || originalHash !== restoredHash)
        throw new Error("Temporary link restoration differs from snapshot");
      return {
        temporaryTable: name,
        originalCount: rows.length,
        restoredCount: restored.length,
        originalHash,
        restoredHash,
        exact: true,
      };
    } finally {
      // No DROP/DELETE/reset. MySQL expires the unique temporary table when
      // this test pool closes its connection in afterAll.
      connection.release();
    }
  };

  const linkOwnership = async () => {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM xm_party_links WHERE store_id=?",
      [storeId]
    );
    return hash(
      rows.map(row =>
        Object.fromEntries(
          Object.entries(row).filter(([name]) =>
            [
              "store_id",
              "party_id",
              "source_key",
              "role",
              "source_id",
              "source_type",
              "confirmed",
            ].includes(name)
          )
        )
      )
    );
  };

  const evidence = async (value: Record<string, unknown>) => {
    const directory = "/home/ubuntu/xm-rc/unified-proof";
    await mkdir(directory, { recursive: true });
    await writeFile(
      `${directory}/dry.json`,
      `${JSON.stringify({ format: 1, syntheticOnly: true, hash: "per-run keyed HMAC-SHA256; key and row values omitted", ...value }, null, 2)}\n`,
      { mode: 0o600 }
    );
  };

  return {
    financial,
    linkInventory,
    restoreSnapshotToTemporaryTable,
    linkOwnership,
    evidence,
  };
}
