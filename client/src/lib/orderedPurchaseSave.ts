/** UI coordinator only: stops at the first unconfirmed result; never retries a financial write. */
export async function savePurchasesInOrder<T extends { id: string }>(
  items: readonly T[],
  save: (item: T) => Promise<unknown>,
  onConfirmed: (id: string) => void
): Promise<void> {
  for (const item of items) {
    await save(item);
    onConfirmed(item.id);
  }
}
