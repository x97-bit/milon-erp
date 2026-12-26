import { workspaceV8Rc2Input as rc2Input, workspaceV8ReleaseUi as releaseUi, workspaceV8Sources, workspaceV8Edits, assertWorkspaceV8Source } from './fixtures/rc2/workspaceV8Proof';
import { checkedJson, historicBytes } from './fixtures/rc2/releaseProof';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { MILON_APP_HUES, getMilonAppHue } from '@/lib/milonAppHues';
import baseline from './fixtures/workspaceV8-call-contracts.json';

type Call = { expression: string; argument: string };
const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
function protectedCalls(text: string, filename: string): Call[] {
  const file = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rows: Call[] = [];
  const normalize = (node: ts.Node) => printer.printNode(ts.EmitHint.Unspecified, node, file).trim();
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const expression = normalize(node.expression);
      const method = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      const isDataHook = expression.startsWith('trpc.') && ['useQuery', 'useSuspenseQuery', 'useMutation', 'useInfiniteQuery'].includes(method);
      const isMutation = ['mutate', 'mutateAsync'].includes(method);
      const isStorage = /(?:^|\.)(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)$/.test(expression);
      const isPermission = /^(?:canView|canEdit|canDelete|canCreate|hasPermission|hasAccess|isGranted)$/.test(expression);
      if (isDataHook || isMutation || isStorage || isPermission) rows.push({expression, argument: method === 'useMutation' ? '' : node.arguments[0] ? normalize(node.arguments[0]) : ''});
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return rows;
}
// Source printer retains multi-line flags. Compare syntax trees, not whitespace:
// identifiers, literals, operators, property order and all children are retained.
function structure(argument: string): string {
  if (!argument) return '';
  const file = ts.createSourceFile('argument.tsx', `const __contract = (${argument});`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0];
  function shape(node: ts.Node): unknown {
    if (ts.isParenthesizedExpression(node)) return shape(node.expression);
    const children: unknown[] = [];
    ts.forEachChild(node, child => { children.push(shape(child)); });
    const value = ts.isIdentifier(node) ? node.text : ts.isLiteralExpression(node) ? node.text : undefined;
    return { kind: node.kind, ...(value === undefined ? {} : { value }), children };
  }
  return JSON.stringify(shape(declaration.initializer!));
}
const key = (row: Call) => JSON.stringify([row.expression, structure(row.argument)]);
function replaceExact(rows: Call[], actual: Call, expected: Call[]) {
  const indexes = rows.map((row, index) => key(row) === key(actual) ? index : -1).filter(index => index >= 0);
  expect(indexes, `Only the documented exact adapter is permitted: ${actual.expression}`).toHaveLength(1);
  rows.splice(indexes[0], 1, ...expected);
}
const STAFF_ACCOUNTS_FILE = 'client/src/components/hr/workspace/HRStaffAccountsPanel.tsx';
const STAFF_ACCOUNTS_ACCESS_FILE = 'client/src/components/hr/workspace/hrStaffAccountsAccess.tsx';
// Retain exact multiset checks across the extraction. These moved sources are
// also digest-bound by the reversible V4 proof; no path discovered at runtime.
function includeV4Calls(filename: string, calls: Call[]) {
  const moved:Record<string,string[]> = {
    'client/src/components/SalesForm.tsx':['hooks/v4containerPosDraft.ts','hooks/v4containerSaleForm.ts','hooks/v4containerSaleSubmission.ts'],
    'client/src/pages/Inventory.tsx':['hooks/v4containerInventorySubmission.ts','hooks/v4containerInventoryImport.ts','components/v4containerInventoryMaintenance.tsx'],
    'client/src/pages/SupplierPurchases.tsx':['hooks/v5containerPurchaseSubmission.ts'],
    'client/src/pages/Maintenance.tsx':['hooks/v4containerMaintenanceScope.ts'],
    'client/src/pages/Accounting.tsx':['hooks/v4containerAccountingScope.ts','pages/v6GAccountingWorkflow.ts'],
  };
  for (const part of moved[filename] || []) {
    const path = 'client/src/'+part;
    calls.push(...protectedCalls(readFileSync(resolve(process.cwd(),path),'utf8'),path));
  }
  // V5: project only exact, reviewed bank field additions on the verified live sources.
  // Neither a changed condition nor an extra protected call can be discarded.
  function peel(expression:string, fields:string[], count:number) {
    const matches = calls.filter(c=>c.expression===expression);
    expect(matches).toHaveLength(count);
    for(const call of matches) {
      const parsed=ts.createSourceFile('bank.tsx',`const value=${call.argument}`,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
      const arg=(parsed.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer as ts.ObjectLiteralExpression;
      expect(ts.isObjectLiteralExpression(arg)).toBe(true);
      const original=arg.properties.map(p=>p.getText(parsed));
      for (const field of fields) {
        const idx=original.findIndex(v=>structure(`{${v}}`)===structure(`{${field}}`));
        expect(idx,expression+': '+field).toBeGreaterThanOrEqual(0);original.splice(idx,1);
      }
      call.argument=`{${original.join(',')}}`;
    }
  }
  // V6: consume only the exact reviewed fields. Multiplicity and all remaining
  // arguments must still match the unmodified RC2 and v7 contracts below.
  if (filename.endsWith('/ReturnExchangeModal.tsx')) peel('createReturn.mutate', [
    '...(bankEnabled && refundBank ? {bank:refundBank} : {})',
    '...(splitEnabled && parts.length ? {refundAllocations:allocationPayload(parts)} : {})',
  ], 1);
  if (filename.endsWith('/ExternalMaintenanceTab.tsx')) peel('deliver.mutateAsync', ['...(bankEnabled ? {requestId:deliveryAllocationRequestId,...(paymentMethod === "card" && deliveryBank ? {bank:deliveryBank} : {})} : {})'], 1);
  if (filename.endsWith('/LegacyExternalMaintenanceTab.tsx')) {
    peel('deliverMutation.mutate',['...selection'],1);
    peel('deliverAllMutation.mutate',['...selection'],1);
  }
  if (filename.endsWith('/MaintenancePartsQaPanel.tsx')) {
    const live = readFileSync(resolve(process.cwd(),filename),'utf8');
    for (const refund of [true,false]) {
      const expression = refund ? 'refundDeposit.mutate' : 'recordDeposit.mutate';
      const kind = refund ? 'refund' : 'deposit';
      const form = kind+'Form', bank = kind+'Bank';
      expect(live.split(`submitDeposit(request.id,${refund})`)).toHaveLength(2);
      peel(expression,[`...(bankEnabled && ${form}.paymentMethod === "electronic" && ${bank} ? {bank:${bank}} : {})`,'operationId:financialIntent.current.operationId'],1);
      const fields = `${refund ? '' : 'amount: depositForm.amount,'} paymentMethod: ${form}.paymentMethod, reference: ${form}.reference || undefined`;
      replaceExact(calls,{expression,argument:`{id:repairId,requestId,${fields}}`},[{expression,argument:`{id:repairId,requestId:request.id,${fields}}`}]);
    }
  }
  if(filename.endsWith('/Debts.tsx'))peel('recordPaymentMutation.mutate',['requestId: paymentRequest.current','...(bankEnabled && paymentData.paymentMethod!=="cash" && paymentBank ? {bank:paymentBank} : {})'],1);
  if(filename.endsWith('/Delivery.tsx'))peel('recordSettlement.mutateAsync',['...bankPayment'],3);
  if(filename.endsWith('/SupplierPurchases.tsx'))peel('createPayment.mutate',['...(bankEnabled && paymentFormData.paymentMethod === "bank_transfer" && supplierPaymentBank ? {bank:supplierPaymentBank} : {})'],1);
  if(filename.endsWith('/HRPayrollWorkspace.tsx'))peel('markPaidMutation.mutate',['requestId: paymentRequest.current','...(bankEnabled && paymentMethod === "bank_transfer" && paymentBank ? { bank: paymentBank } : {})'],1);
  const page = (expression:string, subject:string) => {
    const prior = `{ ${subject}, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined }`;
    replaceExact(calls,{expression,argument:`{ ${subject}, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, page: movementPages.page }`},[{expression,argument:prior}]);
  };
  if(filename.endsWith('/AccountStatements.tsx')) {
    page('trpc.accounting.statements.customer.useQuery','...(selected?.customerProfileId ? { customerProfileId: selected.customerProfileId } : { customerName: selected?.customerName ?? selected?.name ?? "" })');
    page('trpc.accounting.statements.supplier.useQuery','supplierId: selectedId || ""');
  }
  if(filename.endsWith('/SupplierAccountStatement.tsx')) page('trpc.supplierPayments.accountStatement.useQuery','supplierId: selectedSupplierId');
}
function currentProtectedCalls(filename: string): Call[] {
  if (filename !== 'client/src/pages/Admin.tsx') {
    const raw = readFileSync(resolve(process.cwd(),filename));
    // Inspect every pinned moved handler, query and dialog, not just its old page.
    const calls = workspaceV8Sources(filename).flatMap(source =>
      protectedCalls(readFileSync(resolve(process.cwd(), source), 'utf8'), source));
    includeV4Calls(filename, calls);
    // V3 physical-return proof is checked structurally and byte-exactly by
    // workspaceV8Sources. Consume only these exact two payload extensions;
    // extra/changed protected calls remain in the original independent multiset.
    if (filename === 'client/src/pages/ExternalMaintenanceTab.tsx') replaceExact(calls,
      { expression: 'cancel.mutateAsync', argument: '{ ...payload, requestId: cancellationKey.current.requestId }' },
      [{ expression: 'cancel.mutateAsync', argument: '{ id: target.record.id, reason: reason.trim() }' }]);
    if (filename === 'client/src/pages/LegacyExternalMaintenanceTab.tsx') replaceExact(calls,
      { expression: 'deleteMutation.mutate', argument: '{ ...payload, requestId: cancellationKey.current.requestId }' },
      [{ expression: 'deleteMutation.mutate', argument: '{ id: deleteId, reason: cancellationReason.trim() }' }]);
    const delta = afterRc2[filename];
    if (!delta) return calls;
    const restored = reverseEdits(filename,calls,delta);
    expect(keysOf(restored),`${filename}: live to pinned RC2`).toEqual(
      keysOf(protectedCalls(rc2Input(filename, raw).toString('utf8'),filename))
    );
    return restored;
  }
  // HR consolidation (2026-12-08): keep Admin's frozen fixture, but inspect the
  // real moved implementation. A retained compatibility module may ONLY re-export it.
  const shimPath = resolve(process.cwd(), filename);
  if (existsSync(shimPath)) {
    const shim = ts.createSourceFile(filename, readFileSync(shimPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    expect(printer.printFile(shim).trim()).toBe('export { default } from "@/components/hr/workspace/HRStaffAccountsPanel";');
  }
  const panel = readFileSync(resolve(process.cwd(), STAFF_ACCOUNTS_FILE), 'utf8');
  const access = readFileSync(resolve(process.cwd(), STAFF_ACCOUNTS_ACCESS_FILE), 'utf8');
  const rows = [...protectedCalls(panel, STAFF_ACCOUNTS_FILE), ...protectedCalls(access, STAFF_ACCOUNTS_ACCESS_FILE)];
  // This moved gate uses an uncached client query rather than a React data hook.
  // Inspect its actual direct reads locally; do not weaken the historical extractor
  // for any other fixture. Any extra read/storage/mutation remains in the multiset.
  const file = ts.createSourceFile(STAFF_ACCOUNTS_ACCESS_FILE, access, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'query') {
      const expression = printer.printNode(ts.EmitHint.Unspecified, node.expression, file).trim();
      if (expression.startsWith('client.')) {
        if (expression === 'client.users.me.query') {
          expect(structure(printer.printNode(ts.EmitHint.Unspecified, node, file))).toBe(structure('client.users.me.query(undefined, { signal })'));
        }
        rows.push({ expression, argument: node.arguments[0] ? printer.printNode(ts.EmitHint.Unspecified, node.arguments[0], file).trim() : '' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return rows;
}
// Purchase payment terms (2026-11-25): the explicitly approved change is only
// `payment: paymentPayload`, appended to these three existing supplier creates.
// Keep every historical field, value, operator, property order and call count exact.
const APPROVED_SUPPLIER_PAYMENT_CREATES: Call[] = [
  { expression: 'createPurchase.mutateAsync', argument: '{ supplierId: formData.supplierId, purchaseDate: formData.purchaseDate, name: productName, productType: "phone", model: formData.model, color: item.color, imei: item.imei, storage: formData.storage, quantity: 1, purchaseCurrency: formData.purchaseCurrency, priceOriginal: formData.priceOriginal, salePriceDinar: formData.salePriceDinar || undefined, imageUrl: formData.imageUrl || undefined, notes: formData.notes, destination: formData.destination }' },
  { expression: 'createPurchase.mutate', argument: '{ supplierId: formData.supplierId, purchaseDate: formData.purchaseDate, name: productName, productType: "phone", model: formData.model, color: formData.color, imei: formData.imei, storage: formData.storage, quantity: 1, purchaseCurrency: formData.purchaseCurrency, priceOriginal: formData.priceOriginal, salePriceDinar: formData.salePriceDinar || undefined, imageUrl: formData.imageUrl || undefined, notes: formData.notes, destination: formData.destination }' },
  { expression: 'createPurchase.mutate', argument: '{ supplierId: formData.supplierId, purchaseDate: formData.purchaseDate, name: productName, productType: formData.productType, model: "", color: formData.color || "", imei: "", storage: "", quantity: formData.quantity, purchaseCurrency: formData.purchaseCurrency, priceOriginal: formData.priceOriginal, salePriceDinar: formData.salePriceDinar || undefined, imageUrl: formData.imageUrl || undefined, notes: formData.notes, destination: formData.destination }' },
];
const withApprovedSupplierPayment = (call: Call): Call => ({
  expression: call.expression,
  argument: `${call.argument.slice(0, -1)}, payment: paymentPayload }`,
});
// Partial sales (2026-11-25): useSalesStore is not a frozen-fixture entry, so
// protect its payload separately rather than regenerate that historical fixture.
// Only these two changes are approved: credit OR partial can send existingDebtId,
// and paidNow is sent ONLY for partial. Every other field and expression stays exact.
const ORIGINAL_SALES_CREATE_PAYLOAD = '{ sellerName: data.sellerName, customerName: data.customerName, customerPhone: data.customerPhone, saleDate: data.saleDate, warrantyPeriod: data.warrantyPeriod, warrantyDays: data.warrantyDays || 0, warrantyNotes: data.warrantyNotes, subtotalDinar: data.subtotalDinar, discountType: data.discountType, discountValue: data.discountValue, discountAmount: data.discountAmount, paymentMethod: data.paymentMethod || "cash", saleType: data.saleType || "cash", existingDebtId: data.saleType === "credit" ? data.existingDebtId : undefined, installmentMonths: data.installmentMonths, installmentDownPayment: data.installmentDownPayment, deliveryCompanyId: data.deliveryCompanyId, deliveryFee: data.deliveryFee, paymentReference: data.paymentReference, items: (data.items || []).map(item => ({ inventoryId: item.inventoryId, productType: item.productType || ("phone" as const), name: item.name || item.model || "", model: item.model || undefined, color: item.color || undefined, imei: item.imei || undefined, storage: item.storage || undefined, quantity: item.quantity || 1, priceDinar: item.priceDinar || 0, priceUSD: item.priceUSD || 0 })) }';
const APPROVED_PARTIAL_SALES_CREATE_PAYLOAD = ORIGINAL_SALES_CREATE_PAYLOAD.replace(
  'existingDebtId: data.saleType === "credit" ? data.existingDebtId : undefined,',
  'existingDebtId: data.saleType === "credit" || data.saleType === "partial" ? data.existingDebtId : undefined, paidNow: data.saleType === "partial" ? data.paidNow : undefined,'
);
// Saved-profile checkout adds identity, replay and stale-read guards. The legacy
// contract remains above; approve only these exact extensions, never a new dump.
const APPROVED_WORKFLOW_SALES_CREATE_PAYLOAD = APPROVED_PARTIAL_SALES_CREATE_PAYLOAD
  .replace('{ sellerName:', '{ guest: data.guest, requestId: data.requestId, customerBalanceVersion: data.customerBalanceVersion, sellerName:')
  .replace('customerPhone: data.customerPhone,', 'customerPhone: data.customerPhone, customerProfileId: data.customerProfileId,')
  .replace('existingDebtId: data.saleType === "credit" || data.saleType === "partial" ?', 'existingDebtId: !data.customerProfileId && (data.saleType === "credit" || data.saleType === "partial") ?')
  .replace('paymentReference: data.paymentReference,', 'paymentReference: data.paymentReference, ...(data.bank ? {bank:data.bank} : {}),')
  .replace('quantity: item.quantity || 1,', 'quantity: item.quantity || 1, ...(data.requestId && item.expectedCatalogPriceDinar != null ? { expectedCatalogPriceDinar: item.expectedCatalogPriceDinar } : {}),');
function salesCreateDeclaration() {
  const filename = 'client/src/hooks/useSalesStore.ts';
  const source = readFileSync(resolve(process.cwd(), filename), 'utf8');
  expect(source).toContain('from "./v5containerSalesModel"');
  expect(source.match(/buildSalesCreatePayload\(withSalesRequestIdentity\(data\)\)/g)).toHaveLength(2);
  const file = ts.createSourceFile('model.ts', readFileSync(resolve(process.cwd(), 'client/src/hooks/v5containerSalesModel.ts'),'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declaration = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'buildSalesCreatePayload') as ts.FunctionDeclaration;
  expect(declaration?.body).toBeDefined();
  return { source, file, declaration };
}
function executableSalesPayload(): (data: Record<string, any>) => Record<string, any> {
  const { file, declaration } = salesCreateDeclaration();
  // Execute just the real pure builder, not the hook's imports or any API client.
  const code = ts.transpileModule(printer.printNode(ts.EmitHint.Unspecified, declaration, file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const scope = { exports: {} as { buildSalesCreatePayload: (data: Record<string, any>) => Record<string, any> } };
  runInNewContext(code, scope, { timeout: 1000 });
  return scope.exports.buildSalesCreatePayload;
}
const supplierLookup: Call = { expression: 'trpc.supplierPurchases.list.useQuery', argument: '{page: purchasePage, limit: purchasePageLimit, search: searchQuery || undefined, ...(linkedPurchaseId && searchQuery === linkedPurchaseId && linkedPurchaseId.length <= 64 ? {purchaseId: linkedPurchaseId} : {})}' };
function presentationAdapters(filename: string, input: Call[]): Call[] {
  const rows = input.map(row => ({...row}));
  if (filename === 'client/src/pages/Admin.tsx') {
    // HR consolidation (2026-12-08): explicit undefined permits fresh-observer
    // options without changing either list input. No endpoint is added or renamed.
    replaceExact(rows, {expression:'trpc.users.list.useQuery',argument:'undefined'}, [{expression:'trpc.users.list.useQuery',argument:''}]);
    replaceExact(rows, {expression:'trpc.users.availableEmployeeProfiles.useQuery',argument:'undefined'}, [{expression:'trpc.users.availableEmployeeProfiles.useQuery',argument:''}]);
    // Live verification replaces BOTH untrusted storage identity/role hints.
    // Its full arguments are asserted in the moved gate above; neither storage
    // call may remain, and no additional read is silently discarded.
    replaceExact(rows, {expression:'client.users.me.query',argument:'undefined'}, [
      {expression:'sessionStorage.getItem',argument:'"authRole"'},
      {expression:'sessionStorage.getItem',argument:'"authUser"'},
    ]);
    // Row actions capture the same user.openId before confirmation/current-scope
    // validation. Only that local expression changes; all data mutations, including
    // update's { openId: editingUser.openId, data: updateData }, remain frozen.
    replaceExact(rows, {expression:'toggleActiveMutation.mutate',argument:'openId'}, [{expression:'toggleActiveMutation.mutate',argument:'user.openId'}]);
    replaceExact(rows, {expression:'deleteMutation.mutate',argument:'openId'}, [{expression:'deleteMutation.mutate',argument:'user.openId'}]);
  }
  if (filename === 'client/src/pages/SupplierPurchases.tsx') {
    for (const original of APPROVED_SUPPLIER_PAYMENT_CREATES) {
      replaceExact(rows, withApprovedSupplierPayment(original), [original]);
    }
    // Supplier removal (2026-12-16): same user-confirmed delete endpoint, now
    // carrying the reviewed snapshot and a reason. The list accepts an exact linked ID only.
    replaceExact(rows, supplierLookup, [{expression: supplierLookup.expression, argument:'{page: purchasePage, limit: purchasePageLimit, search: searchQuery || undefined}'}]);
    replaceExact(rows, {expression:'deletePurchase.mutate',argument:'{ id: deleteId, expectedQuantity, expectedUnitPrice, expectedCurrency, expectedSupplierId, reason: deleteReason.trim() }'},
      [{expression:'deletePurchase.mutate',argument:'deleteId'}]);
  }
  // Debt amount correction (2026-11-25): the only approved changes on the debts page.
  // (1) update sends the same metadata object (built beforehand) plus the optional
  //     server-validated `amountCorrection`; (2) create parses the total with the strict
  //     full-value parser (no parseFloat on a text input). Every other call stays exact.
  if (filename === 'client/src/pages/Debts.tsx') {
    replaceExact(rows,
      {expression:'updateMutation.mutate',argument:'{ ...metadata, ...(amountCorrection ? { amountCorrection } : {}) }'},
      [{expression:'updateMutation.mutate',argument:'{\n    id: editingDebt.id,\n    customerName: formData.customerName,\n    customerPhone: formData.customerPhone || undefined,\n    description: formData.description || undefined,\n    notes: formData.notes || null,\n}'}]);
    replaceExact(rows,
      {expression:'createMutation.mutate',argument:'{ direction: formData.direction, customerName: formData.customerName, customerPhone: formData.customerPhone || undefined, description: formData.description || undefined, currency: formData.currency, totalAmount: parseDebtAccountAmount(formData.totalAmount) as number, notes: formData.notes || undefined }'},
      [{expression:'createMutation.mutate',argument:'{\n    direction: formData.direction,\n    customerName: formData.customerName,\n    customerPhone: formData.customerPhone || undefined,\n    description: formData.description || undefined,\n    currency: formData.currency,\n    totalAmount: parseFloat(formData.totalAmount),\n    notes: formData.notes || undefined,\n}'}]);
  }
  if (filename === 'client/src/pages/Accounting.tsx') {
    replaceExact(rows, {expression:'createExpense.mutateAsync',argument:'data'}, [{expression:'createExpense.mutate',argument:'data'}]);
    replaceExact(rows, {expression:'updateExpense.mutateAsync',argument:'{ id: editingExpense.id, ...data }'}, [{expression:'updateExpense.mutate',argument:'{ id: editingExpense.id, ...data }'}]);
  }
  if (filename === 'client/src/pages/CashRegister.tsx') replaceExact(rows,
    {expression:'withdrawMutation.mutate',argument:'{ amountIQD: withdrawAmountIQD || 0, amountUSD: withdrawAmountUSD || 0, description: withdrawDesc.trim() }'},
    [{expression:'withdrawMutation.mutate',argument:'{ amountIQD: txnAmountIQD || 0, amountUSD: txnAmountUSD || 0, description: txnDesc.trim() }'}]);
  if (filename === 'client/src/components/SalesForm.tsx') {
    const matches = rows.map((row,index) => key(row) === key({expression:'canView',argument:'"debts"'}) ? index : -1).filter(index=>index>=0);
    expect(matches).toHaveLength(2); // one original quick link + one stricter display-only identity guard
    rows.splice(matches[1],1);
  }
  // Public game customer binding (2026-11-26, TEN-05): the ONLY approved change on the
  // public game page is the optional `capability` property (from the personal link's
  // ?cap= value) appended to these six existing calls. Each is mapped back to its exact
  // original; token, phone, contest and option expressions must stay identical.
  if (filename === 'client/src/pages/Play.tsx') {
    const withCap = (expression: string, original: string, changed: string) =>
      replaceExact(rows, {expression, argument: changed}, [{expression, argument: original}]);
    withCap('trpc.game.getMyPrediction.useQuery', '{ token, contestId: contest.id, phone }', '{ token, contestId: contest.id, phone, capability }');
    withCap('submitMutation.mutate', '{ token, contestId: contest.id, phone, selectedOption: selected }', '{ token, contestId: contest.id, phone, selectedOption: selected, capability }');
    withCap('trpc.game.getActiveRaffles.useQuery', '{ token, phone: phone.trim() }', '{ token, phone: phone.trim(), capability }');
    withCap('trpc.game.getRemainingSpins.useQuery', '{ token, phone: phone.trim() }', '{ token, phone: phone.trim(), capability }');
    withCap('verifyMutation.mutate', '{ token, phone: phone.trim() }', '{ token, phone: phone.trim(), capability }');
    withCap('spinMutation.mutate', '{ token, phone: phone.trim() }', '{ token, phone: phone.trim(), capability }');
  }
  // DBP-09 (2026-11-26, Phase E Batch 9): the ONLY approved change on internal maintenance is
  // that the spare-part picker asks the server for `{ productType: 'spare_part' }` instead of
  // loading all available stock. Same endpoint and options; every other call stays exact.
  if (filename === 'client/src/pages/InternalMaintenanceTab.tsx') replaceExact(rows,
    {expression:'trpc.inventory.listAvailable.useQuery',argument:"{ productType: 'spare_part' }"},
    [{expression:'trpc.inventory.listAvailable.useQuery',argument:'undefined'}]);
  // Existing stock (2026-11-25): the only approved addition on the inventory page is one
  // read-only, manager-visible badge lookup. The dialog itself lives in its own new file
  // and is not part of the frozen v7 baseline. Every other protected call stays exact.
  if (filename === 'client/src/pages/Inventory.tsx') replaceExact(rows,
    {expression:'trpc.existingStock.manualFlags.useQuery',argument:'{ inventoryIds: visibleInventoryIds }'}, []);
  if (filename === 'client/src/pages/Profile.tsx') replaceExact(rows, {expression:'sessionStorage.getItem',argument:'"authRole"'}, []);
  if (filename === 'client/src/pages/SubscriptionBlocked.tsx') replaceExact(rows, {expression:'window.sessionStorage.getItem',argument:'"authRole"'}, []);
  if (filename === 'client/src/pages/Warranties.tsx') replaceExact(rows,
    {expression:'updateClaimMutation.mutateAsync',argument:'payload'},
    [{expression:'updateClaimMutation.mutate',argument:'{ id: claim.id, decision: "approved" }'},
     {expression:'updateClaimMutation.mutate',argument:'{ id: claim.id, decision: "rejected", status: "closed", decisionReason: "خارج نطاق الضمان" }'}]);
  // Super-admin security log (2026-11-28, SEC-F3): the only approved changes are
  // (1) four optional read filters appended to the existing getAuditLog input, and
  // (2) one read of the in-memory blocked-IP list plus three super-admin-only,
  //     server-audited actions (block IP, unblock IP, end a user's sessions), each
  //     sending exactly the confirmed target. No store, money or permission call changes.
  if (filename === 'client/src/pages/SuperAdminAuditLog.tsx') {
    replaceExact(rows,
      {expression:'trpc.superAdmin.getAuditLog.useQuery',argument:'{ action: actionFilter || undefined, startDate: startDate || undefined, endDate: endDate || undefined, page, limit: PAGE_SIZE, ip: ipFilter || undefined, user: userFilter || undefined, userId: userIdFilter?.id || undefined, category: category === "all" ? undefined : category }'},
      [{expression:'trpc.superAdmin.getAuditLog.useQuery',argument:'{ action: actionFilter || undefined, startDate: startDate || undefined, endDate: endDate || undefined, page, limit: PAGE_SIZE }'}]);
    for (const added of [
      {expression:'trpc.superAdmin.listBlockedIps.useQuery',argument:'undefined'},
      {expression:'trpc.superAdmin.blockIpAddress.useMutation',argument:''},
      {expression:'trpc.superAdmin.unblockIpAddress.useMutation',argument:''},
      {expression:'trpc.superAdmin.revokeUserSessions.useMutation',argument:''},
      {expression:'blockMutation.mutate',argument:'{ ip: pending.ip, hours: pending.hours }'},
      {expression:'unblockMutation.mutate',argument:'{ ip: pending.ip }'},
      {expression:'revokeMutation.mutate',argument:'{ userId: pending.userId }'},
    ]) replaceExact(rows, added, []);
  }
  return rows;
}

// Reports hub (2026-11-24): the old /stats page was retired. Its financial
// analyses moved verbatim to Accounting → «التحليل المالي» (FinancialAnalysis.tsx);
// the operational totals it computed in the browser from full lists were replaced
// by the read-only server aggregates on /reports. Every original call is accounted for.
const RETIRED_FILES: Record<string, { moved: Record<string, { file: string; call: Call }>; replacedBy: { file: string; calls: Call[] } }> = {
  'client/src/pages/ProfitReport.tsx': {
    moved: {
      'trpc.debts.stats.useQuery|': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.debts.stats.useQuery', argument: '' } },
      'trpc.externalMaintenance.monthlyProfitReport.useQuery|{ month: selectedMonth || undefined }': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.externalMaintenance.monthlyProfitReport.useQuery', argument: '{ month: selectedMonth || undefined }' } },
      'trpc.accounting.profitAndLoss.useQuery|dateFrom && dateTo ? { dateFrom, dateTo } : undefined': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.accounting.profitAndLoss.useQuery', argument: 'dateFrom && dateTo ? { dateFrom, dateTo } : undefined' } },
      'trpc.accounting.cashFlow.useQuery|dateFrom && dateTo ? { dateFrom, dateTo } : undefined': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.accounting.cashFlow.useQuery', argument: 'dateFrom && dateTo ? { dateFrom, dateTo } : undefined' } },
      'trpc.accounting.receivables.useQuery|': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.accounting.receivables.useQuery', argument: '' } },
      'trpc.installments.stats.useQuery|': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.installments.stats.useQuery', argument: '' } },
      // Same endpoints and fields; only the local variable names were shortened.
      'trpc.accounting.reports.daily.useQuery|{ date: dailyReportDate }': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.accounting.reports.daily.useQuery', argument: '{ date }' } },
      'trpc.accounting.expenses.summary.useQuery|{\n    startDate: periodStartDate,\n    endDate: periodEndDate,\n}': { file: 'client/src/components/reports/FinancialAnalysis.tsx', call: { expression: 'trpc.accounting.expenses.summary.useQuery', argument: '{ startDate, endDate }' } },
      'sessionStorage.getItem|"authStoreName"': { file: 'client/src/pages/Reports.tsx', call: { expression: 'sessionStorage.getItem', argument: '"authStoreName"' } },
    },
    replacedBy: {
      file: 'client/src/pages/Reports.tsx',
      calls: [
        { expression: 'trpc.reports.sales.useQuery', argument: 'input' },
        { expression: 'trpc.reports.purchases.useQuery', argument: 'input' },
        { expression: 'trpc.reports.returns.useQuery', argument: 'input' },
        { expression: 'trpc.reports.stock.useQuery', argument: 'stockInput' },
        { expression: 'canView', argument: '"reports"' },
      ],
    },
  },
};
function verifyRetired(filename: string, original: Call[]) {
  const plan = RETIRED_FILES[filename];
  expect(existsSync(resolve(process.cwd(), filename)), `${filename} is retired`).toBe(false);
  const callsOf = (file: string) => protectedCalls(readFileSync(resolve(process.cwd(), file), 'utf8'), file).map(key);
  for (const row of original) {
    const move = plan.moved[`${row.expression}|${row.argument}`];
    if (move) expect(callsOf(move.file), `${row.expression} moved to ${move.file}`).toContain(key(move.call));
  }
  const replacement = callsOf(plan.replacedBy.file);
  for (const call of plan.replacedBy.calls) expect(replacement, `${call.expression} replaces browser-side list totals`).toContain(key(call));
  // Nothing outside the documented moves silently disappears: the rest are the browser-side list/aggregate reads.
  const allowedReplaced = /^trpc\.(sales\.list|returns\.list|inventory\.list|supplierPurchases\.list|suppliers\.list|externalMaintenance\.profitStats|sales\.profitStats|sales\.productTurnover|accounting\.reports\.period|debts\.stats)\.useQuery$|^canView$/;
  for (const row of original) {
    if (plan.moved[`${row.expression}|${row.argument}`]) continue;
    expect(row.expression, `undocumented retirement of ${row.expression}`).toMatch(allowedReplaced);
  }
}
// Each layer must match in both directions. A delta never drops all calls to
// an endpoint: it consumes the exact number of exact ASTs in its row. Only
// the four reviewed RC transitions may differ from the Git-verified release.
type Edits = {added: Call[]; removed: Call[]};
// Pin the reviewed AST deltas since RC2, including paged posted-invoice search.
// Every input file is also verified byte for byte before the original proof runs.
const readContext = ['"currentStoreId"','"authOpenId"'].map(argument=>({expression:'sessionStorage.getItem',argument}));
const afterRc2: Record<string, Edits> = {
  'client/src/pages/Warranties.tsx': {
    added:[{expression:'trpc.sales.list.useQuery',argument:'{search:saleQuery.search,page:saleQuery.page,limit:10,status:"posted"}'}],
    removed:[{expression:'trpc.sales.list.useQuery',argument:''}],
  },
  // A redundant pair of empty-state shortcuts was removed, not made unconditional.
  'client/src/pages/Accounting.tsx': {added:[],removed:[{expression:'canView',argument:'"newSale"'},{expression:'canView',argument:'"inventory"'}]},
  // Read the store/user at request and again before accepting a late result.
  // Two more checks guard customer selection and the dialog identity boundary.
  'client/src/pages/Debts.tsx': {added:[...readContext,...readContext,...readContext,...readContext],removed:[]},
  // Mark only the selected ticket after its detail id matches the loaded record.
  'client/src/pages/Support.tsx': {
    added:[{expression:'markReadMutation.mutate',argument:'{ticketId:selectedTicketId}'}],
    removed:[{expression:'markReadMutation.mutate',argument:'{ticketId:ticket.id}'}],
  },
  'client/src/pages/Installments.tsx': {
    added:[{expression:'trpc.installments.list.useQuery',argument:'{status:statusFilter === "all" ? "all" : statusFilter as any, search:searchQuery.trim() || undefined, ...(listOffset ? {offset:listOffset,limit:pageSize} : {})}'}],
    removed:[{expression:'trpc.installments.list.useQuery',argument:'{status:statusFilter === "all" ? "all" : statusFilter as any, search:searchQuery || undefined}'}],
  },
  // Full-source SHA256 pins and exact AST multisets for later reviewed changes.
  // These extend the old adapters; they do not replace the independent release proof.
  ...workspaceV8Edits,
};
type Transition = {bridge: string | null; history: Edits; release: Edits};
const evidence = checkedJson<Record<string,Transition>>('calls.json', '1e5ae1b50de0aca616e199c8311ff67ba733e16e98878494d6a755322a95fd2b');
const keysOf = (input: Call[]) => input.map(key).sort();
function reverseEdits(filename: string, input: Call[], edits: Edits): Call[] {
  const rows = [...input];
  for (const expected of edits.added) {
    const wanted = key(expected);
    const index = rows.findIndex(r => key(r) === wanted);
    if (index === -1) throw new Error(`${filename}: missing or altered ${expected.expression} ${expected.argument}`);
    rows.splice(index,1);
  }
  return rows.concat(edits.removed);
}
function frozenCalls(filename: string, input: Call[]): Call[] {
  const plan = evidence[filename];
  if (!plan) return presentationAdapters(filename, input);
  const released = protectedCalls(releaseUi(filename), filename);
  const projected = reverseEdits(filename, input, plan.release);
  expect(keysOf(projected), `${filename}: RC to 7f15435`).toEqual(keysOf(released));
  if (plan.bridge) {
    // Debt creation, audit action state and server-confirmed identity replaced
    // three earlier adapters. Re-run those adapters on their actual predecessor.
    const before = historicBytes(filename, rc2Input(filename), plan.bridge).toString('utf8');
    const predecessor = reverseEdits(filename, projected, plan.history);
    expect(keysOf(predecessor), `${filename}: pre-adapter revision`).toEqual(keysOf(protectedCalls(before, filename)));
    return presentationAdapters(filename, predecessor);
  }
  return reverseEdits(filename, presentationAdapters(filename, projected), plan.history);
}
describe('Workspace v8 protected contracts', () => {
  it('keeps all v7 endpoints, inputs, financial payloads, permission calls and storage keys with exact documented UI adapters', () => {
    const differences: string[] = [];
    for (const [filename, original] of Object.entries(baseline.contracts)) {
      try {
        if (RETIRED_FILES[filename]) { verifyRetired(filename, original as Call[]); continue; }
        const current = frozenCalls(filename, currentProtectedCalls(filename));
        // Source call placement can change when markup is formatted; the call multiset cannot.
        if (JSON.stringify(current.map(key).sort()) !== JSON.stringify(original.map(key).sort())) differences.push(filename);
      } catch (error) {
        // Keep failures fatal, but inspect EVERY frozen entry instead of hiding
        // later drift behind the first obsolete adapter. No entry is allowlisted.
        differences.push(`${filename}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    expect(differences, 'No unreviewed API, query, permission, storage or financial change is allowed.').toEqual([]);
  });
  it('preserves all historical rows and distinguishes the four RC changes from inherited drift', () => {
    const historic = checkedJson<typeof baseline>('../workspaceV8-call-contracts.json', '4bfc7f3ead5bb4ca3470db547b9f06f43bec172864d1b9ab170da992d3208ea3');
    expect(historic).toEqual(baseline);
    expect(Object.keys(baseline.contracts)).toHaveLength(128);
    expect(Object.values(baseline.contracts).flat()).toHaveLength(703);
    expect(Object.keys(evidence)).toHaveLength(28);
    for (const f of Object.keys(evidence)) expect(Object.hasOwn(baseline.contracts,f)).toBe(true);
    const changed = Object.entries(evidence).filter(([,p])=>p.release.added.length || p.release.removed.length);
    expect(changed.map(([f])=>f).sort()).toEqual([
      'client/src/components/ReturnExchangeModal.tsx', 'client/src/pages/AccountStatements.tsx',
      'client/src/pages/Delivery.tsx','client/src/pages/Installments.tsx',
    ]);
    // Include the actual destinations of moved identity, history and statement reads.
    for (const f of ['components/statements/Hub.tsx','contexts/WorkspaceLocale.tsx','lib/workspaceHistory.ts','hooks/useSalesStore.ts']) {
      expect(releaseUi(`client/src/${f}`).length).toBeGreaterThan(0);
    }
  });
  it.each(Object.keys(workspaceV8Edits))('rejects live-call drift before post-RC2 adapters, including moved handlers: %s', filename => {
    const sources = workspaceV8Sources(filename);
    const actual = sources.flatMap(source => protectedCalls(readFileSync(resolve(process.cwd(), source), 'utf8'), source));
    includeV4Calls(filename, actual);
    // These exact reviewed extensions still originate from live source. Do not
    // regenerate workspaceV8Edits or relax its missing/duplicate/drift assertions.
    if (filename === 'client/src/pages/ExternalMaintenanceTab.tsx') replaceExact(actual,
      { expression: 'cancel.mutateAsync', argument: '{ ...payload, requestId: cancellationKey.current.requestId }' },
      [{ expression: 'cancel.mutateAsync', argument: '{ id: target.record.id, reason: reason.trim() }' }]);
    if (filename === 'client/src/pages/LegacyExternalMaintenanceTab.tsx') replaceExact(actual,
      { expression: 'deleteMutation.mutate', argument: '{ ...payload, requestId: cancellationKey.current.requestId }' },
      [{ expression: 'deleteMutation.mutate', argument: '{ id: deleteId, reason: cancellationReason.trim() }' }]);
    const expected = keysOf(protectedCalls(rc2Input(filename).toString('utf8'), filename));
    const project = (rows: Call[]) => keysOf(reverseEdits(filename, rows, workspaceV8Edits[filename]));
    const rejects = (rows: Call[]) => {
      let projected: string[];
      try { projected = project(rows); }
      catch (error) { expect(String(error)).toContain('missing or altered'); return; }
      expect(projected).not.toEqual(expected);
    };
    expect(project(actual)).toEqual(expected);
    expect(actual.length).toBeGreaterThan(0);
    rejects([...actual, { expression: 'canView', argument: '"unreviewed"' }]);
    rejects([...actual, { expression: 'sessionStorage.getItem', argument: '"authRole"' }]);
    rejects([...actual, { expression: 'payment.mutate', argument: '{amount:1}' }]);
    const sample = workspaceV8Edits[filename].added[0] ?? actual[0];
    const index = actual.findIndex(row => key(row) === key(sample));
    expect(index).toBeGreaterThanOrEqual(0);
    rejects([...actual, sample]);
    rejects(actual.filter((_, i) => i !== index));
    rejects(actual.map((row, i) => i === index ? { ...row, argument: '{amount:0,customerProfileId:null}' } : row));
    for (const source of sources) {
      const raw = readFileSync(resolve(process.cwd(), source));
      expect(() => assertWorkspaceV8Source(source, raw)).not.toThrow();
      // Even non-protected arguments or comment-only changes must fail the full-byte pin.
      expect(() => assertWorkspaceV8Source(source, Buffer.concat([raw, Buffer.from('\n// altered source\n')]))).toThrow(/Unreviewed workspaceV8 source/);
      expect(() => assertWorkspaceV8Source(source, raw.subarray(0, raw.length - 1))).toThrow(/Unreviewed workspaceV8 source/);
    }
    const raw = readFileSync(resolve(process.cwd(), filename));
    expect(() => rc2Input(filename, Buffer.concat([raw, Buffer.from('\n')]))).toThrow(/Unreviewed workspaceV8 source/);
  });
  it.each(Object.keys(evidence))('rejects missing, duplicate, changed or unscoped protected calls: %s', filename => {
    const actual = currentProtectedCalls(filename);
    const expected = keysOf(protectedCalls(releaseUi(filename), filename));
    const project = (calls: Call[]) => keysOf(reverseEdits(filename, calls, evidence[filename].release));
    const rejects = (calls: Call[]) => {
      let projected: string[];
      try { projected = project(calls); }
      catch (err) { expect(String(err)).toContain('missing or altered'); return; }
      expect(projected).not.toEqual(expected);
    };
    expect(project(actual)).toEqual(expected);
    rejects([...actual,{expression:'canView',argument:'"unreviewed"'}]);
    rejects([...actual,{expression:'sessionStorage.getItem',argument:'"authRole"'}]);
    rejects([...actual,{expression:'payment.mutate',argument:'{amount:1}'}]);
    if (actual.length) {
      const sample = evidence[filename].release.added[0] ?? actual[0];
      const i = actual.findIndex(x => key(x) === key(sample));
      expect(i).toBeGreaterThanOrEqual(0);
      rejects([...actual, sample]);
      rejects(actual.filter((_,j)=>j!==i));
      rejects(actual.map((r,j)=>j===i?{...r,argument:'{amount:0,customerProfileId:null}'}:r));
    }
  });
  it('rejects a changed outgoing settlement direction, a stripped receipt and an unscoped replacement query', () => {
    for (const [filename, expr, from, to] of [
      ['pages/Delivery.tsx','recordSettlement.mutateAsync','"out"','"in"'],
      ['pages/Installments.tsx','addPaymentMutation.mutate','requestId','anotherId'],
      ['components/ReturnExchangeModal.tsx','trpc.inventory.listReplacements.useQuery','25','200'],
      ['pages/AccountStatements.tsx','trpc.delivery.listCompanies.useQuery','true','false'],
    ]) {
      const file = 'client/src/' + filename;
      const altered = currentProtectedCalls(file).map(c => c.expression === expr ? {...c,argument:c.argument.replace(from,to)} : c);
      expect(() => reverseEdits(file, altered, evidence[file].release)).toThrow(/missing or altered/);
    }
  });
  it('accounts for the moved staff panel without permitting retained storage hints or changed mutation data', () => {
    const filename = 'client/src/pages/Admin.tsx';
    const original = baseline.contracts[filename] as Call[];
    const current = currentProtectedCalls(filename);
    const projected = (rows: Call[]) => presentationAdapters(filename, rows).map(key).sort();
    expect(projected(current)).toEqual(original.map(key).sort());
    const file = ts.createSourceFile(STAFF_ACCOUNTS_FILE, readFileSync(resolve(process.cwd(), STAFF_ACCOUNTS_FILE), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const capturedTargets: ts.VariableDeclaration[] = [];
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'openId') capturedTargets.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(capturedTargets).toHaveLength(2);
    for (const target of capturedTargets) {
      expect(structure(printer.printNode(ts.EmitHint.Unspecified, target.initializer!, file))).toBe(structure('user.openId'));
      expect((target.parent as ts.VariableDeclarationList).flags & ts.NodeFlags.Const).toBe(ts.NodeFlags.Const);
    }
    for (const extra of [
      {expression:'sessionStorage.getItem',argument:'"authRole"'},
      {expression:'sessionStorage.getItem',argument:'"authUser"'},
      {expression:'trpc.users.delete.useMutation',argument:''},
    ]) expect(projected([...current, extra])).not.toEqual(original.map(key).sort());
    const changedUpdate = current.map(row => row.expression === 'updateMutation.mutate'
      ? {expression: row.expression, argument:'{ openId: editingUser.openId, data: { ...updateData, employeeId: "invented" } }'} : row);
    expect(projected(changedUpdate)).not.toEqual(original.map(key).sort());
    const verification = current.find(row => row.expression === 'client.users.me.query')!;
    expect(() => projected([...current, verification])).toThrow();
    expect(() => projected(current.map(row => row === verification ? {...row, argument:'null'} : row))).toThrow();
  });
  it('omits the HR ID for an unchanged legacy-unlinked account rather than inventing a new link', () => {
    const file = ts.createSourceFile(STAFF_ACCOUNTS_FILE, readFileSync(resolve(process.cwd(), STAFF_ACCOUNTS_FILE), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const assignments: ts.BinaryExpression[] = [];
    const changes: ts.VariableDeclaration[] = [];
    const initialProfiles: ts.PropertyAssignment[] = [];
    const snapshots: ts.BinaryExpression[] = [];
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'bindingChanged') changes.push(node);
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'employeeId' && structure(printer.printNode(ts.EmitHint.Unspecified, node.initializer, file)) === structure('user.employeeId || ""')) initialProfiles.push(node);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && printer.printNode(ts.EmitHint.Unspecified, node.left, file).trim() === 'formBaseline.current' && ts.isIdentifier(node.right) && node.right.text === 'initial') snapshots.push(node);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          printer.printNode(ts.EmitHint.Unspecified, node.left, file).trim() === 'updateData.employeeId') assignments.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(changes).toHaveLength(1);
    expect(initialProfiles).toHaveLength(1);
    expect(ts.isVariableDeclaration(initialProfiles[0].parent.parent) && initialProfiles[0].parent.parent.name.getText(file)).toBe('initial');
    expect(snapshots.some(snapshot => snapshot.parent.parent === initialProfiles[0].parent.parent.parent.parent.parent)).toBe(true);
    expect(structure(printer.printNode(ts.EmitHint.Unspecified, changes[0].initializer!, file))).toBe(structure('formData.employeeId !== formBaseline.current.employeeId'));
    expect(assignments).toHaveLength(1);
    const assignment = assignments[0];
    expect(structure(printer.printNode(ts.EmitHint.Unspecified, assignment, file))).toBe(structure('updateData.employeeId = formData.employeeId'));
    const branch = assignment.parent.parent.parent;
    expect(ts.isIfStatement(branch)).toBe(true);
    expect(structure(printer.printNode(ts.EmitHint.Unspecified, (branch as ts.IfStatement).expression, file))).toBe(structure('bindingChanged'));
    // Both absent IDs normalize to "": name/password edits keep updateData free
    // of employeeId. The wire mutation itself is still compared to the v7 fixture.
  });
  it('permits only exact partial-sale and saved-profile guard extensions with all historical money fields intact', () => {
    const filename = 'client/src/hooks/useSalesStore.ts';
    const { source, file, declaration } = salesCreateDeclaration();
    const statement = declaration.body?.statements.find(ts.isReturnStatement) as ts.ReturnStatement;
    expect(statement?.expression).toBeDefined();
    expect(structure(printer.printNode(ts.EmitHint.Unspecified, statement.expression!, file))).toBe(structure(APPROVED_WORKFLOW_SALES_CREATE_PAYLOAD));
    // Input amount is integer IQD; output names describe the original upfront
    // payment and net invoice debt charge (including linked return/exchange
    // adjustments), never an invented invoice-level balance after
    // customer-wide account payments. No new endpoints/storage/permissions.
    const calls = protectedCalls(source, filename);
    expect(calls.filter(row => row.expression === 'createMutation.mutate')).toEqual([{expression:'createMutation.mutate', argument:'saleData'}]);
    expect(calls.filter(row => row.expression === 'createMutation.mutateAsync')).toEqual([{expression:'createMutation.mutateAsync', argument:'saleData'}]);
    expect(source).toContain('return projectSalesEntries(salesData,');
    expect(file.text).toContain('paidNowDinar: sale.paidNowDinar ?? undefined');
    expect(file.text).toContain('remainingDinar: sale.remainingDinar ?? undefined');
    expect(structure(APPROVED_PARTIAL_SALES_CREATE_PAYLOAD.replace('data.saleType === "partial" ? data.paidNow', 'true ? data.paidNow'))).not.toBe(structure(APPROVED_PARTIAL_SALES_CREATE_PAYLOAD));
  });
  it.each([
    ['cash', undefined, false, false], ['credit', undefined, true, false], ['partial', undefined, true, true],
    ['installment', undefined, false, false], ['delivery', undefined, false, false],
    ['cash', 'profile-a', false, false], ['credit', 'profile-a', false, false], ['partial', 'profile-a', false, true],
    ['installment', 'profile-a', false, false], ['delivery', 'profile-a', false, false],
  ] as const)('executes %s checkout (profile %s) without leaking stale debt links or changing historical money', (saleType, customerProfileId, linked, partiallyPaid) => {
    const data = {
      guest: !customerProfileId, requestId: 'synthetic-request', customerBalanceVersion: 'version-2',
      sellerName: 'Operator', customerName: 'Synthetic customer', customerPhone: '07000000000', customerProfileId,
      saleDate: '2026-12-18', warrantyPeriod: 'custom', warrantyDays: 30, warrantyNotes: 'Synthetic warranty',
      subtotalDinar: 50000, discountType: 'fixed', discountValue: 1000, discountAmount: 1000,
      paymentMethod: 'electronic', saleType, existingDebtId: 'legacy-debt', paidNow: 10000,
      installmentMonths: 6, installmentDownPayment: 5000, deliveryCompanyId: 'company-a', deliveryFee: 2000, paymentReference: 'reference-a',
      items: [{ inventoryId: 'stock-a', productType: 'accessory', name: 'Cable', model: 'Model', color: 'Blue', imei: 'Synthetic-imei', storage: '128', quantity: 2, expectedCatalogPriceDinar: 25000, priceDinar: 24500, priceUSD: 1.25 }],
    };
    const input = JSON.stringify(data);
    expect(executableSalesPayload()(data)).toEqual({
      guest: !customerProfileId, requestId: 'synthetic-request', customerBalanceVersion: 'version-2',
      sellerName: 'Operator', customerName: 'Synthetic customer', customerPhone: '07000000000', customerProfileId,
      saleDate: '2026-12-18', warrantyPeriod: 'custom', warrantyDays: 30, warrantyNotes: 'Synthetic warranty',
      subtotalDinar: 50000, discountType: 'fixed', discountValue: 1000, discountAmount: 1000,
      paymentMethod: 'electronic', saleType, existingDebtId: linked ? 'legacy-debt' : undefined, paidNow: partiallyPaid ? 10000 : undefined,
      installmentMonths: 6, installmentDownPayment: 5000, deliveryCompanyId: 'company-a', deliveryFee: 2000, paymentReference: 'reference-a',
      items: [{ inventoryId: 'stock-a', productType: 'accessory', name: 'Cable', model: 'Model', color: 'Blue', imei: 'Synthetic-imei', storage: '128', quantity: 2, expectedCatalogPriceDinar: 25000, priceDinar: 24500, priceUSD: 1.25 }],
    });
    expect(JSON.stringify(data)).toBe(input);
  });
  it('requires a replay key for catalog-price evidence, preserves zero evidence and retains all legacy item defaults', () => {
    const build = executableSalesPayload();
    const data = { items: [{ inventoryId: 'stock-a', name: '', model: 'Fallback model', color: '', imei: '', storage: '', quantity: 0, priceDinar: 0, priceUSD: 0, expectedCatalogPriceDinar: 0 }] };
    const expectedItem = { inventoryId: 'stock-a', productType: 'phone', name: 'Fallback model', model: 'Fallback model', color: undefined, imei: undefined, storage: undefined, quantity: 1, priceDinar: 0, priceUSD: 0 };
    expect(build(data).items).toEqual([expectedItem]);
    expect(build({ ...data, requestId: 'retry-key' }).items).toEqual([{ ...expectedItem, expectedCatalogPriceDinar: 0 }]);
    for (const absent of [undefined, null]) expect(build({ requestId: 'retry-key', items: [{ ...data.items[0], expectedCatalogPriceDinar: absent }] }).items).toEqual([expectedItem]);
    expect(build({}).items).toEqual([]); expect(build({}).warrantyDays).toBe(0);
    expect(build({}).saleType).toBe('cash'); expect(build({}).paymentMethod).toBe('cash');
  });
  it('accounts for exactly three approved payment fields without changing any frozen supplier contract', () => {
    const filename = 'client/src/pages/SupplierPurchases.tsx';
    const original = baseline.contracts[filename] as Call[];
    for (const call of APPROVED_SUPPLIER_PAYMENT_CREATES) {
      expect(original.filter(row => key(row) === key(call))).toHaveLength(1);
    }
    const current = original.map(call => {
      if (call.expression === supplierLookup.expression) return supplierLookup;
      const approved = APPROVED_SUPPLIER_PAYMENT_CREATES.find(row => key(row) === key(call));
      if (key(call) === key({expression:'deletePurchase.mutate',argument:'deleteId'})) {
        return {expression:'deletePurchase.mutate',argument:'{ id: deleteId, expectedQuantity, expectedUnitPrice, expectedCurrency, expectedSupplierId, reason: deleteReason.trim() }'};
      }
      return approved ? withApprovedSupplierPayment(approved) : call;
    });
    expect(presentationAdapters(filename, current).map(key).sort()).toEqual(original.map(key).sort());
    expect(current.filter(call => call.argument.includes('payment: paymentPayload'))).toHaveLength(3);
    // This adapter is never applied to another page or an unrelated mutation.
    expect(presentationAdapters('client/src/pages/Other.tsx', current)).toEqual(current);
    const unrelated = { expression: 'updatePurchase.mutate', argument: '{ id: editingPurchase.id, data: { priceOriginal: 0 } }' };
    expect(presentationAdapters(filename, [...current, unrelated]).map(key).sort()).not.toEqual(original.map(key).sort());
  });
  it('keeps the supplier removal contract limited to the same delete endpoint and the exact reviewed snapshot', () => {
    const filename = 'client/src/pages/SupplierPurchases.tsx';
    const current = currentProtectedCalls(filename);
    const originalDeletion = (baseline.contracts[filename] as Call[]).filter(row => row.expression === 'deletePurchase.mutate');
    expect(presentationAdapters(filename, current).filter(row => row.expression === supplierLookup.expression).map(key)).toEqual((baseline.contracts[filename] as Call[]).filter(row => row.expression === supplierLookup.expression).map(key));
    expect(presentationAdapters(filename, current).filter(row => row.expression === 'deletePurchase.mutate').map(key)).toEqual(originalDeletion.map(key));
    const altered = current.map(row => row.expression === 'deletePurchase.mutate'
      ? {...row, argument: row.argument.replace('expectedQuantity,', 'expectedQuantity: 0,')} : row);
    expect(() => presentationAdapters(filename, altered)).toThrow();
    const deletion = current.find(row => row.expression === 'deletePurchase.mutate')!;
    expect(() => presentationAdapters(filename, [...current, deletion])).toThrow();
  });
  it.each([
    ['different payment identifier', (argument: string) => argument.replace('payment: paymentPayload', 'payment: otherPayment')],
    ['missing payment field', (argument: string) => argument.replace(', payment: paymentPayload', '')],
    ['changed historical amount', (argument: string) => argument.replace('priceOriginal: formData.priceOriginal', 'priceOriginal: 0')],
    ['changed historical operator', (argument: string) => argument.replace('formData.salePriceDinar || undefined', 'formData.salePriceDinar ?? undefined')],
    ['reordered historical properties', (argument: string) => argument.replace('notes: formData.notes, destination: formData.destination', 'destination: formData.destination, notes: formData.notes')],
    ['extra unapproved property', (argument: string) => argument.replace('payment: paymentPayload', 'payment: paymentPayload, total: 0')],
  ] as const)('rejects a supplier payment adapter with %s', (_name, change) => {
    const current = APPROVED_SUPPLIER_PAYMENT_CREATES.map(withApprovedSupplierPayment);
    current[0] = { ...current[0], argument: change(current[0].argument) };
    expect(() => presentationAdapters('client/src/pages/SupplierPurchases.tsx', current)).toThrow();
  });
  it('rejects duplicate approved supplier creates rather than allowlisting their endpoint', () => {
    const current = APPROVED_SUPPLIER_PAYMENT_CREATES.map(withApprovedSupplierPayment);
    expect(() => presentationAdapters('client/src/pages/SupplierPurchases.tsx', [...current, current[0]])).toThrow();
  });
  it('normalizes whitespace only, never value, operator, field or property order differences', () => {
    expect(structure('{ id: claim.id, value: 0 }')).toBe(structure('{\n id: claim.id,\n value: 0,\n}'));
    expect(structure('{ value: 1 }')).not.toBe(structure('{ value: 0 }'));
    expect(structure('amount || 0')).not.toBe(structure('amount ?? 0'));
    expect(structure('{a:1,b:2}')).not.toBe(structure('{b:2,a:1}'));
    expect(structure('"a b"')).not.toBe(structure('"ab"'));
  });
  it('keeps all 22 approved unique identity hues, with no invented hue for a subpage or dead route', () => {
    expect(MILON_APP_HUES).toEqual({
      '/new-sale':'#265EDD', '/sales':'#0B73A7', '/inventory':'#19867B', '/purchases':'#A96922',
      '/suppliers':'#8160B5', '/delivery':'#347895', '/cash-register':'#41794D', '/debts':'#BC5276',
      '/installments':'#6C58A6', '/accounting':'#916830', '/account-statements':'#4379B7', '/journal':'#607184',
      '/maintenance':'#AF724F', '/warranties':'#65843C', '/hr':'#906896', '/admin':'#59679D',
      '/loyalty':'#B46B81', '/reports':'#4073CF', '/settings':'#6C757D', '/trash':'#7E6076',
      '/support':'#3A8A84', '/attendance':'#6E89A6',
    });
    expect(new Set(Object.values(MILON_APP_HUES)).size).toBe(22);
    expect(Object.isFrozen(MILON_APP_HUES)).toBe(true);
    expect(getMilonAppHue('/purchases')).toBe('#A96922');
    expect(getMilonAppHue('/purchases/account-statement')).toBeUndefined();
    expect(getMilonAppHue('/returns')).toBeUndefined();
  });
  it('inherits the saved workspace theme without route overrides or a preview bridge', () => {
    const layout = readFileSync(resolve(process.cwd(), 'client/src/components/AppLayout.tsx'), 'utf8');
    const app = readFileSync(resolve(process.cwd(), 'client/src/App.tsx'), 'utf8');
    expect(layout).not.toContain('setTemporaryTheme');
    expect(layout).not.toContain('restoreTheme');
    expect(app + layout).not.toMatch(/milon-preview-palette|PreviewColourModeBridge|preview-dark-distinct|LaboratoryColourBridge/);
    expect(app).toContain('<ThemeProvider defaultTheme="light" switchable={true}>');
  });
});

// The optional distribution is not a blanket exemption from the frozen payload audit.
it('rejects a changed refund distribution guard, encoder, or duplicate submission', () => {
  const name = 'client/src/components/ReturnExchangeModal.tsx';
  const text = readFileSync(resolve(process.cwd(), name), 'utf8');
  const submit = text.indexOf('createReturn.mutate(');
  expect(submit).toBeGreaterThanOrEqual(0);
  for (const [before, after] of [['splitEnabled && parts.length', 'parts.length'], ['allocationPayload(parts)', 'parts']]) {
    const changed = text.slice(0, submit) + text.slice(submit).replace(before, after);
    expect(changed).not.toBe(text);
    expect(() => includeV4Calls(name, protectedCalls(changed, name))).toThrow();
  }
  const calls = protectedCalls(text, name);
  const refund = calls.find(c => c.expression === 'createReturn.mutate');
  expect(refund).toBeDefined();
  expect(() => includeV4Calls(name, [...calls, { ...refund! }])).toThrow();
});
