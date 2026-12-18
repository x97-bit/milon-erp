import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
function currentProtectedCalls(filename: string): Call[] {
  if (filename !== 'client/src/pages/Admin.tsx') {
    return protectedCalls(readFileSync(resolve(process.cwd(), filename), 'utf8'), filename);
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
describe('Workspace v8 protected contracts', () => {
  it('keeps all v7 endpoints, inputs, financial payloads, permission calls and storage keys with exact documented UI adapters', () => {
    const differences: string[] = [];
    for (const [filename, original] of Object.entries(baseline.contracts)) {
      if (RETIRED_FILES[filename]) { verifyRetired(filename, original as Call[]); continue; }
      const current = presentationAdapters(filename, currentProtectedCalls(filename));
      // Source call placement can change when markup is formatted; the call multiset cannot.
      if (JSON.stringify(current.map(key).sort()) !== JSON.stringify(original.map(key).sort())) differences.push(filename);
    }
    expect(differences, 'No unreviewed API, query, permission, storage or financial change is allowed.').toEqual([]);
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
  it('permits only the exact partial-sale payload extension with all historical money fields intact', () => {
    const filename = 'client/src/hooks/useSalesStore.ts';
    const source = readFileSync(resolve(process.cwd(), filename), 'utf8');
    const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const declaration = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'buildSalesCreatePayload') as ts.FunctionDeclaration;
    const statement = declaration.body?.statements.find(ts.isReturnStatement) as ts.ReturnStatement;
    expect(statement?.expression).toBeDefined();
    expect(structure(printer.printNode(ts.EmitHint.Unspecified, statement.expression!, file))).toBe(structure(APPROVED_PARTIAL_SALES_CREATE_PAYLOAD));
    // Input amount is integer IQD; output names describe the original upfront
    // payment and net invoice debt charge (including linked return/exchange
    // adjustments), never an invented invoice-level balance after
    // customer-wide account payments. No new endpoints/storage/permissions.
    const calls = protectedCalls(source, filename);
    expect(calls.filter(row => row.expression === 'createMutation.mutate')).toEqual([{expression:'createMutation.mutate', argument:'saleData'}]);
    expect(calls.filter(row => row.expression === 'createMutation.mutateAsync')).toEqual([{expression:'createMutation.mutateAsync', argument:'saleData'}]);
    expect(source).toContain('paidNowDinar: sale.paidNowDinar ?? undefined');
    expect(source).toContain('remainingDinar: sale.remainingDinar ?? undefined');
    expect(structure(APPROVED_PARTIAL_SALES_CREATE_PAYLOAD.replace('data.saleType === "partial" ? data.paidNow', 'true ? data.paidNow'))).not.toBe(structure(APPROVED_PARTIAL_SALES_CREATE_PAYLOAD));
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
