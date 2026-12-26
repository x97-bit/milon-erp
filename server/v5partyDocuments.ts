import { sql, type SQL } from 'drizzle-orm';
import type { UnifiedScope } from '../shared/unified';
import { deny, type Claim } from './v2partyService';

/** Native references never create a second receivable beside their debt/contract.
 * NULL paid is intentionally unknown, not a missing credit-document proof. */
export function partyDocuments(scope:UnifiedScope):SQL[]{
  if(!scope.customer)return [];
  const rows:SQL[]=[];
  if(scope.can.sale)for(const currency of ['IQD','USD'] as const){
    const amount=currency==='IQD'?sql`s.totalPriceDinar`:sql`s.totalPriceUSD`;
    rows.push(sql`SELECT CONCAT('sale:',s.id,':',${currency}) eventKey,'sale' section,s.id sourceId,COALESCE(NULLIF(s.invoiceNumber,''),s.id) ref,s.saleDate eventDate,CONCAT('فاتورة بيع — ',s.status) label,${currency} currency,${amount} amount,NULL remaining,NULL side,NULL due,NULL paid,s.payment_method method,NULL reversalOf,
      IF(s.saleDate IS NULL OR s.saleDate NOT REGEXP '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' OR CAST(RIGHT(s.saleDate,2) AS UNSIGNED)>DAY(LAST_DAY(CONCAT(LEFT(s.saleDate,7),'-01'))) OR ${amount} IS NULL OR ${amount}<0 OR (s.status='posted' AND s.sale_type='credit' AND NOT EXISTS(SELECT 1 FROM debts d INNER JOIN debt_transactions t ON BINARY t.debt_id=BINARY d.id AND BINARY t.sale_id=BINARY s.id WHERE d.store_id=s.store_id AND BINARY d.customer_profile_id=BINARY s.customer_profile_id AND d.direction='receivable' AND d.currency='IQD' AND BINARY d.id=BINARY s.linked_debt_id AND t.type='purchase' AND t.external_maintenance_id IS NULL AND t.amount=s.totalPriceDinar)) OR (NULLIF(s.linked_debt_id,'') IS NOT NULL AND NULLIF(s.linked_installment_id,'') IS NOT NULL),1,0) incomplete
      FROM sales s WHERE s.store_id=${scope.storeId} AND BINARY s.customer_profile_id=BINARY ${scope.customer} AND ${currency==='IQD'?sql`(s.totalPriceDinar IS NULL OR s.totalPriceDinar<>0 OR COALESCE(s.totalPriceUSD,0)=0)`:sql`s.totalPriceUSD IS NOT NULL AND s.totalPriceUSD<>0`}`);
  }
  // A split delivery posts only its unpaid part to debt. Prove the difference
  // from the unique delivery event and its own collection journals. Never infer
  // allocation from a later payment on the customer's combined debt.
  const event=sql`IF(JSON_VALID(e.metadata),e.metadata,'{}')`;
  const split=sql`(t.amount>0 AND t.amount<m.charge_amount AND 1=(
    SELECT COUNT(*) FROM maintenance_events e WHERE e.store_id=m.store_id AND e.maintenance_type='external'
      AND BINARY e.maintenance_id=BINARY m.id AND e.event_type='delivered'
  ) AND EXISTS (SELECT 1 FROM maintenance_events e WHERE e.store_id=m.store_id AND e.maintenance_type='external'
      AND BINARY e.maintenance_id=BINARY m.id AND e.event_type='delivered'
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.customerProfileId'))=BINARY m.customer_profile_id
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.linkedDebtId'))=BINARY d.id
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.paymentMethod'))='credit'
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.originalChargeAmount'))=CAST(m.charge_amount AS CHAR)
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.creditAmount'))=CAST(CAST(t.amount AS UNSIGNED) AS CHAR)
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.depositApplied'))='0'
      AND BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.amountCollected'))=CAST(CAST(m.charge_amount-t.amount AS UNSIGNED) AS CHAR)
      AND m.charge_amount-t.amount=(SELECT SUM(j.debit_amount_iqd) FROM journal_entries j
        WHERE j.store_id=m.store_id AND j.reference_type='external_maintenance' AND BINARY j.reference_id=BINARY m.id
        AND j.entry_type='maintenance' AND j.credit_amount_iqd=0 AND j.debit_amount_iqd>0
        AND BINARY j.id IN (BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.allocations[0].journalEntryId')),
                            BINARY JSON_UNQUOTE(JSON_EXTRACT(${event},'$.allocations[1].journalEntryId'))))
  ))`;
  if(scope.can.maintenance)rows.push(sql`SELECT CONCAT('maintenance:',m.id) eventKey,'maintenance' section,m.id sourceId,m.id ref,m.received_date eventDate,CONCAT('أمر صيانة — ',m.status) label,'IQD' currency,m.charge_amount amount,NULL remaining,NULL side,NULL due,NULL paid,m.payment_method method,NULL reversalOf,
    IF(m.received_date IS NULL OR m.received_date NOT REGEXP '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' OR CAST(RIGHT(m.received_date,2) AS UNSIGNED)>DAY(LAST_DAY(CONCAT(LEFT(m.received_date,7),'-01'))) OR m.charge_amount IS NULL OR m.charge_amount<0 OR (m.status='delivered' AND m.payment_method='credit' AND NOT EXISTS(SELECT 1 FROM debts d INNER JOIN debt_transactions t ON BINARY t.debt_id=BINARY d.id AND BINARY t.external_maintenance_id=BINARY m.id WHERE d.store_id=m.store_id AND BINARY d.customer_profile_id=BINARY m.customer_profile_id AND BINARY d.id=BINARY m.linked_debt_id AND d.direction='receivable' AND d.currency='IQD' AND t.type='purchase' AND t.sale_id IS NULL AND (t.amount=m.charge_amount OR ${split}))),1,0) incomplete
    FROM external_maintenance m WHERE m.store_id=${scope.storeId} AND BINARY m.customer_profile_id=BINARY ${scope.customer}`);
  return rows;
}

export function planPartyOffset(items:{claim:Claim;amount:bigint}[]):bigint{
  const seen=new Set<string>();let currency:string|undefined,receivable=0n,payable=0n;
  for(const {claim:c,amount} of items){
    const key=`${c.sourceType}:${c.sourceId}:${c.currency}`;
    if(!['IQD','USD'].includes(c.currency)||!['debt','supplier','installment','delivery','technician_internal','technician_external'].includes(c.sourceType)||!c.sourceId||seen.has(key)||currency&&currency!==c.currency||amount<=0n||amount>c.remaining||!['receivable','payable'].includes(c.side))return deny('تفاصيل المقاصة مكررة أو تتجاوز المصدر أو تخلط العملات');
    seen.add(key);currency=c.currency;
    if(c.side==='receivable')receivable+=amount;else payable+=amount;
  }
  if(receivable<=0n||receivable!==payable)return deny('يجب أن تتساوى الذمم المتقابلة المعتمدة صراحةً');
  return receivable;
}
