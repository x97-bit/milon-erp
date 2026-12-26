import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { allNavItems, workspaceUtilityItems } from '../client/src/config/storeNavigation';

vi.mock('../client/src/pages/StoreAppLauncher', () => ({ default: () => createElement('div', { 'data-live-launcher': true }, 'live launcher') }));
import Dashboard from '../client/src/pages/Dashboard';
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
const legacy=read('../client/src/pages/Dashboard.tsx');
const launcher=read('../client/src/pages/StoreAppLauncher.tsx');
const app=read('../client/src/App.tsx');

function variable(source:string,name:string) {
  const file=ts.createSourceFile('source.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let result:ts.VariableDeclaration|undefined;
  const visit=(node:ts.Node)=>{if(ts.isVariableDeclaration(node)&&node.name.getText(file)===name)result=node;ts.forEachChild(node,visit);};
  visit(file);expect(result,name).toBeDefined();return result!.initializer! as ts.CallExpression;
}

describe('XM-17-02 legacy dashboard cannot reactivate an independent financial view',()=>{
  it('default legacy import actually renders the same live app launcher',()=>{
    expect(renderToString(createElement(Dashboard))).toBe('<div data-live-launcher="true">live launcher</div>');
    const file=ts.createSourceFile('Dashboard.tsx',legacy,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    const exports=file.statements.filter(ts.isFunctionDeclaration).filter(n=>n.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword));
    expect(exports.map(n=>n.name?.text)).toEqual(['Dashboard']);
    expect(exports[0].body?.getText(file)).toBe('{\n  return <StoreAppLauncher />;\n}');
    expect(legacy).toContain('function LegacyDashboardAnalytics()');
    expect(legacy).not.toContain('export function LegacyDashboardAnalytics');
  });
  it('production /dashboard mounts only the permission-filtered launcher, not the historical analytics',()=>{
    const file=ts.createSourceFile('App.tsx',app,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    let route:ts.JsxElement|undefined;
    const visit=(node:ts.Node)=>{if(ts.isJsxElement(node)&&node.openingElement.tagName.getText(file)==='Route'&&node.openingElement.attributes.properties.some(p=>ts.isJsxAttribute(p)&&p.name.getText(file)==='path'&&p.initializer&&ts.isStringLiteral(p.initializer)&&p.initializer.text==='/dashboard'))route=node;ts.forEachChild(node,visit);};
    visit(file);expect(route).toBeDefined();expect(route!.getText(file)).toContain('<StoreAppLauncher />');expect(route!.getText(file)).toContain('<ProtectedRoute>');expect(route!.getText(file)).not.toMatch(/<Dashboard\b/);
    expect(app).not.toMatch(/(?:import|from).*pages\/Dashboard/);
    expect(launcher).toContain('data-dashboard-contract="launcher-only"');
    expect(launcher).not.toMatch(/trpc\.(?:reports|sales|inventory|accounting)|useSalesStore|profitData/);
  });
  it.each([
    ['store_admin',true,true,true],['admin',true,true,true],['root',true,true,true],
    ['user-both',false,true,true],['user-sales',false,true,false],['user-reports',false,false,true],['user-denied',false,false,false],
  ])('%s financial discovery remains permission-filtered',(_name,isAdmin,sales,reports)=>{
    const initializer=variable(launcher,'accessibleItems');
    const callback=ts.transpile(`const project = ${initializer.arguments[0].getText()};`,{target:ts.ScriptTarget.ES2022});
    const canView=(permission:string)=>isAdmin||permission==='sales'&&sales||permission==='reports'&&reports;
    const execute=new Function('allNavItems','workspaceUtilityItems','canView','isAdmin','isLoading',`${callback} return project();`);
    const items=execute(allNavItems,workspaceUtilityItems,canView,isAdmin,false) as typeof allNavItems;
    expect(items.some(x=>x.href==='/dashboard')).toBe(false);
    expect(items.some(x=>x.href==='/reports')).toBe(isAdmin||reports);
    expect(items.some(x=>x.href==='/sales')).toBe(isAdmin||sales);
    expect(items.some(x=>x.href==='/accounting')).toBe(isAdmin);
    expect(execute(allNavItems,workspaceUtilityItems,canView,isAdmin,true)).toEqual([]);
  });
  it('historical private callback retains full server summary rather than inventing cost from available stock',()=>{
    const initializer=variable(legacy,'profitData');
    const callback=ts.transpile(`const project = ${initializer.arguments[0].getText()};`,{target:ts.ScriptTarget.ES2022});
    const run=(authoritativeReport:any)=>new Function('authoritativeReport',`${callback} return project();`)(authoritativeReport);
    const output=run({summary:{profitStatus:'complete',profitDinar:180000,costDinar:600000,marginPercent:23.08,salesCount:124},rows:[],topItems:[]});
    expect(output.totalProfitDinar).toBe(180000);expect(output.totalCostDinar).toBe(600000);
    expect(run(undefined).totalProfitDinar).toBeNull();expect(run({summary:{profitStatus:'incomplete'}}).totalCostDinar).toBeNull();
    expect(legacy).not.toContain('inventory.listAvailable');
  });
});
