import { sql, type SQL } from 'drizzle-orm';
import type { UnifiedScope } from '../shared/unified';
import { v2Enabled } from './v2Gate';

type Supplemental = {history:SQL[];events:SQL[]};
/** All supplemental documents are evidence only (NULL side/remaining). The
 * stored supplier balance remains the single claim, including return reductions.
 * Unallocated advances/return credits belong to independent exposure, not here. */
export function supplierSettlementSQL(scope:UnifiedScope,validDate:(value:SQL)=>SQL):Supplemental {
  const store=scope.storeId,supplier=scope.supplier!;
  const history:SQL[]=[],events:SQL[]=[];
  const emit=(key:SQL,id:SQL,ref:SQL,date:SQL,label:SQL,currency:SQL,delta:SQL,bad:SQL,from:SQL,where:SQL,reversalOf:SQL=sql`NULL`)=>{
    history.push(sql`SELECT CONVERT(${currency} USING utf8mb4) COLLATE utf8mb4_bin AS currency,${delta} AS delta,${bad} AS bad FROM ${from} WHERE ${where}`);
    events.push(sql`SELECT ${key} AS eventKey,'supplier' AS section,${id} AS sourceId,${ref} AS ref,
      ${date} AS eventDate,${label} AS label,${currency} AS currency,${delta} AS amount,
      NULL AS remaining,NULL AS side,NULL AS due,NULL AS paid,NULL AS method,
      ${reversalOf} AS reversalOf,${bad} AS incomplete FROM ${from} WHERE ${where}`);
  };
  const scaled=(units:SQL,currency:SQL)=>sql`CAST(${units} / CASE WHEN ${currency}='USD' THEN 100 ELSE 1 END AS DECIMAL(24,2))`;
  if(v2Enabled(store,'party')) {
    emit(sql`CONCAT('supplier-opening:',op.id,':',oc.currency)`,sql`op.id`,sql`op.id`,sql`NULL`,sql`'رصيد افتتاحي مورد معتمد — بلا تاريخ مستند'`,sql`oc.currency`,
      sql`CAST(CASE WHEN oc.currency='USD' THEN op.amount_usd ELSE op.amount_iqd END AS DECIMAL(24,2))`,
      sql`CASE WHEN op.amount_iqd IS NULL OR op.amount_usd IS NULL OR NULLIF(TRIM(op.approved_by),'') IS NULL OR NULLIF(TRIM(op.reference),'') IS NULL OR op.approved_at IS NULL OR op.approved_at>CURRENT_TIMESTAMP THEN 1 ELSE 0 END`,
      sql`xm_supplier_opening_proofs op CROSS JOIN (SELECT 'IQD' currency UNION ALL SELECT 'USD' currency) oc`,sql`op.store_id=${store} AND op.supplier_id=${supplier}`);
    const payload=sql`CASE WHEN JSON_VALID(a.details) THEN a.details ELSE '{}' END`;
    const field=(key:string)=>sql`JSON_UNQUOTE(JSON_EXTRACT(${payload},${`$.${key}`}))`;
    const currency=field('currency'),date=validDate(field('effectiveDate')),delta=sql`CAST(${field('delta')} AS DECIMAL(24,2))`;
    const bad=sql`CASE WHEN NOT JSON_VALID(a.details) OR ${field('storeId')}<>${store}
      OR BINARY ${field('purchaseId')}<>BINARY p.id OR BINARY ${field('supplierId')}<>BINARY ${supplier}
      OR ${currency} NOT IN ('IQD','USD') OR BINARY ${currency}<>BINARY COALESCE(p.purchase_currency,'IQD')
      OR ${date} IS NULL OR ${field('delta')} IS NULL OR ${field('delta')} NOT REGEXP '^-?[0-9]+([.][0-9]{1,2})?$'
      OR ${field('sequence')} IS NULL OR ${field('sequence')} NOT REGEXP '^[1-9][0-9]*$'
      THEN 1 ELSE 0 END`;
    emit(sql`CONCAT('supplier-correction:',a.id)`,sql`a.id`,sql`p.id`,date,sql`'تصحيح مالي لفاتورة المورد'`,currency,delta,bad,
      sql`audit_log a INNER JOIN supplier_purchases p ON BINARY p.id=BINARY a.resource_id AND p.store_id = ${store} AND p.supplier_id = ${supplier}`,
      sql`a.store_id=${store} AND a.resource='supplier_purchases' AND a.action='supplier_purchase_financial_correction' AND ${field('version')}='2'`);
  }
  if(v2Enabled(store,'preturn')) {
    const divisor=sql`d.currency`;
    const bad=sql`CASE WHEN p.id IS NULL OR d.currency IS NULL OR d.currency NOT IN ('IQD','USD') OR BINARY d.currency<>BINARY COALESCE(p.purchase_currency,'IQD')
      OR d.status IS NULL OR d.status NOT IN ('posted','reversed') OR d.supplier_units IS NULL OR d.reduce_units IS NULL
      OR d.refund_units IS NULL OR d.future_units IS NULL OR d.reduce_units<0 OR d.refund_units<0 OR d.future_units<0
      OR d.reduce_units+d.refund_units+d.future_units<>d.supplier_units
      OR ${validDate(sql`d.effective_date`)} IS NULL
      OR (d.status='reversed' AND (d.reversal_id IS NULL OR ${validDate(sql`d.reversal_date`)} IS NULL OR d.reversal_date<d.effective_date))
      THEN 1 ELSE 0 END`;
    const from=sql`xm_v2_preturn_documents d LEFT JOIN supplier_purchases p ON BINARY p.id=BINARY d.purchase_id AND p.store_id = ${store} AND p.supplier_id = ${supplier}`;
    const where=sql`d.store_id=${store} AND d.supplier_id=${supplier}`;
    emit(sql`CONCAT('supplier-return:',d.id)`,sql`d.id`,sql`d.purchase_id`,validDate(sql`d.effective_date`),sql`'خفض ذمة مرتجع المورد'`,divisor,sql`-${scaled(sql`d.reduce_units`,divisor)}`,bad,from,where);
    emit(sql`CONCAT('supplier-return-reversal:',d.reversal_id)`,sql`d.reversal_id`,sql`d.purchase_id`,validDate(sql`d.reversal_date`),sql`'عكس خفض ذمة مرتجع المورد'`,divisor,scaled(sql`d.reduce_units`,divisor),bad,from,sql`${where} AND d.status='reversed'`,sql`CONCAT('supplier-return:',d.id)`);
    const allocationFrom=sql`xm_v2_preturn_allocations al INNER JOIN xm_v2_preturn_credits cr ON cr.store_id=${store} AND BINARY cr.id=BINARY al.credit_id AND cr.supplier_id=${supplier}
      INNER JOIN xm_v2_preturn_documents d ON d.store_id=${store} AND d.supplier_id=${supplier} AND BINARY d.id=BINARY cr.document_id
      INNER JOIN supplier_purchases p ON p.store_id = ${store} AND p.supplier_id = ${supplier} AND BINARY p.id=BINARY al.purchase_id`;
    const allocationBad=sql`CASE WHEN ${bad}=1 OR BINARY cr.currency<>BINARY d.currency OR BINARY cr.currency<>BINARY COALESCE(p.purchase_currency,'IQD')
      OR cr.total_units<>d.future_units OR cr.allocated_units<0 OR cr.allocated_units>cr.total_units
      OR cr.status NOT IN ('active','reversed') OR (cr.status='active' AND d.status<>'posted')
      OR al.units<=0 OR al.units IS NULL OR ${validDate(sql`al.effective_date`)} IS NULL OR al.effective_date<d.effective_date
      OR BINARY al.effective_date<BINARY p.purchase_date
      OR (al.reversal_id IS NOT NULL AND (${validDate(sql`al.reversal_date`)} IS NULL OR al.reversal_date<al.effective_date))
      OR (al.reversal_id IS NULL AND al.reversal_date IS NOT NULL) THEN 1 ELSE 0 END`;
    emit(sql`CONCAT('supplier-return-allocation:',al.id)`,sql`al.id`,sql`al.purchase_id`,validDate(sql`al.effective_date`),sql`'تخصيص ائتمان مرتجع المورد'`,sql`cr.currency`,sql`-${scaled(sql`al.units`,sql`cr.currency`)}`,allocationBad,allocationFrom,sql`al.store_id=${store}`);
    emit(sql`CONCAT('supplier-return-allocation-reversal:',al.reversal_id)`,sql`al.reversal_id`,sql`al.purchase_id`,validDate(sql`al.reversal_date`),sql`'عكس تخصيص ائتمان المرتجع'`,sql`cr.currency`,scaled(sql`al.units`,sql`cr.currency`),allocationBad,allocationFrom,sql`al.store_id=${store} AND al.reversal_id IS NOT NULL`,sql`CONCAT('supplier-return-allocation:',al.id)`);
  }
  if(v2Enabled(store,'freight')) {
    const freightFrom=sql`xm_v2_freight_liabilities fl LEFT JOIN xm_v2_freight_documents fd ON fd.store_id=${store} AND fd.supplier_id=${supplier} AND BINARY fd.id=BINARY fl.document_id`;
    const freightBad=sql`CASE WHEN fd.id IS NULL OR fd.kind IS NULL OR fd.kind NOT IN ('post','reverse') OR fl.currency IS NULL OR fl.currency NOT IN ('IQD','USD')
      OR BINARY fd.currency<>BINARY fl.currency OR fl.amount_units IS NULL OR NOT JSON_VALID(fd.payload_json)
      OR ${validDate(sql`fl.effective_date`)} IS NULL OR BINARY fl.effective_date<>BINARY fd.effective_date
      OR (fd.kind='reverse' AND fd.reverses_id IS NULL) THEN 1 ELSE 0 END`;
    emit(sql`CONCAT('supplier-freight:',fl.id)`,sql`fl.id`,sql`fd.id`,validDate(sql`fl.effective_date`),sql`'تكلفة اقتناء المورد / خصمه'`,sql`fl.currency`,scaled(sql`fl.amount_units`,sql`fl.currency`),freightBad,freightFrom,
      sql`fl.store_id=${store} AND fl.party_id=${supplier} AND fl.party_kind='supplier'`,sql`CASE WHEN fd.kind='reverse' THEN CONCAT('supplier-freight-document:',fd.reverses_id) ELSE NULL END`);
    const payload=sql`CASE WHEN JSON_VALID(fd.payload_json) THEN fd.payload_json ELSE '{}' END`;
    const field=(key:string)=>sql`JSON_UNQUOTE(JSON_EXTRACT(${payload},${`$.${key}`}))`;
    const paymentBad=sql`CASE WHEN NOT JSON_VALID(fd.payload_json) OR fd.currency NOT IN ('IQD','USD')
      OR ${field('partyKind')} IS NULL OR ${field('partyKind')} NOT IN ('supplier','third-party') OR ${field('partyId')} IS NULL
      OR BINARY ${field('currency')}<>BINARY fd.currency OR ${field('amountUnits')} IS NULL OR ${field('amountUnits')} NOT REGEXP '^[1-9][0-9]*$'
      OR ${field('journalId')} IS NULL OR ${field('originalId')} IS NULL OR ${validDate(sql`fd.effective_date`)} IS NULL
      OR (fd.kind='settle-reverse' AND fd.reverses_id IS NULL) THEN 1 ELSE 0 END`;
    emit(sql`CONCAT('supplier-freight-payment:',fd.id)`,sql`fd.id`,field('originalId'),validDate(sql`fd.effective_date`),sql`'تسوية تكلفة اقتناء المورد'`,sql`fd.currency`,
      sql`CASE WHEN fd.kind='settlement' THEN -${scaled(field('amountUnits'),sql`fd.currency`)} ELSE ${scaled(field('amountUnits'),sql`fd.currency`)} END`,paymentBad,sql`xm_v2_freight_documents fd`,
      sql`fd.store_id=${store} AND fd.supplier_id=${supplier} AND fd.kind IN ('settlement','settle-reverse') AND
        (NOT JSON_VALID(fd.payload_json) OR ${field('partyKind')} IS NULL OR ${field('partyKind')} NOT IN ('supplier','third-party') OR ${field('partyId')} IS NULL
          OR (${field('partyKind')}='supplier' AND BINARY ${field('partyId')}=BINARY ${supplier}))`,
      sql`CASE WHEN fd.kind='settle-reverse' THEN CONCAT('supplier-freight-payment:',fd.reverses_id) ELSE NULL END`);
  }
  return {history,events};
}
