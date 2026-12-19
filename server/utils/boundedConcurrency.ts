/**
 * DBP-09: run an async mapper over items with at most `limit` in flight, keeping
 * result order equal to input order. Used where a tenant-wide fan-out would
 * otherwise open one database read per employee/row at once while a store lock
 * is held. The first rejection rejects the whole call (same as Promise.all);
 * no further items are started after it.
 */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("concurrency limit must be a positive integer");
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next++;
      try {
        results[index] = await mapper(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
