import asyncio, json, time, subprocess, os, sys, tempfile,itertools
from pathlib import Path
from playwright.async_api import async_playwright
assert __debug__ and not os.environ.get('DATABASE_URL')
nclients=int(os.environ['CLIENTS']); assert nclients in [2,5]
source='''
import { QueryClient,QueryObserver } from '@tanstack/react-query';
import {installBusinessServerFreshness} from './client/src/lib/businessServerFreshness';
import {installBusinessActiveFreshness} from './client/src/lib/businessActiveFreshness';
import {resetSessionQueriesForIdentityHandoff} from './client/src/lib/sessionQueryCache';
const q=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,staleTime:300000,networkMode:'always'}}});
let scope={user:'one',store:window.labA,revision:'1'},obs=[],f=0,started=false,finished=false;
const detach=installBusinessActiveFreshness(q,{window,document,now:Date.now,visible:()=>true,online:()=>true,scope:()=>scope,ready:()=>true});
let hints=0,noticed=0;
const stop=installBusinessServerFreshness(q,async cursor=>{const x=await window.callLab('hints',cursor);hints++;if(x.paths.includes('sales.create'))noticed++;return x;},{window,document,visible:()=>true,online:()=>true,scope:()=>scope,ready:()=>true,session:cb=>{window.addEventListener('milon:session-change',cb);return ()=>window.removeEventListener('milon:session-change',cb)}});
const key=k=>[k==='cash'?['cashRegister','activeSession']:['inventory','availableByIds'],{type:'query',input:{storeId:scope.store}}];
function mount(){for(const k of ['cash','stock']){const o=new QueryObserver(q,{queryKey:key(k),queryFn:()=>window.callLab(k)});obs.push(o);o.subscribe(()=>{});}}
let draft=document.createElement('input');draft.value='مسودة لم ترسل';document.body.append(draft);
mount();window.addEventListener('focus',()=>f++);
window.probe={snap:()=>({hints,noticed,cash:q.getQueryData(key('cash')),stock:q.getQueryData(key('stock')),focus:f,draft:draft.value,started,finished,queries:q.getQueryCache().getAll().length}),sell:()=>window.callLab('sell'),
late:()=>{q.fetchQuery({queryKey:[['inventory','getById'],{type:'query',input:{storeId:scope.store}}],queryFn:async()=>{const value=await window.callLab('stock');started=true;await new Promise(r=>setTimeout(r,850));finished=true;return value}}).catch(()=>{});},
switch:async()=>{await window.callLab('switch');for(const o of obs)o.destroy();obs=[];resetSessionQueriesForIdentityHandoff(q);scope={user:'two',store:window.labB,revision:'2'};window.dispatchEvent(new Event('milon:session-change'));mount()},dispose:()=>{stop();detach();for(const o of obs)o.destroy();q.clear()}};
'''
async def main():
 build="const es=require('esbuild');process.stdout.write(es.buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),resolveDir:process.cwd()},format:'iife',bundle:true,write:false,platform:'browser',minify:true,logLevel:'silent'}).outputFiles[0].text)"
 bundle=subprocess.check_output(['node','-e',build],input=source,text=True)
 lock=asyncio.Lock();seq=itertools.count();errors=[]
 async def call(client,op,cursor):
  async with lock:
   n=next(seq);print(json.dumps(dict(id=n,client=client,op=op,cursor=cursor)),flush=True)
   msg=json.loads(await asyncio.to_thread(sys.stdin.readline));assert msg['id']==n;return msg['value']
 with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as lab:
  async with async_playwright() as pw:
   b=await pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disk-cache-size=1'],env={**os.environ,'TMPDIR':lab,'HOME':lab})
   try:
    pages=[]
    for i in range(nclients):
     ctx=await b.new_context(service_workers='block');await ctx.route('**/*',lambda r:r.abort())
     p=await ctx.new_page();pages.append(p);p.on('pageerror',lambda e:errors.append(type(e).__name__))
     async def rpc(op,cursor=None,client=i):return await call(client,op,cursor)
     await p.evaluate('([a,b])=>{window.labA=a;window.labB=b}',[os.environ['LAB_A'],os.environ['LAB_B']])
     await p.expose_function('callLab',rpc);await p.add_script_tag(content=bundle)
     await p.wait_for_function('probe.snap().cash===0 && probe.snap().stock===3',timeout=7000)
    a,bp=pages[:2]
    await asyncio.gather(*(p.wait_for_function('probe.snap().hints>0',timeout=6000) for p in pages))
    assert a.context!=bp.context
    await a.evaluate('probe.sell()');start=time.monotonic()
    async def measure(p):
     await p.wait_for_function('probe.snap().noticed>0 && probe.snap().cash===25000 && probe.snap().stock===2',timeout=9000)
     ms=round(1000*(time.monotonic()-start)); snap=await p.evaluate('probe.snap()')
     assert snap['draft']=='مسودة لم ترسل' and snap['focus']==0
     return ms
    delays=await asyncio.gather(*(measure(p) for p in pages[1:]))
    dt=max(delays);right=await bp.evaluate('probe.snap()')
    await bp.evaluate('probe.late()');await bp.wait_for_function('probe.snap().started',timeout=4000);await bp.evaluate('probe.switch()')
    await bp.wait_for_function('probe.snap().finished && probe.snap().cash===7000 && probe.snap().stock===8',timeout=5000)
    final=await bp.evaluate('probe.snap()');assert final['queries']==2 and not errors
    for p in pages:await p.evaluate('probe.dispose()')
   finally:await b.close()
 print(json.dumps({'op':'done','client':0,'evidence':{'independentContexts':nclients,'peerDelayMs':delays,'automaticDelayMs':dt,'initial':[0,3],'after':[right['cash'],right['stock']],'afterSwitch':[final['cash'],final['stock']],'oldQueryAbsent':True,'focusEvents':right['focus'],'draftIntactDuringRefresh':True,'errors':len(errors),'notices':right['noticed']}}),flush=True)
asyncio.run(main())
