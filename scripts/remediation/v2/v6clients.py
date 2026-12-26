"""Closed Playwright transport for real browser invalidation and Redis. No DB or financial writes."""
import asyncio, json, os, time, subprocess, statistics, math, tempfile, sys
from pathlib import Path
from playwright.async_api import async_playwright
assert __debug__ and not os.getenv('DATABASE_URL') and not os.getenv('REDIS_URL') and os.getenv('NODE_ENV')=='test'
source='''
import {QueryClient,QueryObserver} from '@tanstack/react-query';
import {installBusinessServerFreshness} from './client/src/lib/businessServerFreshness';
import {resetSessionQueriesForIdentityHandoff} from './client/src/lib/sessionQueryCache';
const q=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,networkMode:'always',staleTime:300000}}});
let observer,scope={store:'alpha',user:'cashier',revision:'1'},online=true,visible=true,alive=true,session,fail=false,errors=0;
const draft=document.createElement('input');draft.value='مسودة محفوظة';document.body.appendChild(draft);
const key=()=>[['inventory','availableByIds'],{type:'query',input:{storeId:scope.store}}];
function mount(){observer=new QueryObserver(q,{queryKey:key(),queryFn:async()=>{if(fail){fail=false;errors++;throw Error('controlled read failure')}return window.lab('stock',scope.store)}});observer.subscribe(()=>{})}
mount();const stop=installBusinessServerFreshness(q,(cursor)=>window.lab('read',scope.store,cursor),{window,document,session:cb=>{session=cb;return ()=>{}},visible:()=>visible,online:()=>online,scope:()=>alive?scope:null,ready:()=>alive});
window.probe={value:()=>q.getQueryData(key()),errors:()=>errors,fail:()=>fail=true,draft:()=>draft.value,
hide:v=>{visible=!v;document.dispatchEvent(new Event('visibilitychange'))},online:v=>{online=v;window.dispatchEvent(new Event(v?'online':'offline'))},
expire:()=>{alive=false;session();observer.destroy();resetSessionQueriesForIdentityHandoff(q)},
switch:()=>{scope={store:'bravo',user:'newUser',revision:'2'};alive=true;session();mount()},stop:()=>{stop();observer.destroy()}};
'''
async def main():
 bundle=subprocess.check_output(['node','-e',"process.stdout.write(require('esbuild').buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',minify:true,write:false,logLevel:'silent'}).outputFiles[0].text)"],input=source,text=True)
 workers=[];locks=[asyncio.Lock(),asyncio.Lock()];counts={'stock':0,'read':0,'publish':0};versions={'alpha':0,'bravo':77};errors=[];samples=[];pages=[]
 async def rpc(w,action,store,cursor=None):
  if action in counts:counts[action]+=1
  if action=='stock':return versions[store]
  async with locks[w]:
   p=workers[w];p.stdin.write((json.dumps(dict(action=action,store=store,cursor=cursor))+'\n').encode());await p.stdin.drain()
   return json.loads(await asyncio.wait_for(p.stdout.readline(),5))
 async def change(w):
  versions['alpha']+=1;await rpc(w,'publish','alpha')
 async def wait(page,n,start):
  await page.wait_for_function('probe.value()==='+str(n),timeout=11000);return round((time.monotonic()-start)*1000)
 try:
  for _ in range(2):
   p=await asyncio.create_subprocess_exec('node','--import','tsx','scripts/remediation/v2/v6worker.mts',sys.argv[1],stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE);workers.append(p);assert await asyncio.wait_for(p.stdout.readline(),10)==b'ready\n'
  async with async_playwright() as pw:
   browser=await pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disk-cache-size=1'])
   try:
    for i in range(5):
     context=await browser.new_context(service_workers='block');await context.route('**/*',lambda r:r.abort());page=await context.new_page();pages.append(page);page.on('pageerror',lambda e:errors.append(type(e).__name__))
     async def call(action,store,cursor=None,w=i%2):return await rpc(w,action,store,cursor)
     await page.expose_function('lab',call);await page.add_script_tag(content=bundle);await wait(page,0,time.monotonic())
    await asyncio.sleep(2.5);initial=counts.copy();assert initial['read']>=5
    for i in range(4):
     await change(i%2);start=time.monotonic();samples.extend(await asyncio.gather(*(wait(page,i+1,start) for page in pages)))
    extra=counts['stock']-initial['stock']-len(samples);assert extra==0,extra
    hidden,offline,expired,failing,normal=pages
    await hidden.evaluate('probe.hide(true)');await offline.evaluate('probe.online(false)');await expired.evaluate('probe.expire()');await failing.evaluate('probe.fail()');await change(0)
    await wait(normal,5,time.monotonic());await asyncio.sleep(2.2)
    for page in (hidden,offline):assert await page.evaluate('probe.value()')==4
    assert await expired.evaluate('probe.value()') is None
    await expired.evaluate('probe.switch()');await wait(expired,77,time.monotonic());await hidden.evaluate('probe.hide(false)');await offline.evaluate('probe.online(true)')
    for page in [hidden,offline,failing]:await wait(page,5,time.monotonic())
    assert await failing.evaluate('probe.errors()')==1
    await change(1);await wait(normal,6,time.monotonic());await asyncio.sleep(2.2);assert await expired.evaluate('probe.value()')==77
    for page in pages:
     assert await page.evaluate('probe.draft()')=='مسودة محفوظة';await page.evaluate('probe.stop()')
    assert not errors,errors
    usage=[await rpc(w,'resources','alpha') for w in (0,1)]
    print(json.dumps(dict(workers=2,contexts=5,stores=2,method='Chromium QueryObserver; stdio; Redis Unix socket; synthetic query values, no SQL or HTTP',healthyMs=samples,medianMs=statistics.median(samples),p95Ms=sorted(samples)[math.ceil(.95*len(samples))-1],healthyDuplicateReads=extra,healthyMissed=0,counts=counts,workerResources=usage,controlledReadFailureRecovered=True,sessionSwitch=True,visibilityAndNetworkSignals=True,draftsPreserved=True)))
   finally:await browser.close()
 finally:
  for p in workers:
   if p.returncode is None:p.stdin.close();await asyncio.wait_for(p.wait(),5)
asyncio.run(main())
