import asyncio,os,json,sys,time,socket
from playwright.async_api import async_playwright
assert __debug__ and os.getenv('NODE_ENV')=='test' and not os.getenv('DATABASE_URL') and socket.if_nameindex()==[(1,'lo')]
async def main():
 data=json.load(sys.stdin);url=data['url'];assert url.startswith('http://127.0.0.1:')
 async with async_playwright() as pw:
  browser=await pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disk-cache-size=1'])
  pages=[];errors=[]
  async def offline(p,value):
   await p.context.set_offline(value)
   reachable=await p.evaluate("""async()=>{try{window.reachable=(await fetch('/identity',{cache:'no-store'})).ok}catch(error){window.reachable=false}window.dispatchEvent(new Event(window.reachable?'online':'offline'));return window.reachable}""")
   assert reachable!=value
  async def cookie(p,i):await p.context.add_cookies([dict(name='lab',value=data['tokens'][i],url=url,httpOnly=True,sameSite='Strict')])
  async def check(p,text):
   try:await p.locator('[data-values="'+text+'"]').wait_for(timeout=11500)
   except Exception as exc:raise RuntimeError(str(pages.index(p))+' '+str(await p.evaluate('[window.probe,navigator.onLine,document.visibilityState,document.querySelector("section")?.dataset.values]'))+' '+str(errors)[:50]) from exc
   return int(await p.locator('dd').first.inner_text())
  try:
   for i in range(4):
    p=await browser.new_page(viewport={'width':390 if i%2 else 1280,'height':800});pages.append(p);p.on('pageerror',lambda e:errors.append(str(e)));await cookie(p,i);await p.goto(url);await offline(p,False)
   a,b,c,d=pages
   initial=await asyncio.gather(*(check(p,'1:0:500000' if p!=d else '1:0:200000') for p in pages));assert initial==[1,1,1,3],initial
   await c.locator('input').fill('مسودة غير مرسلة');await offline(c,True);await asyncio.sleep(2.4)
   start=time.monotonic();await asyncio.gather(a.locator('button').click(),b.locator('button').click())
   await asyncio.gather(*(p.wait_for_function('document.querySelector("output").textContent.length>0') for p in [a,b]))
   results=[await p.locator('output').inner_text() for p in [a,b]];assert results.count('accepted')==1 and 'transport' not in results,results
   assert await asyncio.gather(check(a,'0:1:510000'),check(b,'0:1:510000'))==[0,0];sync=round((time.monotonic()-start)*1000)
   assert await check(c,'1:0:500000')==1 and await check(d,'1:0:200000')==3
   start=time.monotonic();await offline(c,False);assert await check(c,'0:1:510000')==0;recover=round((time.monotonic()-start)*1000)
   assert await c.locator('input').input_value()=='مسودة غير مرسلة'
   assert await c.evaluate('expire()')==401;await cookie(c,3);await c.evaluate('change()');assert await check(c,'1:0:200000')==3 and await c.locator('input').input_value()==''
   assert not errors,errors
   print(json.dumps(dict(initial=initial,results=results,syncMs=sync,reconnectMs=recover,draftRetained=True,expiredHttp=401,storeSwitch=True,pageErrors=errors,chromium=browser.version)))
  finally:await browser.close()
asyncio.run(main())
