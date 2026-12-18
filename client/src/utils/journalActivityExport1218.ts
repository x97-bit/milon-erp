import { journalEntryTypeLabel, journalReferenceLabel } from "../lib/journalPresentation";
import type { JournalActivityCopy1218 } from "../lib/journalActivityCopy1218";

type JournalExportEntry1218 = {
  sequenceNumber: number;
  entryDate: string;
  entryType: string;
  description: string;
  relatedParty: string | null;
  referenceType: string | null;
  referenceId: string | null;
  debitAmountIQD: number | null;
  creditAmountIQD: number | null;
  debitAmountUSD: string | number | null;
  creditAmountUSD: string | number | null;
};

type JournalExportTotals1218 = {
  count: number;
  debitIQD: number;
  creditIQD: number;
  debitUSD: number;
  creditUSD: number;
};

/** Preserve the existing column order, displayed rows and server period totals. */
export function journalActivityExportRows1218({
  entries,
  totals,
  periodLabel,
  copy,
  label,
}: {
  entries: readonly JournalExportEntry1218[];
  totals: JournalExportTotals1218 | undefined;
  periodLabel: string;
  copy: JournalActivityCopy1218;
  label: (source: string | null) => string;
}): (string | number)[][] {
  return [
    [copy.journal, copy.explanation],
    [copy.period, periodLabel, copy.exportScope],
    [copy.periodCount, totals?.count ?? entries.length, copy.displayedCount, entries.length],
    [copy.currencyHelp],
    [
      copy.entryNumber,
      copy.date,
      copy.type,
      copy.description,
      copy.party,
      copy.reference,
      `${copy.debit} IQD`,
      `${copy.credit} IQD`,
      `${copy.debit} USD`,
      `${copy.credit} USD`,
    ],
    ...entries.map(entry => [
      entry.sequenceNumber,
      entry.entryDate,
      label(journalEntryTypeLabel(entry.entryType)),
      entry.description,
      entry.relatedParty ?? "",
      [entry.referenceType ? label(journalReferenceLabel(entry.referenceType)) : null, entry.referenceId].filter(Boolean).join(" · "),
      Number(entry.debitAmountIQD) || 0,
      Number(entry.creditAmountIQD) || 0,
      Number(entry.debitAmountUSD) || 0,
      Number(entry.creditAmountUSD) || 0,
    ]),
    [],
    [
      copy.periodTotal, "", "", "", "", "",
      totals?.debitIQD ?? 0,
      totals?.creditIQD ?? 0,
      totals?.debitUSD ?? 0,
      totals?.creditUSD ?? 0,
    ],
  ];
}
