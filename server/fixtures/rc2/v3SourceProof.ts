import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import ts from 'typescript';
import { sourceBytes } from './releaseProof';

type Step = { sha256: string; previous: string; edits: [number, number, string, string][] };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const compressed = readFileSync(new URL('./v3SourceEvidence.json.gz', import.meta.url));
if (sha(compressed) !== 'f2333439c58541a7ec2d9ee23aa0a3d8335f79426a4fe452e6fed32b5daead1d') throw Error('Changed V3 source evidence');
const proof = JSON.parse(gunzipSync(compressed, { maxOutputLength: 512 * 1024 }).toString('utf8')) as {
  revision: string; changes: Record<string, Step>; sources: Record<string, string>;
};
if (proof.revision !== '6830120') throw Error('Wrong V3 source predecessor');
const WARRANTY = 'client/src/pages/Warranties.tsx';
const warrantyDir = 'client/src/components/warranties/';
export const warrantySources = [WARRANTY, ...Object.keys(proof.sources).filter(file => file.startsWith(warrantyDir))];
function requireProof(condition: unknown, label: string): asserts condition {
  if (!condition) throw Error(`Unreviewed crossview source: ${label}`);
}
// V4 extends, never replaces, the immutable V3 proof. Check the live endpoint
// before interpreting V3 ASTs. Moved imports must match their own source pins.
const nextBytes = readFileSync(new URL('./v4SourceEvidence.json.gz', import.meta.url));
requireProof(sha(nextBytes) === 'd4736fe4562fdb7bf2cbdadfcf416ea22fc5974f9263a0aebbfd1c1c66fe7b63', 'V4 evidence');
const v4 = JSON.parse(gunzipSync(nextBytes, {maxOutputLength: 1024 * 1024}).toString('utf8')) as typeof proof;
requireProof(v4.revision === 'd9d4ae9534cba89b2aecfcf7f2f85004093397ab', 'V4 predecessor');
// V5 uses an inspectable text delta. Validate both directions and every moved dependency before historical AST checks.
const v5Bytes = readFileSync(new URL('./v5SourceEvidence.json', import.meta.url));
requireProof(sha(v5Bytes) === '1b951a2dd1c2e32abf06f48de5bf3878d0e4aab9501cffc763fe4c36dcef8d23', 'V5 evidence');
const v5 = JSON.parse(v5Bytes.toString('utf8')) as typeof proof;
requireProof(v5.revision === '1c06b2eaec7e9052e0f6517ed35add1355ad0577', 'V5 predecessor');
// Verify both directions against the actual V5 Git source before any historical
// contract is interpreted. Retain every preceding digest and AST assertion.
const v6Bytes = readFileSync(new URL('./v6SourceEvidence.json', import.meta.url));
requireProof(sha(v6Bytes) === '1cd361446f3a69b6b92281039e4e04d070996ae66e89ad190c9679a1a6d56428', 'V6 evidence');
const v6 = JSON.parse(v6Bytes.toString('utf8')) as typeof proof;
requireProof(v6.revision === 'a4b6305a5550788f1bf3c0de6c871cb1ddf9b0c9', 'V6 predecessor');
const finalBytes = readFileSync(new URL('./finalSourceEvidence.json', import.meta.url));
requireProof(sha(finalBytes) === 'fd55db047ceca320ef7c44727c1cf2a84c336492cd7b4ead56bad3058bbf769f', 'final evidence');
const finalStep = JSON.parse(finalBytes.toString('utf8')) as typeof proof;
requireProof(finalStep.revision === '31843d09fa6d6f9c6aa6b15a6fcd71010e4f5a7d', 'final predecessor');
const closureBytes = readFileSync(new URL('./closureSourceEvidence.json', import.meta.url));
requireProof(sha(closureBytes) === '649a137fd11deb0fa4392b05997bcb1b9d7ca3a466354484ac5117efc2f0c471', 'closure evidence');
const closureStep = JSON.parse(closureBytes.toString('utf8')) as typeof proof;
requireProof(closureStep.revision === '6543aab9534d4f50052e570b29150a8e91603cdf', 'closure predecessor');
for (const [path,digest] of Object.entries(closureStep.sources)) requireProof(sha(sourceBytes(path)) === digest, path);
function beforeClosure(file:string, input = sourceBytes(file)) { return byteTransition(file,input,false,closureStep); }
for (const path of Object.keys(closureStep.changes)) {
  const current = sourceBytes(path);
  requireProof(byteTransition(path,beforeClosure(path,current),true,closureStep).equals(current), `${path}: closure round trip`);
}
for (const [path,digest] of Object.entries(finalStep.sources)) requireProof(sha(beforeClosure(path)) === digest, path);
function beforeFinal(file:string, input = sourceBytes(file)) { return byteTransition(file,beforeClosure(file,input),false,finalStep); }
for (const path of Object.keys(finalStep.changes)) {
  const current = sourceBytes(path);
  requireProof(byteTransition(path,beforeFinal(path,current),true,finalStep).equals(beforeClosure(path,current)), `${path}: final round trip`);
}
for (const [path,digest] of Object.entries(v6.sources)) requireProof(sha(beforeFinal(path)) === digest, path);
function beforeV6(file:string, input = sourceBytes(file)) { return byteTransition(file,beforeFinal(file,input),false,v6); }
for (const path of Object.keys(v6.changes)) {
  const current = sourceBytes(path);
  requireProof(byteTransition(path,beforeV6(path,current),true,v6).equals(beforeFinal(path,current)), `${path}: V6 round trip`);
}
for (const [path, digest] of Object.entries(v5.sources)) requireProof(sha(beforeV6(path)) === digest, path);
function beforeV5(file: string, input = sourceBytes(file)) { return byteTransition(file, beforeV6(file,input), false, v5); }
for (const path of Object.keys(v5.changes)) {
  const current = sourceBytes(path);
  requireProof(byteTransition(path, beforeV5(path, current), true, v5).equals(beforeV6(path,current)), `${path}: V5 round trip`);
}
for (const [path, digest] of Object.entries(v4.sources)) requireProof(sha(beforeV5(path)) === digest, path);
function byteTransition(file: string, input: Buffer, forward: boolean, generation = proof) {
  const step = generation.changes[file];
  if (!step) return input;
  requireProof(sha(input) === (forward ? step.previous : step.sha256), file);
  let bytes = input;
  for (const [current, previous, exact, prior] of [...step.edits].reverse()) {
    const start = forward ? previous : current;
    const from = Buffer.from(forward ? prior : exact), to = Buffer.from(forward ? exact : prior);
    requireProof(Number.isInteger(start) && start >= 0 && start + from.length <= bytes.length &&
      bytes.subarray(start, start + from.length).equals(from), `${file}: exact V3 edit`);
    bytes = Buffer.concat([bytes.subarray(0, start), to, bytes.subarray(start + from.length)]);
  }
  requireProof(sha(bytes) === (forward ? step.sha256 : step.previous), `${file}: V3 predecessor`);
  return bytes;
}
export function assertV3Dependency(file: string, input = sourceBytes(file)) {
  requireProof(!!proof.sources[file] && sha(byteTransition(file,beforeV5(file,input),false,v4)) === proof.sources[file], file);
}
const parse = (file: string, bytes: Buffer) => ts.createSourceFile(file, bytes.toString('utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const printer = ts.createPrinter({ removeComments: true });
const shape = (node: ts.Node, file: ts.SourceFile) => printer.printNode(ts.EmitHint.Unspecified, node, file).replace(/^export /, '').trim();
function astShape(node: ts.Node): string {
  const visit = (value: ts.Node): unknown => {
    const children: unknown[] = [];
    ts.forEachChild(value, child => { children.push(visit(child)); });
    return { kind: value.kind, ...((ts.isIdentifier(value) || ts.isLiteralExpression(value)) ? { value: value.text } : {}), children };
  };
  return JSON.stringify(visit(node));
}
function descendants(node: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (child: ts.Node) => { out.push(child); ts.forEachChild(child, visit); };
  visit(node); return out;
}
function functionOf(file: ts.SourceFile, name: string) {
  const declaration = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name) as ts.FunctionDeclaration | undefined;
  requireProof(declaration?.body, `${file.fileName}: ${name}`); return declaration;
}
function calls(file: ts.SourceFile, expression: string) {
  return descendants(file).filter(ts.isCallExpression).filter(node => shape(node.expression, file) === expression);
}
function exactCall(file: ts.SourceFile, expression: string, expected: string, count = 1) {
  const actual = calls(file, expression);
  const wanted = parse('expected.tsx', Buffer.from(expected)).statements[0] as ts.ExpressionStatement;
  requireProof(actual.length === count && actual.every(node => astShape(node) === astShape(wanted.expression)), `${file.fileName}: ${expression}`);
}
function imported(file: ts.SourceFile, name: string, module: string) {
  const rows = file.statements.filter(ts.isImportDeclaration).filter(node => ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === module);
  requireProof(rows.length === 1 && descendants(rows[0]).some(node => ts.isIdentifier(node) && node.text === name), `${file.fileName}: wired ${name}`);
}
function readDependency(file: string) { assertV3Dependency(file); return parse(file, byteTransition(file,beforeV5(file),false,v4)); }
function shorthandReturn(file: ts.SourceFile, name: string) {
  const declaration = functionOf(file, name);
  const returns = declaration.body!.statements.filter(ts.isReturnStatement);
  requireProof(returns.length === 1 && returns[0].expression && ts.isObjectLiteralExpression(returns[0].expression), `${name}: return object`);
  const properties = (returns[0].expression as ts.ObjectLiteralExpression).properties;
  requireProof(properties.every(ts.isShorthandPropertyAssignment), `${name}: unaltered bindings`);
  return properties.map(property => property.name!.getText(file));
}

// Compare the REAL extracted syntax with the immutable predecessor, not an accepted
// new hash/result. Every moved query option, financial payload, validation branch,
// mutation callback and form/dialog subtree must still exist with the same AST.
function verifyWarranty(page: ts.SourceFile, predecessor: ts.SourceFile) {
  const originalPage = functionOf(predecessor, 'Warranties');
  const originalStatements = originalPage.body!.statements.map(node => shape(node, predecessor));
  const hooks = [
    ['useWarrantyData.ts', 'useWarrantyData'], ['useWarrantyWorkflow.ts', 'useWarrantyWorkflow'],
    ['useWarrantyDialogState.ts', 'useWarrantyDialogState'],
  ];
  for (const [filename, name] of hooks) {
    const moved = readDependency(warrantyDir + filename);
    imported(page, name, '@/components/warranties/' + filename.replace('.ts', ''));
    const declaration = functionOf(moved, name);
    for (const node of declaration.body!.statements) {
      if (ts.isReturnStatement(node) || shape(node, moved) === 'const { text } = useWorkspaceLanguage();') continue;
      requireProof(originalStatements.filter(value => value === shape(node, moved)).length === 1, `${name}: exact moved statement ${node.getText(moved).slice(0, 70)}`);
    }
    const returned = shorthandReturn(moved, name);
    const bound = descendants(declaration.body!).filter(ts.isVariableDeclaration).flatMap(node =>
      ts.isIdentifier(node.name) ? [node.name.text] : ts.isObjectBindingPattern(node.name) || ts.isArrayBindingPattern(node.name) ? node.name.elements.flatMap(element => ts.isBindingElement(element) ? [element.name.getText(moved)] : []) : []);
    requireProof(new Set(returned).size === returned.length && returned.every(value => bound.includes(value)), `${name}: return live bindings`);
  }
  exactCall(page, 'useWarrantyDialogState', 'useWarrantyDialogState()');
  exactCall(page, 'useWarrantyData', 'useWarrantyData({ targetId, canResolveClaim, resolutionTarget })');
  exactCall(page, 'useWarrantyWorkflow', 'useWarrantyWorkflow({ uiCopy, text, permissions, refetchWarranties, refetchClaims, utils, setShowExtendDialog, setSelectedWarranty, setShowCreateWarranty, setShowVoidDialog, setVoidReason, setShowCreateClaim, setResolutionTarget, setResolutionForm })');
  const dialogs = readDependency(warrantyDir + 'WarrantyDialogs.tsx');
  imported(page, 'WarrantyDialogs', '@/components/warranties/WarrantyDialogs');
  const dialogMounts = descendants(page).filter(ts.isJsxSelfClosingElement).filter(node => node.tagName.getText(page) === 'WarrantyDialogs');
  requireProof(dialogMounts.length === 1, 'Warranties: live dialog mount');
  const expectedMount = parse('mount.tsx', Buffer.from('const mount = <WarrantyDialogs uiCopy={uiCopy} text={text} isRtl={isRtl} permissions={permissions} selectedWarranty={selectedWarranty} setSelectedWarranty={setSelectedWarranty} onDismiss={onDismiss} warrantyTypeLabels={warrantyTypeLabels} durationOptions={durationOptions} canCreateWarranty={canCreateWarranty} canCreateClaim={canCreateClaim} canExtendWarranty={canExtendWarranty} canVoidWarranty={canVoidWarranty} refetchWarranties={refetchWarranties} replacementInventory={replacementInventory} {...dialogState} {...workflow} />;'));
  requireProof(astShape(dialogMounts[0]) === astShape(descendants(expectedMount).find(ts.isJsxSelfClosingElement)!), 'Warranties: same dialog identities and callbacks');
  const review = functionOf(dialogs, 'WarrantyClaimDecisionReview');
  requireProof(shape(review.body!, dialogs) === shape(functionOf(predecessor, 'WarrantyClaimDecisionReview').body!, predecessor), 'Warranty decision: validation, await, errors and close ordering');
  const oldNodes = new Set(descendants(originalPage.body!).map(node => shape(node, predecessor)));
  const dialogReturn = functionOf(dialogs, 'WarrantyDialogs').body!.statements.find(ts.isReturnStatement)!;
  requireProof(dialogReturn.expression && ts.isJsxFragment(dialogReturn.expression), 'WarrantyDialogs: fragment');
  for (const child of (dialogReturn.expression as ts.JsxFragment).children) {
    if (ts.isJsxText(child)) continue;
    requireProof(oldNodes.has(shape(child, dialogs)), 'WarrantyDialogs: exact original action subtree');
  }
  const forms = readDependency(warrantyDir + 'WarrantyForms.tsx');
  const drafts = readDependency(warrantyDir + 'useWarrantyForms.ts');
  imported(dialogs, 'CreateWarrantyForm', './WarrantyForms');
  for (const [formName, hookName, args] of [
    ['CreateClaimForm', 'useClaimDraft', '{ warrantyId, onSubmit, isLoading }'],
    ['CreateWarrantyForm', 'useWarrantyDraft', '{ onSubmit, isLoading }'],
  ]) {
    imported(forms, hookName, './useWarrantyForms');
    exactCall(forms, hookName, `${hookName}(${args})`);
    const original = functionOf(predecessor, formName);
    const oldStatements = original.body!.statements.map(node => shape(node, predecessor));
    const draft = functionOf(drafts, hookName);
    for (const statement of draft.body!.statements.filter(node => !ts.isReturnStatement(node))) {
      requireProof(oldStatements.filter(value => value === shape(statement, drafts)).length === 1, `${hookName}: unchanged source validation/payload`);
    }
    shorthandReturn(drafts, hookName);
    const oldReturn = original.body!.statements.find(ts.isReturnStatement)!;
    const newReturn = functionOf(forms, formName).body!.statements.find(ts.isReturnStatement)!;
    requireProof(shape(oldReturn, predecessor) === shape(newReturn, forms), `${formName}: exact rendered form and submit wiring`);
  }
  const model = readDependency(warrantyDir + 'warrantyModel.ts');
  for (const statement of model.statements) requireProof(predecessor.statements.some(node => shape(node, predecessor) === shape(statement, model)), 'Warranty model: unchanged labels/types/date calculation');
  // Unmoved page statements must also remain unchanged (except the explicit hook
  // binding declarations and final JSX extraction, which are proved above).
  for (const statement of functionOf(page, 'Warranties').body!.statements) {
    if (ts.isReturnStatement(statement)) continue;
    const text = shape(statement, page);
    if (/^const (?:dialogState|data|workflow|\{.*\}) = (?:useWarranty|dialogState;|data;|workflow;)/s.test(text)) continue;
    requireProof(originalStatements.includes(text), 'Warranties: unchanged retained statement');
  }
}
function verifyDevelopment(page: ts.SourceFile, section: string) {
  imported(page, 'DevelopmentPanels', '@/components/v2/DevelopmentPanels');
  const guards = descendants(page).filter(ts.isJsxExpression).filter(node => node.expression && ts.isBinaryExpression(node.expression) &&
    node.expression.right.getText(page).startsWith('<DevelopmentPanels'));
  requireProof(guards.length === 1, 'DevelopmentPanels: one gated mount');
  const expected = parse('guard.tsx', Buffer.from(`const mount = <>{import.meta.env.MODE === 'development' && <DevelopmentPanels section="${section}" />}</>;`));
  requireProof(shape(guards[0], page) === shape(descendants(expected).find(ts.isJsxExpression)!, expected), 'DevelopmentPanels: strict development-only gate');
  const panel = readDependency('client/src/components/v2/DevelopmentPanels.tsx');
  requireProof(panel.text.includes('if (!isAdmin&&!p.accountingView) return null;') && panel.text.includes('if(granted.isError || !granted.data?.length) return null;') && panel.text.includes('opened.has(name) &&'), 'DevelopmentPanels: permission/capability/lazy gates');
}
function verifyCancellation(page: ts.SourceFile, legacy: boolean) {
  imported(page, 'useCancellationPartConfirmation', '@/components/maintenance/MaintenanceCancellationParts');
  imported(page, 'MaintenanceCancellationParts', '@/components/maintenance/MaintenanceCancellationParts');
  exactCall(page, 'useCancellationPartConfirmation', legacy ? 'useCancellationPartConfirmation(deleteId)' : 'useCancellationPartConfirmation(target?.kind === "cancel" ? target.record.id : null)');
  exactCall(page, legacy ? 'deleteMutation.mutate' : 'cancel.mutateAsync', legacy ? 'deleteMutation.mutate({ ...payload, requestId: cancellationKey.current.requestId })' : 'cancel.mutateAsync({ ...payload, requestId: cancellationKey.current.requestId })');
  const payloads = descendants(page).filter(ts.isVariableDeclaration).filter(node => node.name.getText(page) === 'payload' && node.initializer?.getText(page).includes('returnedParts'));
  requireProof(payloads.length === 1 && payloads[0].initializer, 'Cancellation: one source payload');
  const expected = parse('payload.tsx', Buffer.from(`const payload = { id: ${legacy ? 'deleteId' : 'target.record.id'}, reason: ${legacy ? 'cancellationReason' : 'reason'}.trim(), returnedParts: cancellationParts.returnedParts };`));
  requireProof(astShape(payloads[0]) === astShape(descendants(expected).find(ts.isVariableDeclaration)!), 'Cancellation: same target/reason plus actual returns only');
  requireProof(page.text.includes('cancellationKey.current.fingerprint !== fingerprint') && page.text.includes('requestId: crypto.randomUUID()') && page.text.includes('!cancellationParts.ready'), 'Cancellation: ready guard and stable request identity');
  const parts = readDependency('client/src/components/maintenance/MaintenanceCancellationParts.tsx');
  exactCall(parts, 'trpc.externalMaintenance.cancellationParts.useQuery', 'trpc.externalMaintenance.cancellationParts.useQuery({ id: id || "" }, { enabled: Boolean(id), staleTime: 0 })');
  requireProof(parts.text.includes('`${id}\\0${partId}`') && parts.text.includes('parts.isSuccess && !parts.isFetching') && parts.text.includes('reference.trim().length >= 3') && parts.text.includes('quantity: part.quantity'), 'Cancellation: repair/part-scoped physical evidence, no guessed quantity');
  if (legacy) {
    imported(page, 'MaintenanceFinancialPanel', '@/components/maintenance/MaintenanceFinancialPanel');
    requireProof(page.text.includes('<MaintenanceFinancialPanel id={inspected.id} status={inspected.status} record={inspected} onChanged={() => { void refetch(); }} />'), 'Legacy maintenance: inspected source and refresh');
  }
  const financial = readDependency('client/src/components/maintenance/MaintenanceFinancialPanel.tsx');
  requireProof(financial.text.includes('status === "cancelled"') && financial.text.includes('custodyHistory.netServiceDepositIqd === 0') && financial.text.includes('if (action === "release" && !releaseReady)') && financial.text.includes('recipientName: name, confirmationReference: reference, outcome'), 'Custody: source-backed release without automatic fees');
}
function verifyCarrier(page: ts.SourceFile) {
  imported(page, 'DeliveryCarrierChange', '@/components/delivery/DeliveryCarrierChange');
  requireProof(page.text.includes('selected && <DeliveryCarrierChange key={selected.id} shipment={selected} companies={companies} eventDate={eventDate} reason={reason}') &&
    page.text.includes('canManage={canManage} refreshing={shipments.isFetching || shipments.isError}') &&
    page.text.includes('await refresh(); await utils.delivery.listCompanies.invalidate(); await utils.delivery.stats.invalidate();'), 'Carrier: selected shipment, grant, stale-state guard and all refresh effects');
  const carrier = readDependency('client/src/components/delivery/DeliveryCarrierChange.tsx');
  exactCall(carrier, 'mutation.mutateAsync', 'mutation.mutateAsync(intent.current)');
  requireProof(carrier.text.includes('shipment.collectedDinar === 0 && shipment.settledDinar === 0') && carrier.text.includes('if (!canManage || saved.blocked || busy.current || committed') &&
    carrier.text.includes('intent.current ??= { requestId: crypto.randomUUID(), id: shipment.id, version: shipment.version, companyId, eventDate, reason: reason.trim() }') &&
    carrier.text.includes('scope(shipment.id) !== saved.key') && carrier.text.includes('localStorage.getItem(saved.key) !== encoded') && carrier.text.includes('setCommitted(true); setUncertain(false);'), 'Carrier: no collection, same version/intent/session, durable reserve and commit before refresh');
}
function verifyNewSale(page: ts.SourceFile) {
  const handler = descendants(page).filter(ts.isVariableDeclaration).find(node => node.name.getText(page) === 'handleAddEntry');
  requireProof(handler?.initializer && ts.isArrowFunction(handler.initializer) && ts.isBlock(handler.initializer.body), 'POS: wired submit handler');
  const body = handler.initializer.body;
  const statements = body.statements.map(node => shape(node, page));
  const verify = statements.findIndex(value => value === 'const identity = await client.users.me.query();');
  const submit = statements.findIndex(value => value.startsWith('const newEntry = await addEntryAsync'));
  requireProof(verify >= 0 && submit > verify && statements[verify + 1] === 'assertAccess();' &&
    statements[verify + 2].includes('principal.stamp !== sessionChangeStamp()') && statements[verify + 2].includes('JSON.stringify([identity.storeId, identity.openId]) !== principal.scope') &&
    statements[verify + 2].includes('throw new Error'), 'POS: verified live principal before write, preserve old scope on failure');
  requireProof(page.text.includes('[client, stamp, verification]') && page.text.includes('setVerification(value => value + 1)'), 'POS: explicit retry of identity verification');
}

export function beforeV3(file: string, input = sourceBytes(file)) {
  if (!proof.changes[file]) return byteTransition(file,beforeV5(file,input),false,v4);
  input = Buffer.from(byteTransition(file,beforeV5(file,input),false,v4));
  const restored = byteTransition(file, input, false);
  const page = parse(file, input);
  if (file === WARRANTY) verifyWarranty(page, parse(file, restored));
  else if (file.endsWith('/InventoryMovements.tsx')) {
    const [offset,,inserted,removed] = proof.changes[file].edits[0];
    requireProof(!removed && offset>0 && proof.changes[file].edits.length===1 &&
      ['writeOff.isSuccess && writeOff.data?.success','writeOff.data.itemId === writeOff.variables.id',
       'writeOff.data.financialTreatment ===','bdi.textContent=String(value)','w.print()'].every(k=>inserted.includes(k)) &&
       !/mutate|innerHTML|document.write|localStorage|trpc\./.test(inserted), 'print only confirmed stock movement');
  }
  else if (file.endsWith('/CashRegister.tsx')) verifyDevelopment(page, 'cash');
  else if (file.endsWith('/SupplierPurchases.tsx')) verifyDevelopment(page, 'purchases');
  else if (file.endsWith('/Inventory.tsx')) verifyDevelopment(page, 'inventory');
  else if (file.endsWith('/Delivery.tsx')) verifyCarrier(page);
  else if (file.endsWith('/NewSale.tsx')) verifyNewSale(page);
  else verifyCancellation(page, file.endsWith('/LegacyExternalMaintenanceTab.tsx'));
  return restored;
}
export function replayV3(file: string, predecessor: Buffer) {
  const predecessorV5 = byteTransition(file, byteTransition(file, byteTransition(file, predecessor, true),true,v4),true,v5);
  const live = byteTransition(file, byteTransition(file, byteTransition(file, predecessorV5, true, v6), true, finalStep), true, closureStep);
  // Forward proof must pass the same structural checks, including dependency pins.
  requireProof(beforeV3(file, Buffer.from(live)).equals(predecessor), `${file}: V3 round trip`);
  return live;
}
export function isV3Source(file: string) { return Object.hasOwn(proof.changes,file) || Object.hasOwn(v4.changes,file) || Object.hasOwn(v5.changes,file) || Object.hasOwn(v6.changes,file) || Object.hasOwn(finalStep.changes,file) || Object.hasOwn(closureStep.changes,file); }
