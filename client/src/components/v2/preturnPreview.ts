import { parseUnits, formatUnits, limits, type Currency } from '@shared/operationMoney';

type CostPolicy = {policy:string;supplierUnit:number;inventoryUnit:number;supplierFreightUnit:number;nonRecoverableFreightUnit:number;previouslyExpensedUnits:string;originalQuantity:number};
type Source = { currency: string; originalUnitCost: string; originalUnitCostIqd: number; eligibleQuantity: number; sourceOutstanding?: string; outstanding: string; refundable: string;
  policy?:string; costPolicy?:CostPolicy|null; physicalQuantity?:number; priorQuantity?:number; soldQuantity?:number; historicalSoldCostIqd?:string };
export function preturnPreview(source: Source, quantity: string, reduce: string, cash: string, bank: string, future: string) {
  try {
    if (!['IQD', 'USD'].includes(source.currency)) throw Error('عملة المصدر غير مدعومة');
    const currency = source.currency as Currency;
    const units = (value: string) => parseUnits(value, currency, currency === 'IQD' ? limits.int : limits.journalUSD);
    const count = Number(quantity);
    if (!Number.isSafeInteger(count) || count < 1 || count > source.eligibleQuantity) throw Error('الكمية تتجاوز المخزون المؤهل غير المحجوز');
    const supplier = units(source.originalUnitCost) * BigInt(count);
    const reduced = units(reduce), refunded = units(cash) + units(bank), credited = units(future);
    if (reduced > units(source.sourceOutstanding ?? source.outstanding) || reduced > units(source.outstanding)) throw Error('خفض الذمة يتجاوز المتبقي المثبت');
    if (refunded > units(source.refundable)) throw Error('الاسترداد النقدي والبنكي يتجاوز الدفعات المثبتة');
    const difference = supplier - reduced - refunded - credited;
    let calculation: {supplierCostIqd:string;recoverableSupplierFreightIqd:string;recoverableThirdPartyFreightIqd:string;nonRecoverableFreightIqd:string;remainingInventoryCostIqd:string;previouslyConsumedCostIqd:string;historicalSoldCostIqd:string;freightObligationEffectIqd:string}|null = null;
    const basis = source.costPolicy;
    if (source.policy === 'proportional-nonrecoverable-freight-v1' && !basis) throw Error('دليل السياسة النسبية غير متاح');
    if (basis) {
      if (currency !== 'IQD' || source.policy !== basis.policy || ![basis.supplierUnit,basis.inventoryUnit,basis.supplierFreightUnit,basis.nonRecoverableFreightUnit,source.physicalQuantity,source.priorQuantity,source.soldQuantity].every(n => Number.isSafeInteger(n) && Number(n) >= 0) ||
        Number(source.physicalQuantity) + Number(source.priorQuantity) + Number(source.soldQuantity) !== basis.originalQuantity || basis.supplierUnit + basis.nonRecoverableFreightUnit !== basis.inventoryUnit || BigInt(basis.supplierUnit) * BigInt(count) !== supplier || basis.inventoryUnit !== source.originalUnitCostIqd) throw Error('دليل توزيع الكلفة والكمية غير متصالح');
      calculation = {supplierCostIqd:String(supplier),recoverableSupplierFreightIqd:String(BigInt(basis.supplierFreightUnit)*BigInt(count)),recoverableThirdPartyFreightIqd:'0',nonRecoverableFreightIqd:String(BigInt(basis.nonRecoverableFreightUnit)*BigInt(count)),remainingInventoryCostIqd:String(BigInt(basis.inventoryUnit)*BigInt(Number(source.physicalQuantity)-count)),previouslyConsumedCostIqd:basis.previouslyExpensedUnits,historicalSoldCostIqd:source.historicalSoldCostIqd || '0',freightObligationEffectIqd:'0'};
    }
    return { supplierAmount: formatUnits(supplier, currency), inventoryCostIqd: String(BigInt(source.originalUnitCostIqd) * BigInt(count)), calculation, difference: formatUnits(difference < 0n ? -difference : difference, currency), balanced: difference === 0n, error: '' };
  } catch (error) { return { balanced: false, error: error instanceof Error ? error.message : 'تعذرت معاينة التسوية' }; }
}
