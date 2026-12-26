import assert from 'node:assert/strict';

/** An independent aggregate over committed IQD lab documents. No fallback cost for historical rows. */
export async function sqlTotals(rows: (sql: string, params: string[]) => Promise<any[]>, store: string) {
  const [result] = await rows(`
    WITH scope AS (SELECT ? AS sid),
    phones AS (
      SELECT SUM(quantity) AS units, SUM(quantity * total_cost_dinar) AS valuation,
             COUNT(*) - COUNT(total_cost_dinar) AS unknown_cost
      FROM inventory JOIN scope ON store_id=sid
      WHERE product_type='phone' AND status IN ('in_stock','available')
    ),
    issued AS (
      SELECT SUM((i.quantity - i.returned_quantity) * i.purchase_cost_dinar) AS out_cost,
             COUNT(*) - COUNT(i.purchase_cost_dinar) AS missing
      FROM sale_items i JOIN sales s ON s.id=i.sale_id AND s.store_id=i.store_id
      JOIN scope ON i.store_id=sid WHERE s.status='posted'
    ),
    repairs AS (
      SELECT SUM(charge_amount) AS gross, SUM(parts_cost) AS consumed, SUM(labor_cost) AS technician
      FROM external_maintenance JOIN scope ON store_id=sid WHERE status IN ('completed','delivered')
    ),
    till AS (
      SELECT SUM(CASE direction WHEN 'in' THEN amount_iqd WHEN 'out' THEN -amount_iqd END) AS net_cash,
             COUNT(*) - COUNT(CASE WHEN direction IN ('in','out') THEN amount_iqd END) AS unknown_cash
      FROM cash_register_transactions JOIN scope ON store_id=sid
    )
    SELECT COALESCE(units,0) AS phones, COALESCE(valuation,0) AS phone_inventory,
      COALESCE((SELECT SUM(totalPriceDinar) FROM sales JOIN scope ON store_id=sid WHERE status='posted'),0)
        - COALESCE((SELECT SUM(refundAmountDinar) FROM \`returns\` JOIN scope ON store_id=sid WHERE status='completed'),0) AS sales,
      COALESCE(out_cost,0) AS cogs, COALESCE(gross,0) AS maintenance, COALESCE(consumed,0) AS parts,
      COALESCE(technician,0) AS technician, COALESCE(net_cash,0) AS cash,
      COALESCE((SELECT SUM(amount_dinar) FROM expenses JOIN scope ON store_id=sid WHERE category <> 'transport'),0) AS expense,
      COALESCE((SELECT SUM(amount_dinar) FROM expenses JOIN scope ON store_id=sid WHERE category='transport'),0) AS fee,
      COALESCE((SELECT SUM(remaining_amount) FROM debts JOIN scope ON store_id=sid),0) AS receivable,
      COALESCE((SELECT SUM(balance_iqd) FROM suppliers JOIN scope ON store_id=sid),0) AS payable,
      COALESCE((SELECT SUM(pending_balance_dinar) FROM delivery_companies JOIN scope ON store_id=sid),0) AS carrier,
      unknown_cost + missing + unknown_cash AS invalid_rows
    FROM phones CROSS JOIN issued CROSS JOIN repairs CROSS JOIN till`, [store]);
  assert.equal(Number(result.invalid_rows), 0);
  delete result.invalid_rows;
  const m = Object.fromEntries(Object.entries(result).map(([name, value]) => {
    assert.ok(value !== null && Number.isSafeInteger(Number(value)), name);
    return [name, Number(value)];
  }));
  m.net = (m.sales - m.cogs) + (m.maintenance - m.parts - m.technician) - (m.expense + m.fee);
  return m;
}
