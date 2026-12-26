/** Engineering coverage is not approval to activate accounting in production. */
import { financialSourceCoverage } from './v5ledgerCoverage';
export const ledgerCoverage={
 mode:'SHADOW' as const,productionActivation:false,historicalMigration:false,openingApprovalRequired:true,
 matrix:financialSourceCoverage,accountMappingsApprovalRequired:true,cutoverApprovalRequired:true,
 implemented:['sales','credit_sales','sales_returns','purchases','supplier_payments','purchase_returns','customer_payments','customer_advances','cash_supplier_advances','supplier_advance_allocations','cash_operations','bank_wallet_internal_transfers','delivery_settlement','delivery_fees','maintenance_delivery','technician_obligations','technician_settlements','employee_salaries','employee_advances','operating_expenses','valued_inventory_adjustments','valued_inventory_writeoffs','shadow_reversals','cash_sales_exchanges','multi_period_trial_balance'],
 excluded:[
  {source:'cancellations',reason:'الإلغاء التاريخي لا يحفظ لقطة توزيع مالية وربط تكلفة أصل كافيين؛ يبقى العكس المعتمد لقيد الظل مستقلاً ولا يخمن مستند إلغاء'},
  {source:'financed_exchanges',reason:'فرق الاستبدال الممول يحتاج دليل فصل رد القبض عن تخفيض الذمة؛ الاستبدال المدعوم يقتصر على النقد المباشر'},
  {source:'unproven_party_allocations_and_same_control_offsets',reason:'التخصيص والمقاصة المثبتان يدعمان من التسوية الأصلية؛ تفاصيل بلا دليل دفع أو مقاصة داخل حساب تحكم واحد تبقى معزولة'},
  {source:'supplier_advance_openings_and_transfers',reason:'اعتماد الرصيد السابق ونقل سلفة الطرف ليسا صرفاً جديداً؛ يستلزمان سياسة افتتاح وربط تاريخي منفصلين'},
  {source:'unvalued_historical_stock',reason:'لا يستنتج دفتر الأستاذ قيمة حركة بلا تكلفة وملكية تاريخيتين موثقتين'},
  {source:'inventory_capitalization_counterpart',reason:'دليل زيادة تكلفة الصيانة لا يحدد الحساب المقابل أو يمنع تكرار الأجر والقطع؛ لا يخترع الدفتر سياسة رسملة'},
  {source:'standalone_bank_wallet_counterpart',reason:'الإيداع أو السحب المستقل لا يحدد الحساب المقابل؛ المستندات المرتبطة بقناة الأصل تبقى مدعومة'},
  {source:'partial_or_unproven_operational_reversals',reason:'العكس الكامل المثبت يدعم صراحة من سطور الأصل؛ مبلغ جزئي أو دليل غير كاف معزول، ولا ترحيل تشغيلي تلقائي'},
 ],
 notCertification:true,
};
