import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { compile } from 'tailwindcss';

import { tmpdir } from 'node:os';
const base=path.resolve(import.meta.dirname,'..'), output=mkdtempSync(path.join(tmpdir(),'milon-touch-'));
console.log('Isolated Chromium run:',output);
let browser:ReturnType<typeof spawn>, sessionId='', seq=0, buffer='', html='';
const pending=new Map<number,{resolve:(x:any)=>void;reject:(e:any)=>void}>();
const evidence:any={method:'local headless Chromium over remote-debugging-pipe; actual React components; synthetic RPC hooks; no HTTP, no native device',images:[],navigation:[],pdf:[],limitations:['Screen-reader audio and physical touch hardware not available','No Electron or native phone acceptance','Frontend RPC hooks synthetic; DB evidence is separate']};
const events:any[]=[];
async function cdp(method:string,params:any={},sid:string|undefined=sessionId||undefined):Promise<any>{const id=++seq;return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});browser.stdio[3]!.write(JSON.stringify({id,method,params,...(sid?{sessionId:sid}:{})})+'\0');});}
async function js(expression:string){const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;}
const pause=(n=100)=>new Promise(r=>setTimeout(r,n));
async function wait(expression:string,limit=10000){const start=Date.now();while(Date.now()-start<limit){if(await js(expression))return;await pause(60)}throw Error('Browser condition timed out: '+expression);}
async function tap(selector:string){await js(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center',behavior:'instant'})`);await pause(80);const box=await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing ${selector}');const b=e.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;const hit=document.elementFromPoint(x,y);if(!hit||!(hit===e||e.contains(hit)))throw Error('Touch hit mismatch '+JSON.stringify({selector:${JSON.stringify(selector)},x,y,hit:hit?.outerHTML.slice(0,240),target:e.outerHTML.slice(0,240),width:innerWidth,height:innerHeight}));return {x,y}})()`);await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[box]});await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await pause();}
async function key(value:string,code=value){const codes:any={Tab:9,Enter:13,Escape:27,ArrowDown:40};await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:value,code,windowsVirtualKeyCode:codes[value],nativeVirtualKeyCode:codes[value],...(value==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:value,code,windowsVirtualKeyCode:codes[value],nativeVirtualKeyCode:codes[value]});await pause(100);}
async function clickText(text:string){const selector=await js(`(()=>{const b=[...document.querySelectorAll('button,a')].find(e=>e.textContent.trim()===${JSON.stringify(text)}&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0);if(!b)throw Error('Missing visible button ${text}');b.setAttribute('data-touch-target','');return '[data-touch-target]';})()`);await tap(selector);await js(`document.querySelector('[data-touch-target]')?.removeAttribute('data-touch-target')`);}
async function input(selector:string,text:string){await tap(selector);await cdp('Input.insertText',{text});await pause();}
function rssTree(pid:number):number{try{const children=readFileSync(`/proc/${pid}/task/${pid}/children`,'utf8').trim().split(/\s+/).filter(Boolean).map(Number);const status=readFileSync(`/proc/${pid}/status`,'utf8');const rss=Number(/VmRSS:\s*(\d+)/.exec(status)?.[1]||0)*1024;return rss+children.reduce((a,p)=>a+rssTree(p),0)}catch{return 0}}
async function render(){await js(`window.touchUnmount?.();window.touchReady=false`);await cdp('Page.navigate',{url:'about:blank'});await pause(100);await cdp('Page.setDocumentContent',{frameId:(await cdp('Page.getFrameTree')).frameTree.frame.id,html});await wait('window.touchReady === true');}
async function viewport(width:number){await cdp('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});}
beforeAll(async()=>{
 mkdirSync(output,{recursive:true});
 const fixture=path.join(base,'scripts/remediation/v2/touch-fixture.tsx');
 const aliases=new Set(['@/lib/trpc','@/hooks/usePermissions','@/contexts/WorkspaceLocale','@/components/statements/GlobalPartySelector','@/lib/scanSounds']);
 const bundle=await build({absWorkingDir:base,entryPoints:['scripts/remediation/v2/touch-browser.tsx'],bundle:true,write:false,format:'iife',platform:'browser',target:'chrome130',minify:true,alias:{'@':path.join(base,'client/src'),'@shared':path.join(base,'shared')},define:{'import.meta.env.MODE':'"test"','process.env.NODE_ENV':'"test"'},plugins:[{name:'touch-fixture',setup(b){b.onResolve({filter:/.*/},args=>aliases.has(args.path)?{path:fixture}:undefined);b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const script=bundle.outputFiles.find(f=>f.path.endsWith('.js'))?.text||bundle.outputFiles.find(f=>f.text.includes('touchReady'))!.text;
 const sources=['client/src/components/ImageUpload.tsx','client/src/components/ui/button.tsx','client/src/components/ui/dialog.tsx','client/src/components/purchases/SupplierStatementReview.tsx','client/src/pages/Suppliers.tsx','client/src/pages/SupplierPurchases.tsx','client/src/pages/SupplierAccountStatement.tsx'].map(p=>readFileSync(path.join(base,p),'utf8')).join('\n');
 const classes=[...sources.matchAll(/(?:className|className=)\s*(?:=\s*)?["'`]([^"'`]+)["'`]/g)].flatMap(m=>m[1].split(/\s+/));
 const css=(await compile('@theme { --spacing: .25rem; --text-sm: .875rem; --text-xs: .75rem; --font-weight-medium: 500; --radius-lg: .5rem; --radius-md: .375rem; } @tailwind utilities;')).build(classes);
 html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'self' about:; connect-src 'none'"><style>body{margin:0;background:white;color:#111827;font-family:Arial,sans-serif}*{box-sizing:border-box}button{font:inherit}button:focus-visible,a:focus-visible{outline:3px solid #235ca0}input{max-width:100%}${css}${readFileSync(path.join(base,'client/src/styles/workspace.css'),'utf8')}${readFileSync(path.join(base,'client/src/styles/pearl-05-purchases.css'),'utf8')}</style></head><body><div id="root"></div><script>${script.replaceAll('</script','<\\/script')}</script></body></html>`;
 browser=spawn('/usr/bin/chromium',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-pipe','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND','--disable-features=MediaRouter,OptimizationHints','--user-data-dir='+path.join(output,'profile'),'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe'],env:{PATH:process.env.PATH!,HOME:path.join(output,'home')}});
 browser.stdio[4]!.on('data',(chunk:Buffer)=>{buffer+=chunk.toString();let i;while((i=buffer.indexOf('\0'))>=0){const msg=JSON.parse(buffer.slice(0,i));buffer=buffer.slice(i+1);if(msg.id){const p=pending.get(msg.id);pending.delete(msg.id);if(msg.error)p?.reject(Error(msg.error.message));else p?.resolve(msg.result)}else events.push(msg)}});
 const rejectAll=(e:Error)=>{for(const p of pending.values())p.reject(e);pending.clear()};
 browser.stdio[4]!.on('error',rejectAll);browser.stdio[3]!.on('error',rejectAll);
 browser.on('exit',()=>rejectAll(Error('Chromium exited')));
 evidence.version=await cdp('Browser.getVersion',{},undefined);
 const target=(await cdp('Target.getTargets',{},undefined)).targetInfos.find((t:any)=>t.type==='page');
 sessionId=(await cdp('Target.attachToTarget',{targetId:target.targetId,flatten:true},undefined)).sessionId;
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');await cdp('Network.setBlockedURLs',{urls:['http://*','https://*']});await cdp('Performance.enable');
 await cdp('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:output,eventsEnabled:true},undefined);
 await viewport(390);await render();
},120000);
afterAll(async()=>{writeFileSync(path.join(output,'evidence.json'),JSON.stringify(evidence,null,2)+'\n');if(browser && browser.exitCode===null && browser.signalCode===null){try{await cdp('Browser.close',{},undefined)}catch{}browser.kill('SIGTERM');}},10000);

describe('touch: local Chromium functional acceptance, no native overclaim',()=>{
 afterEach(async context=>{if(context.task.result?.state==='fail'){evidence.failures??=[];evidence.failures.push({test:context.task.name,state:await js(`({route:window.currentRoute?.(),text:document.getElementById('root')?.textContent.slice(-2000),errors:window.rpcCalls?.slice(-4),active:document.activeElement?.tagName})`)});}});
 it.each([360,390,768])('XM-11-03 touch and native Tab/Enter with image at %s px',async width=>{
  await viewport(width);await render();
  expect(await js(`matchMedia('(hover: none)').matches && matchMedia('(pointer: coarse)').matches`)).toBe(true);
  const info=await js(`(()=>{const buttons=[...document.querySelectorAll('#image-probe button')].slice(0,2);return buttons.map(b=>({name:b.getAttribute('aria-label'),height:b.getBoundingClientRect().height,visible:getComputedStyle(b).visibility==='visible'&&getComputedStyle(b).opacity==='1',inside:b.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0}))})()`);
  expect(info.map((x:any)=>x.name)).toEqual(['تغيير الصورة','إزالة الصورة']);expect(info.every((x:any)=>x.visible&&x.inside&&x.height>=44)).toBe(true);
  await cdp('Page.setInterceptFileChooserDialog',{enabled:true});events.length=0;await tap('#image-probe button[aria-label="تغيير الصورة"]');expect(events.some(e=>e.method==='Page.fileChooserOpened')).toBe(true);
  await tap('#image-probe button[aria-label="إزالة الصورة"]');expect(await js('window.imageChanges')).toEqual([null]);
  await tap('#restore-image');await js('document.activeElement.blur()');await key('Tab');
  // Native focus traversal starts after the restore button; put focus on image change then test Tab.
  await js(`document.querySelector('#image-probe button[aria-label="تغيير الصورة"]').focus()`);await key('Tab');
  expect(await js('document.activeElement.getAttribute("aria-label")')).toBe('إزالة الصورة');await key('Enter');expect(await js('window.imageChanges')).toEqual([null,null]);
  await tap('#restore-image');events.length=0;await js(`document.querySelector('#image-probe button[aria-label="تغيير الصورة"]').focus()`);await key('Enter');expect(events.some(e=>e.method==='Page.fileChooserOpened')).toBe(true);
  const ax=(await cdp('Accessibility.getFullAXTree')).nodes.filter((n:any)=>n.role?.value==='button'&&['تغيير الصورة','إزالة الصورة'].includes(n.name?.value)).map((n:any)=>({role:n.role.value,name:n.name.value,ignored:n.ignored}));expect(ax).toHaveLength(2);expect(ax.every((x:any)=>!x.ignored)).toBe(true);
  evidence.images.push({width,touch:true,keyboard:true,info,ax,fileChooser:true});
 },30000);
 it('XM-12-03 contextual navigation, restricted permissions, draft-safe statement review and keyboard return',async()=>{
  await viewport(390);await render();
  expect(await js(`document.querySelector('[aria-label^="تعديل المورد"]')===null`)).toBe(true);
  await clickText('كشف الحساب');await wait(`document.querySelector('[data-milon-page="SupplierAccountStatement"]')!==null`);
  const statementCall=await js(`window.rpcCalls.find(x=>x.path==='supplierPayments.accountStatement')`);expect(statementCall.input.supplierId).toBe('touch-supplier /?& العربية');
  await tap('[aria-label="العودة إلى دليل الموردين"]');await wait(`document.querySelector('[data-milon-page="Suppliers"]')!==null`);
  expect(await js(`[...document.querySelectorAll('input')].some(e=>e.value==='اصطناعي')`)).toBe(true);
  await clickText('مشتريات المورد');await wait(`document.querySelector('[data-milon-page="SupplierPurchases"]')!==null`);
  expect((await js(`window.rpcCalls.filter(x=>x.path==='supplierPurchases.list').at(-1)`)).input.supplierId).toBe(statementCall.input.supplierId);
  const addText=await js(`[...document.querySelectorAll('button')].map(e=>e.textContent.trim()).find(t=>t.includes('إضافة منتج')||t.includes('إضافة شراء'))`);await clickText(addText);await wait(`document.querySelector('[role="dialog"]')!==null`);
  await tap('[role="dialog"] button[role="combobox"]');await tap('[cmdk-item]');
  const fields=await js(`[...document.querySelectorAll('[role="dialog"] input')].map(e=>({id:e.id,type:e.type,placeholder:e.placeholder}))`);evidence.navigation.push({fields});
  const nameSelector=await js(`(()=>{const e=[...document.querySelectorAll('[role="dialog"] input')].find(e=>e.placeholder.includes('اسم')||e.id==='v7-purchase-2');if(!e)throw Error('Name field missing');e.setAttribute('data-touch-name','');return '[data-touch-name]'})()`);await input(nameSelector,'هاتف مسودة محفوظة');
  const draftBefore=await js(`[...document.querySelectorAll('[role="dialog"] input')].map(e=>({id:e.id,value:e.value,type:e.type,checked:e.checked}))`);
  await tap('#purchase-review-statement');await wait(`document.querySelector('button[aria-label="العودة لمسودة الشراء"]')!==null`);
  expect((await js(`window.rpcCalls.filter(x=>x.path==='supplierPayments.accountStatement').at(-1)`)).input.supplierId).toBe(statementCall.input.supplierId);
  await tap('button[aria-label="العودة لمسودة الشراء"]');await wait(`document.querySelector('#purchase-review-statement')!==null`);
  const draftAfter=await js(`[...document.querySelectorAll('[role="dialog"] input')].map(e=>({id:e.id,value:e.value,type:e.type,checked:e.checked}))`);expect(draftAfter).toEqual(draftBefore);
  expect(await js('document.activeElement.id')).toBe('purchase-review-statement');await key('Enter');await wait(`document.querySelector('button[aria-label="العودة لمسودة الشراء"]')!==null`);await key('Escape');await wait(`document.querySelector('#purchase-review-statement')!==null`);expect(await js('document.activeElement.id')).toBe('purchase-review-statement');
  expect(await js('window.mutations')).toEqual([]);expect(await js(`window.permissions.accountingView===false && window.permissions.suppliersManage===false`)).toBe(true);
  evidence.navigation.push({width:390,statementCall,draftBefore,draftAfter,keyboardReturn:true,mutations:0,restrictedPermissions:true});
 },60000);
 it('XM-12-03 read actions hidden when purchasesView denied; unknown supplier rejected in browser fixture',async()=>{
  await render();await js(`window.permissions.purchasesView=false;window.navigate('/purchases');window.navigate('/suppliers?search=اصطناعي&test=denied')`);await pause();expect(await js(`[...document.querySelectorAll('a')].some(e=>e.textContent==='كشف الحساب')`)).toBe(false);
  await js(`window.permissions.purchasesView=true;window.navigate('/purchases/account-statement?supplierId=unknown')`);await wait(`document.body.textContent.includes('تعذر تحميل كشف حساب المورد')`);expect(await js('window.mutations')).toEqual([]);evidence.navigation.push({deniedLinks:true,unknownSupplierFixtureError:true});
 },30000);
 it.each([1000,10000])('XM-15-04 generates real A4 PDF for %s rows with duration/heap/RSS and bounded page DOM',async count=>{
  await render();let peakRss=rssTree(browser.pid!),peakHeap=0;const baselineRss=peakRss;let sampling=false;
  const sample=setInterval(()=>{peakRss=Math.max(peakRss,rssTree(browser.pid!));if(!sampling){sampling=true;cdp('Performance.getMetrics').then(r=>{peakHeap=Math.max(peakHeap,r.metrics.find((m:any)=>m.name==='JSHeapUsedSize')?.value||0)}).finally(()=>sampling=false)}},100);
  const startEvent=events.length;let result;
  try{result=await js(`window.pdfBenchmark(${count})`)}finally{clearInterval(sample)}
  expect(result.error).toBe('');expect(result.progress).toBe(result.expectedLogicalPages);expect(result.ticks).toBeGreaterThan(0);expect(result.cleanup).toBe(true);expect(result.verifyCalls).toBe(1);expect(result.downloadCount).toBe(1);expect(result.allReleased).toBe(true);expect(result.maxDomPages).toBeLessThanOrEqual(1);
  expect(result.pdf.header).toBe('%PDF-');expect(result.pdf.a4).toBe(true);const pages=result.pdf.pages;expect(pages).toBe(count===1000?23:228);expect(pages).toBeLessThan(result.expectedLogicalPages);expect(count/pages).toBeLessThan(45);
  evidence.pdf.push({...result,baselineRss,peakRss,peakHeap,pdfPages:pages,artifact:'Actual PDF Blob validated in Chromium; no large file persisted on limited disk'});
  console.log(`touch PDF rows=${count} pages=${pages} durationMs=${Math.round(result.durationMs)} peakRss=${peakRss} peakHeap=${peakHeap}`);
 },900000);
 it('XM-15-04 cancellation, preparation failure, changed source: real renderer never downloads partial file',async()=>{
  await render();await js(`window.touchCancelResult=null;void window.pdfBenchmark(1000,'touch').then(r=>window.touchCancelResult=r);true`);await wait(`document.querySelector('[data-report-pdf-progress] button')!==null`);
  const cancelSize=await js(`document.querySelector('[data-report-pdf-progress] button').getBoundingClientRect().height`);expect(cancelSize).toBeGreaterThanOrEqual(44);await tap('[data-report-pdf-progress] button');await wait('window.touchCancelResult!==null',60000);const cancelled=await js('window.touchCancelResult');expect(cancelled.error).toMatch(/CANCELLED/);expect(cancelled.downloadCount).toBe(0);expect(cancelled.cleanup).toBe(true);evidence.pdf.push({touchCancellation:cancelled,cancelSize});
  for(const mode of ['abort','fail','changed']){const result=await js(`window.pdfBenchmark(30,${JSON.stringify(mode)})`);expect(result.error).toMatch(mode==='abort'?/CANCELLED/:mode==='fail'?/TOUCH_PAGE_FAILURE/:/SALES_EXPORT_CHANGED/);expect(result.downloadCount).toBe(0);expect(result.cleanup).toBe(true);expect(result.allReleased).toBe(true);evidence.pdf.push(result);}
  const small=await js('window.pdfBenchmark(30)');expect(small.pdf.a4).toBe(true);expect(small.renderedRows).toBe(30);expect(small.uniqueRenderedRowIds).toBe(30);expect(small.maxCanvasBytes).toBeGreaterThan(0);expect(small.maxCanvasBytes).toBeLessThan(32*1024*1024);expect(small.cleanup).toBe(true);evidence.pdf.push(small);
  const prep=await js('window.preparationBenchmark(10000)');expect(prep.pages).toBe(prep.expectedPages);expect(prep.rowCount).toBe(10002);expect(prep.ticks).toBeGreaterThan(0);evidence.pdf.push({preparation:prep});
 },120000);
});
