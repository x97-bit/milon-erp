// TEST ONLY. No runtime module imports this adapter. It is not a SQL engine and does not
// claim to establish MySQL locking/isolation/index semantics. Complex queue SQL is recorded
// for assertions and receives explicit fixture responses rather than a second domain implementation.
import { getTableName, SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";

const dialect = new MySqlDialect();
export type DoubleQuery = { op: string; table: string; sql: string; params: unknown[]; locked: boolean; limit?: number; projection?: any };
export function compilePredicate(value: any) { return value ? dialect.sqlToQuery(value) : { sql: "", params: [] }; }
export function createDomainDouble() {
  let rows: Record<string, any[]> = {};
  let tail = Promise.resolve();
  let transactionDepth = 0;
  const queries: DoubleQuery[] = [];
  let failInsertTable: string | undefined;
  let dropUpdateTable: string | undefined;
  let relationId: string | null = null;
  const responseOverrides: ((q: DoubleQuery, rows: Record<string, any[]>) => any[] | undefined)[] = [];
  const tableName = (table: any) => getTableName(table);
  const copy = <T>(value: T): T => structuredClone(value);
  // Evaluate only Drizzle's basic bound equality/AND/OR predicates used by command paths.
  function matches(row: any, predicate: any): boolean {
    if (!predicate) return true;
    const q = compilePredicate(predicate);
    const tokens = q.sql.match(/`[^`]+`\.`[^`]+`|\?|\(|\)|<=|>=|<>|=|<|>|\b(?:and|or|is|not|null|in)\b/gi) ?? [];
    let i = 0, p = 0;
    function scalar(): any {
      const token = tokens[i++];
      if (token === "?") return q.params[p++];
      if (token?.startsWith("`")) {
        const dbName = token.split(".")[1].replaceAll("`", "");
        const mapping = Object.values(schema).find((t: any) => { try { return tableName(t) === token.split(".")[0].replaceAll("`", ""); } catch { return false; } }) as any;
        const key = Object.keys(mapping ?? {}).find(k => mapping[k]?.name === dbName);
        const relation = token.split(".")[0].replaceAll("`", "");
        const source = relation === "users" && row.ownerOpenId ? rows.users?.find(u => u.openId === row.ownerOpenId) : row;
        return source?.[key ?? dbName];
      }
      if (token?.toLowerCase() === "null") return null;
      throw new Error(`Unsupported scalar in test adapter: ${q.sql}`);
    }
    function atom(): boolean {
      if (tokens[i] === "(") { i++; const v = expression(); if (tokens[i++] !== ")") throw new Error("unbalanced predicate"); return v; }
      const a = scalar(); const op = tokens[i++]?.toLowerCase();
      if (op === "is") { const not = tokens[i]?.toLowerCase() === "not"; if (not) i++; i++; return not ? a != null : a == null; }
      const b = scalar(); const av = a instanceof Date ? a.getTime() : a; const bv = b instanceof Date ? b.getTime() : b;
      if (op === "=") return av === bv;
      if (op === "<>") return av !== bv;
      if (op === "<") return av < bv;
      if (op === ">") return av > bv;
      if (op === "<=") return av <= bv;
      if (op === ">=") return av >= bv;
      throw new Error(`Unsupported comparison in test adapter: ${q.sql}`);
    }
    function conjunction(): boolean { let v = atom(); while (tokens[i]?.toLowerCase() === "and") { i++; const rhs = atom(); v = v && rhs; } return v; }
    function expression(): boolean { let v = conjunction(); while (tokens[i]?.toLowerCase() === "or") { i++; const rhs = conjunction(); v = v || rhs; } return v; }
    return expression();
  }
  function columnKey(table: any, column: any): string { return Object.keys(table).find(k => table[k] === column) ?? column.name; }
  function project(value: any, row: any, rootTable: any): any {
    if (value instanceof SQL) {
      const text = compilePredicate(value).sql;
      if (text.includes("agent_commissions rel")) return relationId;
      throw new Error(`Complex SQL requires a fixture response: ${text}`);
    }
    if (value?.table) {
      const source = tableName(value.table) === tableName(rootTable) ? row : rows[tableName(value.table)]?.find(r =>
        tableName(value.table) === "users" ? r.openId === row.ownerOpenId : r.id === row.assigneeAgentId);
      return source?.[columnKey(value.table, value)] ?? null;
    }
    try { if (tableName(value) === tableName(rootTable)) return copy(row); } catch { /* nested shape */ }
    return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, project(field, row, rootTable)]));
  }
  function select(projection?: any) {
    let table: any, predicate: any, cap: number | undefined, locked = false;
    let sort: any[] = [];
    const q: any = {
      from(t: any) { table = t; return q; }, where(w: any) { predicate = w; return q; },
      innerJoin() { return q; }, leftJoin() { return q; }, limit(n: number) { cap = n; return q; },
      for() { locked = true; return q; }, orderBy(...fields: any[]) { sort = fields; return q; },
      then(resolve: any, reject: any) {
        return Promise.resolve().then(() => {
          const compiled = compilePredicate(predicate);
          const evidence = { op: "select", table: tableName(table), sql: compiled.sql, params: compiled.params, locked, limit: cap, projection };
          queries.push(evidence);
          for (const override of responseOverrides) { const result = override(evidence, rows); if (result !== undefined) return copy(result); }
          let selected = (rows[tableName(table)] ?? []).filter(row => matches(row, predicate));
          if (sort.length) selected = [...selected].sort((a,b) => (b.openSlot ?? 0) - (a.openSlot ?? 0) || b.createdAt - a.createdAt || String(b.id).localeCompare(String(a.id)));
          if (cap !== undefined) selected = selected.slice(0, cap);
          return copy(selected.map(row => projection ? Object.fromEntries(Object.entries(projection).map(([key, field]) => [key, project(field, row, table)])) : row));
        }).then(resolve, reject);
      },
    };
    return q;
  }
  function insert(table: any) {
    return { async values(input: any) {
      const name = tableName(table); queries.push({ op: "insert", table: name, sql: "", params: [], locked: false });
      if (name === failInsertTable) throw new Error("Synthetic failure");
      rows[name] ??= [];
      for (const item of (Array.isArray(input) ? input : [input])) {
        const record = { commandKeyHash: null, fingerprint: null, subscriptionId: null, commissionId: null, effectId: null, executionSlot: null, ...copy(item) };
        if (name === "renewal_requests" && rows[name].some(r => r.storeId === record.storeId && r.purpose === record.purpose && r.openSlot === 1 && record.openSlot === 1)) throw new Error("synthetic unique open constraint");
        if (name === "renewal_request_events" && rows[name].some(r =>
          (record.commandKeyHash && r.storeId === record.storeId && r.operation === record.operation && r.commandKeyHash === record.commandKeyHash) ||
          (record.executionSlot === 1 && r.requestId === record.requestId && r.executionSlot === 1))) throw new Error("synthetic unique receipt constraint");
        rows[name].push(record);
      }
      return [{ affectedRows: 1 }];
    } };
  }
  function update(table: any) {
    return { set(patch: any) { return { async where(predicate: any) {
      const compiled = compilePredicate(predicate); queries.push({ op: "update", table: tableName(table), ...compiled, locked: false });
      let affectedRows = 0;
      if (tableName(table) === dropUpdateTable) return [{ affectedRows }];
      for (const row of rows[tableName(table)] ?? []) if (matches(row, predicate)) { Object.assign(row, copy(patch)); affectedRows++; }
      return [{ affectedRows }];
    } }; } };
  }
  const api: any = { select, insert, update, async transaction(run: (tx: any) => any, config?: unknown) {
    // Deterministically serialize transaction doubles; no assertion of real database lock behavior.
    let release!: () => void;
    const previous = tail; tail = new Promise<void>(r => { release = r; }); await previous;
    const backup = copy(rows); transactionDepth++;
    queries.push({ op: "begin", table: "", sql: JSON.stringify(config ?? {}), params: [], locked: false });
    try { const result = await run({ select, insert, update }); queries.push({ op: "commit", table: "", sql: "", params: [], locked: false }); return result; }
    catch (error) { rows = backup; queries.push({ op: "rollback", table: "", sql: "", params: [], locked: false }); throw error; }
    finally { transactionDepth--; release(); }
  } };
  return { db: api, queries, overrides: responseOverrides,
    seed(table: any, value: any[]) { rows[tableName(table)] = copy(value); },
    rows(table: any): any[] { return rows[tableName(table)] ?? []; },
    setRelation(id: string | null) { relationId = id; },
    failInsert(table?: any) { failInsertTable = table ? tableName(table) : undefined; },
    dropUpdate(table?: any) { dropUpdateTable = table ? tableName(table) : undefined; },
    get inTransaction() { return transactionDepth > 0; },
  };
}
