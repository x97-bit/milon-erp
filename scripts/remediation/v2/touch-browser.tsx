import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { Router, Route, Switch } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import Suppliers from '../../../client/src/pages/Suppliers';
import SupplierPurchases from '../../../client/src/pages/SupplierPurchases';
import SupplierAccountStatement from '../../../client/src/pages/SupplierAccountStatement';
import { ImageUpload } from '../../../client/src/components/ImageUpload';
import { DisplayLocaleContext } from '../../../client/src/lib/displayCopy';
import { downloadReportPdf, renderReportPdfPages, paginateReport, type ReportDocument } from '../../../client/src/utils/reportsHubExports';

(globalThis as any).React = React;
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
const location=memoryLocation({path:'/suppliers?search=اصطناعي',record:true});
const routerHook=()=>{ const [path,navigate]=location.hook(); return [path.split('?')[0],navigate] as const; };
const searchHook=location.searchHook;
function ImageProbe(){const [value,setValue]=React.useState<string|null>(pixel);return <section id="image-probe" style={{width:'100%',maxWidth:340,margin:'8px auto'}}><ImageUpload value={value} onChange={v=>{(window as any).imageChanges.push(v);setValue(v)}}/><button id="restore-image" onClick={()=>setValue(pixel)}>استعادة صورة الاختبار</button></section>;}
function App(){return <DisplayLocaleContext.Provider value="ar"><ImageProbe/><Router hook={routerHook as any} searchHook={searchHook}><Switch><Route path="/suppliers" component={Suppliers}/><Route path="/purchases/account-statement" component={SupplierAccountStatement}/><Route path="/purchases" component={SupplierPurchases}/></Switch></Router></DisplayLocaleContext.Provider>}
const w=window as any;
w.imageChanges=[];
w.navigate=location.navigate;
w.currentRoute=()=>location.history?.at(-1);
w.touchReady=false;
function doc(count:number):ReportDocument {return {key:'sales',title:'تقرير المبيعات الاصطناعي',storeName:'متجر اختبار معزول',periodLabel:'2026-12',generatedAt:'2026-12-24',metrics:[{label:'عدد الفواتير',value:String(count)}],salesExport1218:{rowCount:count,snapshot:'a'.repeat(64)},tables:[{title:'ملخص',columns:[{label:'وصف'}],rows:[]},{title:'تجميع',columns:[{label:'وصف'}],rows:[]},{title:'الفواتير',columns:[{label:'رقم'},{label:'العميل',width:60},{label:'القيمة',kind:'iqd'}],rows:Array.from({length:count},(_,i)=>[String(i+1),`عميل عربي اصطناعي طويل الاسم لاختبار التفاف الخلايا رقم ${i+1}`,1000+i])}]};}
w.pdfBenchmark=async(count:number,mode='success')=>{
 const report=doc(count);const start=performance.now();let ticks=0,last=start,maxGap=0,progress=0,total=0,maxDomPages=0,maxCanvasBytes=0,verifyCalls=0,downloadCount=0;
 let pdf:any=null;const createUrl=URL.createObjectURL;const blobs:Blob[]=[];
 URL.createObjectURL=function(blob:Blob){if(blob.type==='application/pdf')blobs.push(blob);return createUrl.call(URL,blob)};
 const released:HTMLCanvasElement[]=[];const desc=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'width')!;
 const heightDesc=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'height')!;const allocated=new Set<HTMLCanvasElement>();let peakAllocatedCanvasBytes=0,renderedRows=0;const renderedPages=new WeakSet<Element>();const rowIds=new Set<string>();
  const measureCanvas=()=>{peakAllocatedCanvasBytes=Math.max(peakAllocatedCanvasBytes,[...allocated].reduce((sum,c)=>sum+c.width*c.height*4,0));for(const c of allocated)maxCanvasBytes=Math.max(maxCanvasBytes,c.width*c.height*4)};
 Object.defineProperty(HTMLCanvasElement.prototype,'width',{...desc,set(value){if(value===0){released.push(this);allocated.delete(this)}else allocated.add(this);const result=desc.set!.call(this,value);measureCanvas();return result}});
 Object.defineProperty(HTMLCanvasElement.prototype,'height',{...heightDesc,set(value){if(value>0)allocated.add(this);const result=heightDesc.set!.call(this,value);measureCanvas();return result}});
  const click=HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click=function(){if(this.download){downloadCount++;return;}return click.call(this)};
  const timer=setInterval(()=>{const now=performance.now();ticks++;maxGap=Math.max(maxGap,now-last);last=now;},10);
 const observer=new MutationObserver(()=>{for(const iframe of Array.from(document.querySelectorAll('iframe'))){const d=iframe.contentDocument;if(d){maxDomPages=Math.max(maxDomPages,d.querySelectorAll('.page').length);for(const c of Array.from(d.querySelectorAll('canvas')))maxCanvasBytes=Math.max(maxCanvasBytes,c.width*c.height*4)}}});
 observer.observe(document.body,{childList:true,subtree:true});
 const pageTimer=setInterval(()=>{for(const iframe of Array.from(document.querySelectorAll('iframe'))){for(const page of Array.from(iframe.contentDocument?.querySelectorAll('.page')||[])){maxDomPages=Math.max(maxDomPages,iframe.contentDocument?.querySelectorAll('.page').length||0);if(!renderedPages.has(page)){renderedPages.add(page);for(const row of Array.from(page.querySelectorAll('tbody tr'))){const id=row.querySelector('td')?.textContent||'';if(/^\d+$/.test(id)){renderedRows++;rowIds.add(id)}}}}}},10);
 const controller=new AbortController();let error='';
 try{await downloadReportPdf(report,`touch-${count}.pdf`,async()=>{verifyCalls++;if(mode==='changed')throw Error('SALES_EXPORT_CHANGED');},{signal:controller.signal,onProgress:p=>{progress=p.completed;total=p.total;if(p.completed===1&&mode==='abort')controller.abort();if(p.completed===1&&mode==='fail')throw Error('TOUCH_PAGE_FAILURE');maxDomPages=Math.max(maxDomPages,...Array.from(document.querySelectorAll('iframe')).map(f=>f.contentDocument?.querySelectorAll('.page').length||0));},yieldToUi:async()=>{await new Promise(r=>setTimeout(r,0));}});if(blobs.length){const bytes=await blobs[0].arrayBuffer();const text=new TextDecoder('latin1').decode(bytes);const media=[...text.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];pdf={header:text.slice(0,5),bytes:bytes.byteLength,pages:(text.match(/\/Type\s*\/Page\b/g)||[]).length,a4:media.length>0&&media.every(m=>Math.abs(Number(m[1])-595.28)<.1&&Math.abs(Number(m[2])-841.89)<.1)};}}catch(e:any){error=e.message}finally{clearInterval(timer);observer.disconnect();Object.defineProperty(HTMLCanvasElement.prototype,'width',desc);HTMLAnchorElement.prototype.click=click;URL.createObjectURL=createUrl;}
 clearInterval(pageTimer);Object.defineProperty(HTMLCanvasElement.prototype,'height',heightDesc);
 return {count,mode,durationMs:performance.now()-start,ticks,maxGapMs:maxGap,progress,total,expectedLogicalPages:paginateReport(report).length,maxDomPages,maxCanvasBytes,peakAllocatedCanvasBytes,renderedRows,uniqueRenderedRowIds:rowIds.size,verifyCalls,downloadCount,error,pdf,cleanup:document.querySelectorAll('iframe,[data-report-pdf-progress]').length===0,releasedCanvasCount:released.length,allReleased:released.every(c=>c.width===0&&c.height===0),heap:(performance as any).memory?.usedJSHeapSize??null};
};
w.preparationBenchmark=async(count:number)=>{const report=doc(count),start=performance.now();let ticks=0,pages=0,rowCount=0;const timer=setInterval(()=>ticks++,1);try{await renderReportPdfPages(report,async html=>{pages++;const template=document.createElement('template');template.innerHTML=html;rowCount+=template.content.querySelectorAll('tbody tr').length;});}finally{clearInterval(timer)}return {count,durationMs:performance.now()-start,ticks,pages,rowCount,expectedPages:paginateReport(report).length};};
const root=createRoot(document.getElementById('root')!);w.touchUnmount=()=>root.unmount();root.render(<App/>);
setTimeout(()=>w.touchReady=true,100);
