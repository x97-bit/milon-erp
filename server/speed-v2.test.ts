/* @vitest-environment jsdom */
import * as React from 'react';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({encoded:false,changed:false,downloads:0,serializations:0}));
vi.mock('@/utils/excelWorkbook',()=>({
  createExcelWorkbook:async()=>({xlsx:{writeBuffer:async()=>{state.serializations++;await Promise.resolve();state.encoded=true;state.changed=true;return new Uint8Array([1,2,3])}}}),
  addWorksheetFromRows:()=>({getColumn:()=>({}),getRow:()=>({})}),
}));
vi.mock('@/lib/displayCopy',()=>({useDisplayCopy:()=> (parts:TemplateStringsArray,...values:unknown[])=>parts.reduce((all,part,i)=>all+part+(values[i]??''),'')}));
vi.mock('@/contexts/WorkspaceLocale',()=>({useWorkspaceLanguage:()=>({text:(_ar:string,en:string)=>en,language:'en',locale:'en'})}));
vi.mock('@/components/sales/pos/PosPresentation',()=>({usePosPresentation:()=>({productTypeLabel:(s:string)=>s})}));
vi.mock('@/components/sales/pos/PosDialog',()=>({PosDialog:({open,children,footer}:any)=>open?React.createElement('div',null,children,footer):null}));
vi.mock('@/components/sales/pos/PosThumb',()=>({PosThumb:()=>null}));
vi.mock('@/components/sales/pos/posIcons',()=>({PosIcon:()=>null}));
import {downloadReportExcel, type ReportDocument} from '@/utils/reportsHubExports';
import {PosProductPicker} from '@/components/sales/pos/PosProductPicker';
let root:Root|undefined,host:HTMLDivElement|undefined;
beforeEach(()=>{vi.stubGlobal('React',React);(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;Object.assign(state,{encoded:false,changed:false,downloads:0,serializations:0});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{state.downloads++});Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=> 'blob:speed')});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()})});
afterEach(async()=>{if(root)await act(async()=>root!.unmount());host?.remove();root=undefined;host=undefined;vi.restoreAllMocks();vi.unstubAllGlobals()});
const documentFor=(key:ReportDocument['key']):ReportDocument=>({key,title:'تقرير اصطناعي',storeName:'Synthetic',generatedAt:'fixed',periodLabel:'December',metrics:[],tables:[{title:'جدول',columns:[{label:'وصف'}],rows:[['عربي']]}]});
describe('XM-10-07 final XLSX recheck follows encoding for every non-sales export',()=>{
  it.each(['purchases','returns','stock'] as const)('%s rejects changes during asynchronous XLSX encoding without downloading',async key=>{
    const verify=vi.fn(async()=>{expect(state.encoded).toBe(true);expect(state.serializations).toBe(1);expect(state.downloads).toBe(0);if(state.changed)throw Error('REPORT_EXPORT_CHANGED')});
    await expect(downloadReportExcel(documentFor(key),'synthetic.xlsx',verify)).rejects.toThrow('REPORT_EXPORT_CHANGED');
    expect(verify).toHaveBeenCalledTimes(1);expect(state.downloads).toBe(0);
  });
  it.each(['purchases','returns','stock'] as const)('%s downloads once only after successful encoded-data recheck',async key=>{
    const verify=vi.fn(async()=>{expect(state.encoded).toBe(true);expect(state.downloads).toBe(0)});
    await downloadReportExcel(documentFor(key),'synthetic.xlsx',verify);expect(verify).toHaveBeenCalledTimes(1);expect(state.downloads).toBe(1);
  });
});
describe('XM-15-01 server picker keyboard and closed/reopened cart preservation (jsdom only)',()=>{
  it('ArrowDown + Enter adds the correct server result, retains off-page selection on paging and reopen',async()=>{
    host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
    const cart=new Map([['last-product',1]]),add=vi.fn((_row:any)=>true),close=vi.fn(),next=vi.fn();
    const rows=[{id:'a',name:'هاتف A',productType:'phone',quantity:1,reservedQuantity:0,salePriceDinar:1000},{id:'b',name:'Phone B',productType:'phone',quantity:1,reservedQuantity:0,salePriceDinar:1000}];
    const props:any={open:true,onOpenChange:close,rows,selectedQuantities:cart,onAdd:add,renderStock:()=>null,serverSearch:{query:'',productType:'all',page:0,onChange:vi.fn(),onNext:next,onPrevious:vi.fn(),hasNext:true,hasPrevious:false}};
    await act(async()=>root!.render(React.createElement(PosProductPicker,props)));
    const input=host.querySelector('input')!;
    await act(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));
    await act(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
    expect(add.mock.calls[0][0].id).toBe('b');expect(close).toHaveBeenCalledWith(false);
    const button=[...host.querySelectorAll('button')].find(x=>x.textContent?.includes('Next'))!;
    await act(async()=>button.click());expect(next).toHaveBeenCalledTimes(1);expect(cart.get('last-product')).toBe(1);
    await act(async()=>root!.render(React.createElement(PosProductPicker,{...props,open:false})));
    await act(async()=>root!.render(React.createElement(PosProductPicker,{...props,rows:[{...rows[0],id:'last-product'}],serverSearch:{...props.serverSearch,page:1,hasNext:false,hasPrevious:true}})));
    expect(host.querySelector('[data-picker-row="last-product"]')?.className).toBe('out');expect(cart.size).toBe(1);
  });
});
