import type { MySql2Database } from "drizzle-orm/mysql2";
import type { Pool } from "mysql2/promise";
import type * as schema from "../drizzle/schema";

/** Database contract, independent of database/bootstrap module evaluation. */
export type DatabaseExecutor = MySql2Database<typeof schema> & { $client: Pool };
/** Drizzle's transaction contract includes rollback; pooled/autocommit executors do not. */
export type TransactionExecutor = Parameters<Parameters<DatabaseExecutor["transaction"]>[0]>[0];
/** Non-locking projections may use either executor. Financial writes require TransactionExecutor. */
export type ReadExecutor = DatabaseExecutor | TransactionExecutor;
/** Snapshot projection capability: no write methods, raw execute or nested transactions. */
export type SelectExecutor = Readonly<Pick<TransactionExecutor, "select">>;
