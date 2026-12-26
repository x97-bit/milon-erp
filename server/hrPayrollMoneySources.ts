import { sourceKey, type DailyMoneyInput, type JournalRowInput, type SourceInfo } from "../shared/dailyMoney";

/** Each payment journal is an immutable event. A re-paid payroll can have a
 * different channel/reference; its mutable row must never relabel an earlier
 * payment. The persisted payment description carries the original channel. */
export function payrollJournalMoneySource(journal: JournalRowInput): SourceInfo {
  const bank = / — تحويل بنكي: (.+)$/.exec(journal.description);
  if (bank) return { method: "bank_transfer", reference: bank[1].trim(), party: journal.relatedParty };
  if (/ — نقدي$/.test(journal.description)) return { method: "cash", reference: null, party: journal.relatedParty };
  // Do not guess the channel of unlinked historical evidence.
  return { method: null, reference: null, party: journal.relatedParty };
}

/** Preserve the builder's chronological one-to-one cash/journal pairing, but
 * give each payroll payment its own source key. This is a report-only adapter:
 * no stored reference is rewritten and no compensation is counted as cash. */
export function withPayrollEventMoneySources(input: DailyMoneyInput): DailyMoneyInput {
  const journalPool = new Map<string, JournalRowInput>();
  for (const row of [...input.journalForTill, ...input.journalDay]) if (row.entryType === "payroll_payment") journalPool.set(row.id, row);
  if (!journalPool.size) return input;
  const sources = { ...input.sources };
  const journals = [...journalPool.values()].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const tillPool = new Map([...input.tillForJournal, ...input.tillDay].map(row => [row.id, row]));
  const used = new Set<string>();
  const paired = new Map<string, string>();
  const time = (value: Date | string) => value instanceof Date ? value.getTime() : new Date(value).getTime();
  for (const till of [...tillPool.values()].sort((a, b) => time(a.createdAt) - time(b.createdAt) || a.id.localeCompare(b.id))) {
    if (till.transactionType !== "payroll_payment") continue;
    const journal = journals.find(row => !used.has(row.id) && row.referenceType === till.referenceType && row.referenceId === till.referenceId && payrollJournalMoneySource(row).method !== "bank_transfer");
    if (journal) { used.add(journal.id); paired.set(till.id, journal.id); }
  }
  for (const journal of journals) sources[sourceKey("payroll_payment_event", journal.id)] = payrollJournalMoneySource(journal);
  const mapJournal = (row: JournalRowInput) => row.entryType === "payroll_payment"
    ? { ...row, referenceType: "payroll_payment_event", referenceId: row.id } : row;
  const mapTill = (row: DailyMoneyInput["tillDay"][number]) => paired.has(row.id)
    ? { ...row, referenceType: "payroll_payment_event", referenceId: paired.get(row.id)! } : row;
  return { ...input, sources, journalDay: input.journalDay.map(mapJournal), journalForTill: input.journalForTill.map(mapJournal), tillDay: input.tillDay.map(mapTill), tillForJournal: input.tillForJournal.map(mapTill) };
}
