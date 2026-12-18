import { describe, expect, it } from 'vitest';
import { warrantyRange } from './warrantySequence';
import { createSaleSchema } from './schemas';

describe('WR issuance bounds', () => {
  it('pads first issuance, then grows beyond four digits without wrapping', () => {
    expect(warrantyRange('2027', 0, 1)).toEqual(['WR-2027-0001']);
    expect(warrantyRange('2026', 9998, 3)).toEqual(['WR-2026-9999', 'WR-2026-10000', 'WR-2026-10001']);
  });
  it('never issues a number beyond the public verifier limit, even for a batch', () => {
    expect(warrantyRange('2026', 9999999998, 1)).toEqual(['WR-2026-9999999999']);
    expect(() => warrantyRange('2026', 9999999998, 2)).toThrow();
  });
  it.each([0, -1, 201, 1.5])('rejects invalid reservation size %s', size => {
    expect(() => warrantyRange('2026', 0, size)).toThrow();
  });
  it.each([-1, 1.5, 10000])('rejects an invalid coverage period %s before checkout', warrantyDays => {
    const sale = { customerName: '', sellerName: 'Test', saleDate: '2026-12-18', items: [{inventoryId:'i', name:'Phone'}] };
    expect(createSaleSchema.parse(sale).warrantyDays).toEqual(0);
    expect(createSaleSchema.safeParse({...sale, warrantyDays}).success).toBe(false);
  });
});
