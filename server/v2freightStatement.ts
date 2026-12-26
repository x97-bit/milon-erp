import { TRPCError } from '@trpc/server';
import { formatUnits, type Currency } from '../shared/operationMoney';
import { freightPayments } from './v4freightSettlement';

export type FreightStatementEntry = {
  id: string; storeId: string; documentId: string; partyId: string; partyName: string;
  partyKind: string; currency: string; amountUnits: string; effectiveDate: string; evidenceRef: string;
};
export type FreightStatementDocument = {
  id: string; storeId: string; sourceRef: string; effectiveDate: string; currency: string;
  kind: string; reversesId?: string | null; payload: string;
};
function conflict(): never { throw new TRPCError({code: 'CONFLICT', message: 'أدلة ذمم تكلفة الوصول غير متصالحة؛ راجع المستند الأصلي قبل الاعتماد'}); };
const units = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^-?\d{1,20}$/.test(value)) return conflict();
  return BigInt(value);
};
const sum = (values: bigint[]) => values.reduce((total, value) => total + value, 0n);

/** Source-only accrual statement. Never infer payment from expense recognition or supplier balances.
 * Documents and entries are read in one snapshot by the caller; a missing source fails closed.
 * Full evidence lives in the immutable payload, not the legacy 160-character display column.
 */
export function buildFreightStatement(storeId: string, currency: Currency, entries: FreightStatementEntry[], documents: FreightStatementDocument[], options: {asOf?: string; partyId?: string} = {}) {
  if(documents.some(d=>!['post','reverse','settlement','settle-reverse'].includes(d.kind))) conflict();
  const paymentRecords = freightPayments(storeId, currency, documents);
  documents = documents.filter(d => d.kind === 'post' || d.kind === 'reverse');
  const docs = new Map<string, FreightStatementDocument>();
  const payloads = new Map<string, any>();
  for (const document of documents) {
    if (document.storeId !== storeId || document.currency !== currency || docs.has(document.id) || !['post', 'reverse'].includes(document.kind)) conflict();
    let result: any;
    try { result = JSON.parse(document.payload); } catch { return conflict(); }
    if (result?.version !== 1 || result.currency !== currency || !Array.isArray(result.components) || !result.components.length || !Array.isArray(result.liabilities)) conflict();
    if (document.kind === 'post' && (document.reversesId || result.sourceRef !== document.sourceRef)) conflict();
    const componentIds = new Set<string>();
    const parties = new Map<string, {kind: string; name: string; amount: bigint; refs: string[]}>();
    for (const component of result.components) {
      if (!component || typeof component.id !== 'string' || componentIds.has(component.id) || !['supplier', 'third-party'].includes(component.payeeKind) || !['capitalize', 'expense'].includes(component.treatment) || typeof component.partyId !== 'string' || typeof component.partyName !== 'string' || typeof component.evidenceRef !== 'string' || !component.evidenceRef.trim()) conflict();
      if (!['supplier-discount', 'shipping', 'handling', 'transportation', 'other-eligible', 'third-party-expense'].includes(component.kind) || (component.kind === 'third-party-expense' && (component.payeeKind !== 'third-party' || component.treatment !== 'expense'))) conflict();
      componentIds.add(component.id);
      const amount = units(component.signedUnits);
      if (amount === 0n || (component.kind === 'supplier-discount' ? amount >= 0n || component.payeeKind !== 'supplier' || component.treatment !== 'capitalize' : amount < 0n)) conflict();
      const prior = parties.get(component.partyId);
      if (prior && (prior.kind !== component.payeeKind || prior.name !== component.partyName)) conflict();
      parties.set(component.partyId, {kind: component.payeeKind, name: component.partyName, amount: (prior?.amount ?? 0n) + amount, refs: [...(prior?.refs ?? []), component.evidenceRef]});
    }
    if (parties.size !== result.liabilities.length || new Set(result.liabilities.map((p: any) => p.partyId)).size !== parties.size) conflict();
    for (const party of result.liabilities) {
      const expected = parties.get(party.partyId);
      if (!expected || expected.kind !== party.partyKind || expected.name !== party.partyName || expected.amount !== units(party.amountUnits) || JSON.stringify(expected.refs) !== JSON.stringify(party.evidenceRefs)) conflict();
    }
    const capitalized = sum(result.components.filter((c: any) => c.treatment === 'capitalize').map((c: any) => units(c.signedUnits)));
    const expense = sum(result.components.filter((c: any) => c.treatment === 'expense').map((c: any) => units(c.signedUnits)));
    if (capitalized !== units(result.capitalizedUnits) || expense !== units(result.expenseUnits) || capitalized + expense !== units(result.supplierDeltaUnits) + units(result.thirdPartyUnits)) conflict();
    if (sum([...parties.values()].filter(p => p.kind === 'supplier').map(p => p.amount)) !== units(result.supplierDeltaUnits) || sum([...parties.values()].filter(p => p.kind === 'third-party').map(p => p.amount)) !== units(result.thirdPartyUnits)) conflict();
    docs.set(document.id, document); payloads.set(document.id, result);
  }
  for (const document of documents.filter(d => d.kind === 'reverse')) {
    const original = document.reversesId ? docs.get(document.reversesId) : undefined;
    const result = payloads.get(document.id);
    if (!original || original.kind !== 'post' || document.effectiveDate < original.effectiveDate || result.originalId !== original.id) conflict();
    const {originalId: _originalId, ...originalResult} = result;
    if (JSON.stringify(originalResult) !== JSON.stringify(payloads.get(original.id))) conflict();
    if (documents.filter(d => d.kind === 'reverse' && d.reversesId === original.id).length !== 1) conflict();
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    const document = docs.get(entry.documentId), result = payloads.get(entry.documentId);
    const party = result?.liabilities.find((p: any) => p.partyId === entry.partyId);
    const key = `${entry.documentId}:${entry.partyId}`;
    if (entry.storeId !== storeId || entry.currency !== currency || !document || !party || seen.has(key) || entry.effectiveDate !== document.effectiveDate || entry.partyKind !== party.partyKind || entry.partyName !== party.partyName || units(entry.amountUnits) !== units(party.amountUnits) * (document.kind === 'reverse' ? -1n : 1n)) conflict();
    seen.add(key);
  }
  for (const document of documents) for (const party of payloads.get(document.id).liabilities) {
    if (!seen.has(`${document.id}:${party.partyId}`)) conflict();
  }
  const selected = entries.filter(e => (!options.asOf || e.effectiveDate <= options.asOf) && (!options.partyId || e.partyId === options.partyId))
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.documentId.localeCompare(b.documentId) || a.id.localeCompare(b.id));
  const accrued = selected.map(entry => {
    const document = docs.get(entry.documentId)!, result = payloads.get(entry.documentId), sign = document.kind === 'reverse' ? -1n : 1n;
    const components = result.components.filter((c: any) => c.partyId === entry.partyId).map((c: any) => ({id: c.id, kind: c.kind, treatment: c.treatment, evidenceRef: c.evidenceRef, amountUnits: String(units(c.signedUnits) * sign)}));
    return {...entry, sourceRef: result.sourceRef, sourceDocumentId: document.id, documentKind: document.kind, reversesId: document.reversesId ?? null, evidenceRefs: components.map((c: any) => c.evidenceRef), components, capitalizedUnits: String(sum(components.filter((c: any) => c.treatment === 'capitalize').map((c: any) => units(c.amountUnits)))), expenseUnits: String(sum(components.filter((c: any) => c.treatment === 'expense').map((c: any) => units(c.amountUnits)))), cashUnits: '0', bankUnits: '0', paymentChannel: null as string|null};
  });
  const payments = paymentRecords.filter(({document:d,payment:p}) => (!options.asOf || d.effectiveDate <= options.asOf) && (!options.partyId || p.partyId === options.partyId)).map(({document:d,payment:p}) => {
    const signed = BigInt(p.amountUnits) * (d.kind === 'settlement' ? -1n : 1n);
    return {id:d.id, storeId, documentId:d.id, sourceDocumentId:p.originalId, partyId:p.partyId, partyName:p.partyName, partyKind:p.partyKind, currency, amountUnits:String(signed), effectiveDate:d.effectiveDate, evidenceRef:p.reference, sourceRef:p.sourceRef, documentKind:d.kind, reversesId:d.reversesId??null, evidenceRefs:[p.reference], components:[] as any[], capitalizedUnits:'0', expenseUnits:'0', cashUnits:p.channel==='cash'?String(signed):'0', bankUnits:p.channel==='bank_transfer'?String(signed):'0', paymentChannel:p.channel};
  });
  const balances = new Map<string, bigint>();
  const priority = (kind:string) => kind==='post'?0:kind==='settlement'?1:kind==='settle-reverse'?2:3;
  const statement = [...accrued,...payments].sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)||priority(a.documentKind)-priority(b.documentKind)||a.documentId.localeCompare(b.documentId)||a.id.localeCompare(b.id)).map(entry=>{
    const balance=(balances.get(entry.partyId)??0n)+units(entry.amountUnits);balances.set(entry.partyId,balance);
    return {...entry,runningBalanceUnits:String(balance)};
  });
  return {currency, scope: 'تكلفة الوصول وسدادها المرتبط فقط؛ ذمة المورد هنا تغير إضافي وليست رصيده الكامل', entries: statement, balances: [...balances].map(([partyId, amount]) => ({partyId, amount: formatUnits(amount, currency), amountUnits: String(amount)})), cashUnits:String(sum(statement.map(e=>units(e.cashUnits)))), bankUnits:String(sum(statement.map(e=>units(e.bankUnits))))};
}
