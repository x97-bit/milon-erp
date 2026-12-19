/**
 * Stock-count movement note, written by inventory.stockCount. Keeps the
 * recorded (system) and physical quantities so count history needs no schema
 * change. Legacy notes («جرد فعلي: X، فرق: ±d») still parse.
 */
export function formatStockCountNote(params: { physicalQuantity: number; recordedQuantity: number; difference: number; notes?: string | null }): string {
  const signed = `${params.difference >= 0 ? "+" : ""}${params.difference}`;
  const base = `جرد فعلي: ${params.physicalQuantity}، النظام: ${params.recordedQuantity}، فرق: ${signed}`;
  const userNote = params.notes?.trim();
  return userNote ? `${base} — ${userNote}` : base;
}
export function parseStockCountNote(notes: unknown, difference: number): { physicalQuantity: number | null; recordedQuantity: number | null; note: string } {
  const text = notes === null || notes === undefined ? "" : String(notes);
  const physicalMatch = text.match(/جرد فعلي:\s*(-?\d+)/);
  const recordedMatch = text.match(/النظام:\s*(-?\d+)/);
  const physicalQuantity = physicalMatch ? Number(physicalMatch[1]) : null;
  let recordedQuantity = recordedMatch ? Number(recordedMatch[1]) : null;
  if (recordedQuantity === null && physicalQuantity !== null) recordedQuantity = physicalQuantity - difference;
  const separator = text.indexOf(" — ");
  const note = physicalMatch ? (separator >= 0 ? text.slice(separator + 3).trim() : "") : text.trim();
  return { physicalQuantity, recordedQuantity, note };
}
