type Receipt = { id: string; notes?: string | null };
export function debtReceiptDisplay(row: Receipt) {
  const reversing = /^dpay-reversal-[a-f0-9]{40}$/.test(row.id);
  const replacing = /^dpay-replacement-[a-f0-9]{40}$/.test(row.id);
  if (!reversing && !replacing) return { label: null, note: row.notes || null, original: null };
  const label = reversing ? 'عكس دفعة دين' : 'دفعة بديلة';
  try {
    const record = JSON.parse(row.notes || '');
    if (record.version === 1 && record.kind === (reversing ? 'debt_payment_reversal' : 'debt_payment_replacement') && typeof record.reason === 'string') {
      return { label, note: record.reason, original: reversing && typeof record.originalPaymentId === 'string' ? record.originalPaymentId as string : null };
    }
  } catch { /* Internal evidence is not customer copy. */ }
  return { label, note: null, original: null };
}
