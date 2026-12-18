/* @vitest-environment jsdom */
import * as React from 'react';
import { act, createElement as h, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { useDirection } from '@radix-ui/react-direction';
import { AgentWorkspaceLocale } from '@/components/AgentWorkspaceLocale';
import { useWorkspaceLanguage, WORKSPACE_LOCALE_KEY } from '@/contexts/WorkspaceLocale';
import { LegalPageLayout } from '@/components/landing/LegalPageLayout';
let root: Root;
let container: HTMLDivElement;
const source = (file:string) => readFileSync(resolve(process.cwd(),'client/src',file),'utf8');
beforeEach(()=>{vi.stubGlobal('React',React); (globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();localStorage.clear();vi.unstubAllGlobals();});
function DraftProbe(){const {language,setLanguage}=useWorkspaceLanguage();const [draft,setDraft]=useState('unchanged draft');return h(React.Fragment,null,h('output',{'data-direction':useDirection()},language),h('input',{value:draft,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>setDraft(e.target.value)}),h('button',{onClick:()=>setLanguage(language==='en'?'ar':'en')},'locale'));}
describe('v8 parent integration — presentation only',()=>{
 it('uses the existing agent locale boundary for DOM and Radix without remounting a draft or adding storage keys',async()=>{
  localStorage.setItem(WORKSPACE_LOCALE_KEY,'en');
  await act(async()=>root.render(h(AgentWorkspaceLocale,null,h(DraftProbe))));
  const input=container.querySelector('input');expect(document.documentElement.lang).toBe('en');expect(document.documentElement.dir).toBe('ltr');expect(container.querySelector('output')?.getAttribute('data-direction')).toBe('ltr');
  await act(async()=>container.querySelector('button')!.click());
  expect(document.documentElement.lang).toBe('ar');expect(document.documentElement.dir).toBe('rtl');expect(container.querySelector('input')).toBe(input);expect(input?.value).toBe('unchanged draft');
  expect(Array.from({length:localStorage.length},(_,index)=>localStorage.key(index)).sort()).toEqual(['milon-permission-language',WORKSPACE_LOCALE_KEY].sort());
  expect(source('App.tsx')).toContain('<AgentWorkspaceLocale><Suspense fallback={<PageLoader />}><AgentDashboard /></Suspense></AgentWorkspaceLocale>');
 });
 it('renders a legal navigation landmark with unchanged anchors and Arabic document content',async()=>{
  await act(async()=>root.render(h(LegalPageLayout,{kind:'terms',title:'عنوان',eyebrow:'وثيقة',description:'وصف معتمد',lastUpdated:'2026-11-21',sections:[{id:'original-anchor',title:'قسم',content:'نص أصلي'}]})));
  expect(container.querySelector('main')?.lang).toBe('ar');expect(container.querySelector('main')?.dir).toBe('rtl');expect(container.querySelector('nav a')?.getAttribute('href')).toBe('#original-anchor');expect(container.querySelector('#original-anchor')?.textContent).toContain('نص أصلي');expect(container.querySelector('.legal-description')?.textContent).toBe('وصف معتمد');
  expect(source('styles/milon-unified-screen.css')).toContain('.legal-nav a { display: flex; align-items: center; min-block-size: 44px;');
 });
 it('has five daily-deduction column headers for the five existing data cells, with no payroll calculation added',()=>{
  const text=source('components/hr/workspace/HRDailyDeductionReport.tsx');const file=ts.createSourceFile('report.tsx',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let headers=0,cells=0;
  function visit(node:ts.Node){if(ts.isJsxElement(node)){const tag=node.openingElement.tagName.getText(file);if(tag==='th'){headers++;expect(node.openingElement.attributes.getText(file)).toContain('scope="col"');}if(tag==='td')cells++;}ts.forEachChild(node,visit);}visit(file);
  expect(headers).toBe(5);expect(cells).toBe(5);expect(text).toContain('utils.hr.payroll.attendanceReport.fetch({ month, year, employeeId }, { staleTime: 0, retry: false })');expect(text).toContain('money(deduction?.totalAmount, deduction?.currency)');expect(text).not.toMatch(/\.mutate(?:Async)?\(/);
 });
});
