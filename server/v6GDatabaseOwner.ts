/** Own only resource lifetime. No imports, connections, timers or ambient transaction.
 * Failed initialization is retryable; shutdown never initializes an unused pool.
 * Once shutdown begins, no request may reuse the closed pool/database.
 */
export function createDatabaseOwner<P extends object, D extends object>(dependencies: {
  createPool: () => P;
  createDatabase: (pool: P) => D;
  closePool: (pool: P) => Promise<void>;
}) {
  let pool: P | undefined;
  let database: D | undefined;
  let stopped = false;
  let ending: Promise<void> | undefined;
  const assertRunning = () => {
    if (stopped) throw new Error("DATABASE_INFRASTRUCTURE_CLOSED");
  };
  const getPool = () => {
    assertRunning();
    return pool ??= dependencies.createPool();
  };
  const getDatabase = () => {
    assertRunning();
    return database ??= dependencies.createDatabase(getPool());
  };
  const end = (): Promise<void> => {
    if (ending) return ending;
    stopped = true;
    // Promise boundary also preserves a synchronous close failure for every caller.
    ending = pool ? Promise.resolve().then(() => dependencies.closePool(pool!)) : Promise.resolve();
    return ending;
  };
  return { getPool, getDatabase, end };
}
