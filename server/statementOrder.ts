/** Sorting metadata stays private; never add invented instants to statement rows. */
export function statementOrder<T extends { date: string; id: string }>() {
  const instants = new Map<T, number>();
  function record(entry: T, value: unknown) {
    const time = value instanceof Date ? value.getTime()
      : typeof value === "string" && /[T ]\d{2}:\d{2}/.test(value) ? Date.parse(value) : NaN;
    // Unknown instants sort together after known ones, not as midnight.
    if (Number.isFinite(time)) instants.set(entry, time);
    return entry;
  }
  function sort(entries: T[], tieRank: (row: T) => number) {
    entries.sort((a, b) => {
      const dateOrder = a.date.localeCompare(b.date);
      if (dateOrder) return dateOrder;
      const left = instants.get(a) ?? Infinity;
      const right = instants.get(b) ?? Infinity;
      if (left !== right) return left - right;
      return tieRank(a) - tieRank(b) || a.id.localeCompare(b.id);
    });
  }
  return { record, sort };
}
