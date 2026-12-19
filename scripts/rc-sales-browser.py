import mimetypes,json
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
from pathlib import Path
base=Path(__file__).resolve().parent
roots=[base.parent/'dist/public']
resp={'users.checkSubscription':{'actorId':'demo','storeId':'lab','audience':'owner','expiryOrigin':'paid','status':'active','storeName':'متجر الاختبار','endDate':None,'reason':None},'inventory.listAvailable':[],'settings.getStoreSettings':{'storeNumber':'101','storeNameArabic':'متجر الاختبار'},'customerDirectory.availability':{'enabled':True,'workflow':True},'sales.list':{'items':[],'pagination':{'page':1,'limit':50,'total':0,'totalPages':1},'summary':{'scope':'matching_invoices','amountBasis':'recorded_invoice_value','quantityBasis':'remaining_invoice_units','customerIdentityBasis':'linked_customer_profile_id','totalSales':51,'totalDinar':485000,'totalUSD':0,'uniqueCustomers':23,'uniqueSellers':2,'guestInvoiceCount':13,'unlinkedInvoiceCount':7,'totalDevicesSold':75}}}
item=dict(id="lab-line",name="Cable",priceDinar=100000,quantity=4,returnedQuantity=2,status="sold",productType="accessory",inventoryId="lab-inv")
sale=dict(id="lab-sale",invoiceNumber="SN9999",totalPriceDinar=360000,discountAmount=40000,items=[item],customerName="Lab",sellerName="Synthetic",saleDate="2026-12-18",status="posted",paymentMethod="cash",saleType="cash",createdAt="2026-12-18T12:00:00.000Z")
resp["sales.list"]["items"]=[sale];resp["sales.getById"]=sale;resp["returns.refundQuote"]=dict(maximumRefund=90000,maximumPayout=90000,currency="IQD")
blocked=[];errors=[];requests=set()
def route(r):
 u=urlparse(r.request.url);path=u.path
 if u.hostname=='fonts.googleapis.com' and r.request.method=='GET':return r.fulfill(body='',content_type='text/css')
 if u.hostname!='demo.test' or r.request.method!='GET':blocked.append((r.request.method,path[:80]));return r.abort()
 if path.startswith('/api/trpc/'):
  key=path.split('/')[-1];requests.add(key);return r.fulfill(json={'result':{'data':{'json':resp.get(key,None)}}})
 if path=='/sales':path='/index.html'
 for root in roots:
  f=(root/path.lstrip('/')).resolve()
  if f.is_relative_to(root) and f.is_file():return r.fulfill(path=str(f),content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')
 return r.abort()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-background-networking','--disable-dev-shm-usage','--disk-cache-size=1'])
 for locale in ['ar','en','ckb']:
  p=b.new_page(service_workers='block',viewport={'width':1366,'height':850},timezone_id='Asia/Baghdad',locale='ar-IQ');p.route('**/*',route);p.on('pageerror',lambda e:errors.append(str(e)[:150]));p.set_default_timeout(35000)
  p.add_init_script(f"localStorage.setItem('milon-workspace-locale','{locale}');")
  p.goto('https://demo.test/sales',wait_until='domcontentloaded');p.wait_for_timeout(1100)
  for w in (390,1366):
   p.set_viewport_size({'width':w,'height':850});p.wait_for_timeout(550)
   buttons=p.locator('button[aria-label$="SN9999"]:visible');buttons.first.wait_for();print(locale,w,buttons.evaluate_all('es=>es.map(e=>e.ariaLabel)'),errors,blocked,flush=True)
   assert buttons.count()>0
   assert {"ar":"تحديد", "en":"Select", "ckb":"دیاریکردنی"}[locale] in buttons.first.get_attribute("aria-label")
   assert buttons.first.evaluate('e=>getComputedStyle(e).direction') == ('ltr' if locale=='en' else 'rtl')
   buttons.locator('svg.lucide-rotate-ccw').first.locator('..').click();p.wait_for_timeout(450)
   modal=p.locator('[role=dialog]:visible').last;print(modal.inner_text()[:420], flush=True);print(modal.locator('input').evaluate_all('es=>es.map(e=>[e.id,e.max])'),flush=True)
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
   assert modal.evaluate('e=>e.scrollWidth<=e.clientWidth+1');assert p.locator('#sale-return-quantity').get_attribute('max')=='2';assert p.locator('#sale-refund-iqd').get_attribute('max')=='90000';p.keyboard.press('Escape');p.wait_for_timeout(350)
  p.close()
 b.close();print('errors',errors,'blocked',blocked);assert not errors and not blocked
