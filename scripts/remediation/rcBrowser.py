"""Actual Chromium; localhost-only complete application UI, no mocked responses."""
import asyncio,json,os,sys,socket,re,time
from pathlib import Path
from playwright.async_api import async_playwright
assert __debug__ and os.getenv('NODE_ENV')=='test' and socket.if_nameindex()==[(1,'lo')]
async def main():
 d=json.load(sys.stdin);origin=d['origin'];assert re.fullmatch(r'http://127\.0\.0\.1:\d+',origin)
 output=Path(d['output']);events=[];errors=[];requests=[];responses=[];denied=[]
 async with async_playwright() as pw:
  browser=await pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--disk-cache-size=1'])
  context=await browser.new_context(locale='ar-IQ',viewport={'width':1440,'height':960},service_workers='block')
  await context.add_cookies([dict(name='lab',value=d['token'],url=origin,httpOnly=True,sameSite='Strict')])
  async def local(route):
   if route.request.url.startswith(origin+'/'):await route.continue_()
   else:denied.append(route.request.url.split('?')[0]);await route.abort()
  await context.route('**/*',local)
  # Loopback-only Linux reports navigator offline despite real reachable localhost HTTP.
  # Environment signal only; no API/SQL response is mocked.
  await context.add_init_script("Object.defineProperty(Navigator.prototype, 'onLine', {get: () => true});")
  p=await context.new_page();p.on('pageerror',lambda e:errors.append(str(e)))
  p.on('request',lambda r:requests.append({'method':r.method,'path':r.url[len(origin):].split('?')[0]}) if '/api/trpc/' in r.url else None)
  p.on('response',lambda r:responses.append({'status':r.status,'path':r.url[len(origin):].split('?')[0]}) if '/api/trpc/' in r.url else None)
  async def capture(name):await p.screenshot(path=str(output/('browser26-'+name+'.png')),full_page=False)
  async def loaded(route):
   await p.goto(origin+route,wait_until='domcontentloaded',timeout=45000)
   await p.wait_for_function("document.body.innerText.length>150 && !document.querySelector('[data-launcher-route-pending]')",timeout=50000)
   await p.locator('main').wait_for(timeout=25000)
   events.append({'operation':'navigate','route':route,'transport':'UI','body':(await p.locator('main').inner_text())[:2500]})
  try:
   await loaded('/reports');await p.locator('.reports-hub-body:not([aria-busy=true])').wait_for(timeout=25000);await capture('01-reports')
   # Real report destination clicks, with server-produced table content.
   for label in ['المبيعات','المشتريات','المرتجعات','المخزن والجرد']:
    b=p.get_by_role('button',name=label,exact=True)
    if await b.count():
     await b.click();await p.locator('.reports-hub-body:not([aria-busy=true])').wait_for(timeout=25000);events.append({'operation':'click','name':label,'transport':'UI','renderedReport':(await p.locator('.reports-hub-body').inner_text())[:5000]})
   await capture('02-inventory-report')
   await loaded('/accounting');await p.get_by_text('صافي الربح',exact=True).first.wait_for();await p.get_by_text('310,000',exact=False).first.wait_for(timeout=25000);events.append({'assertion':'profit before expense 310000 visible','transport':'UI'});await capture('03-accounting-before')
   buttons=await p.get_by_role('button').all_text_contents();events.append({'accountingButtons':buttons})
   b=p.get_by_role('button',name=re.compile('إضافة مصروف|مصروف جديد'))
   if not await b.count():
    tab=p.get_by_role('button',name='المصروفات',exact=True)
    if await tab.count():await tab.click()
   b=p.get_by_role('button',name=re.compile('إضافة مصروف|مصروف جديد'))
   await b.first.click(timeout=10000);dialog=p.get_by_role('dialog');await dialog.wait_for()
   events.append({'expenseDialog':await dialog.inner_text(),'inputs':await dialog.locator('input,textarea').evaluate_all("els=>els.map(e=>({tag:e.tagName,type:e.type,id:e.id,placeholder:e.placeholder,label:e.getAttribute('aria-label')}))")})
   await capture('04-expense-form')
   # These IDs and labels are from the actual application form.
   await dialog.locator('#expense-description').fill('Browser synthetic expense')
   await dialog.locator('#expense-amount').fill('30000')
   await dialog.locator('#expense-date').fill(d['date'])
   await dialog.get_by_role('button',name='إضافة',exact=True).click()
   await dialog.wait_for(state='hidden',timeout=20000);events.append({'operation':'create expense 30000','transport':'UI click'})
   await loaded('/cash-register');await capture('05-cash-before-close')
   events.append({'cashButtons':await p.get_by_role('button').all_text_contents()})
   await p.get_by_role('button',name=re.compile('إغلاق القاصة|بدء عدّ الإغلاق')).first.click(timeout=10000)
   dialog=p.get_by_role('dialog',name='إغلاق القاصة',exact=True);await dialog.wait_for(timeout=10000)
   events.append({'cashDialog':await dialog.inner_text(),'inputs':await dialog.locator('input,textarea').evaluate_all("els=>els.map(e=>({tag:e.tagName,type:e.type,id:e.id,placeholder:e.placeholder,label:e.getAttribute('aria-label')}))")})
   await dialog.get_by_role('radio',name='إدخال المجموع').click()
   await dialog.locator('#close-total-iqd').fill(str(d['expectedClose']))
   await dialog.locator('#close-usd').fill('0')
   await dialog.get_by_role('checkbox').check()
   await capture('06-close-count')
   async with p.expect_response(lambda r:'/api/trpc/cashRegister.closeSession' in r.url and r.request.method=='POST',timeout=20000) as close_response:
    await dialog.get_by_role('button',name='تأكيد العدّ وإغلاق القاصة',exact=True).click()
   assert (await close_response.value).status==200
   await dialog.wait_for(state='hidden',timeout=20000)
   await p.get_by_test_id('cash-close-result').wait_for(timeout=20000)
   events.append({'closeResult':await p.get_by_test_id('cash-close-result').inner_text()})
   events.append({'operation':'close counted till','transport':'UI click','countedIQD':d['expectedClose']});await capture('07-closed-till')
   await loaded('/reports');await p.set_viewport_size({'width':390,'height':844});await capture('08-mobile-reports')
   events.append({'mobileWidth':390,'horizontalOverflow':await p.evaluate('document.documentElement.scrollWidth>innerWidth+2')})
   assert not errors,errors
   assert responses and all(r['status']<400 for r in responses),responses
   assert not events[-1]['horizontalOverflow'],events[-1]
   (output/'browser26-ui.json').write_text(json.dumps({'events':events,'errors':errors,'requests':requests,'responses':responses,'denied':denied},ensure_ascii=False,indent=2))
  except Exception:
   await capture('failure');(output/'browser26-ui-debug.json').write_text(json.dumps({'events':events,'errors':errors,'requests':requests,'responses':responses,'denied':denied,'navigatorOnline':await p.evaluate('navigator.onLine'),'body':(await p.locator('body').inner_text())[:18000]},ensure_ascii=False,indent=2));raise
  finally:await browser.close()
  print(json.dumps({'events':events,'pageErrors':errors,'httpRequests':requests,'httpResponses':responses,'externalBlocked':len(denied),'chromium':browser.version,'mockedHTTPResponses':0,'chromiumNetworkState':'navigator.onLine environmental override for loopback-only namespace; all HTTP/SQL real'},ensure_ascii=False))
asyncio.run(main())
