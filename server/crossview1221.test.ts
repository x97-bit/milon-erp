import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import { rc2Input } from './fixtures/rc2/crossviewProof';
import { releaseBytes } from './fixtures/rc2/releaseProof';

const file = 'client/src/pages/StoreAppLauncher.tsx';
const source = ts.createSourceFile(file, readFileSync(file,'utf8'), ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function initializer(name:string) {
  const found: string[] = [];
  const visit = (node:ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name && node.initializer) found.push(node.initializer.getText(source));
    ts.forEachChild(node,visit);
  };
  visit(source);
  expect(found).toHaveLength(1);
  return found[0];
}
const logic = ts.transpileModule(`const activeSuggestion=${initializer('activeSuggestion')}; const handle=${initializer('handleSearchKeyDown')}; handle(event);`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
function enter(urls:string[]) {
  const navigate = vi.fn(),clear = vi.fn(),stop = vi.fn();
  const rows = urls.map(href=>({href}));
  const props = {suggestions:rows,visibleItems:rows,activeSuggestionHref:'/suppliers',visibleCount:rows.length,showSuggestions:true,normalizedQuery:'s',isLoading:false,document:{querySelector:()=>null},WORKSPACE_OPEN_OVERLAY:'dialog',event:{nativeEvent:{},key:'Enter',preventDefault:stop},openApp:navigate,setActiveSuggestionHref:clear};
  new Function(...Object.keys(props),logic)(...Object.values(props));
  expect(stop).toHaveBeenCalledOnce();
  return {navigate,clear};
}
describe('crossview 1221',()=>{
  it('opens the highlighted supplier when the order changes',()=>{
    for(const rows of [['/sales','/suppliers'],['/suppliers','/sales']]) {
      const {navigate}=enter(rows);
      expect(navigate.mock.calls).toEqual([['/suppliers']]);
    }
  });
  it('does not substitute a sole unrelated app after the highlighted result disappears',()=>{
    const {navigate,clear}=enter(['/sales']);
    expect(navigate).not.toHaveBeenCalled();expect(clear.mock.calls).toEqual([[null]]);
  });
  it.each([file,'client/src/pages/Installments.tsx','client/src/pages/Debts.tsx','client/src/pages/Support.tsx','client/src/pages/Accounting.tsx'])('checks historical proof and rejects modified bytes: %s',f=>{
    const live=readFileSync(f);
    expect(releaseBytes(f,rc2Input(f,live)).length).toBeGreaterThan(0);
    const changed=Buffer.from(live);changed[0]^=1;
    expect(()=>rc2Input(f,changed)).toThrow('Unreviewed crossview source');
  });
});
