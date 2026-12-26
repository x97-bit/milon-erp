from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright
import subprocess, json, time

BASE = 'http://127.0.0.1:9968'
with TemporaryDirectory(prefix='pos-remediation-') as folder:
 root=Path(folder)
 subprocess.run(['node',str(Path(__file__).with_suffix('.mjs')),str(root/'browser.js')],cwd=Path(__file__).resolve().parents[2],check=True)
 js=(root/'browser.js').read_text()
 errors=[]
 with sync_playwright() as pw:
  def context():
   c=pw.chromium.launch_persistent_context(str(root/'profile'),executable_path='/usr/bin/chromium',headless=True,viewport={'width':1280,'height':960},service_workers='block',args=['--disable-background-networking','--disable-component-update','--no-first-run','--disk-cache-size=1048576'])
   def respond(route):
    if route.request.url==BASE+'/new-sale':route.fulfill(status=200,content_type='text/html; charset=utf-8',body='<!DOCTYPE html><html lang="en"><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/lab.js"></script></html>')
    elif route.request.url==BASE+'/lab.js':route.fulfill(status=200,content_type='application/javascript',body=js)
    else:route.abort()
   c.route('**/*',respond)
   return c
  def page(c):
   p=c.new_page();p.on('pageerror',lambda e:errors.append(str(e)));p.goto(BASE+'/new-sale');p.locator('[data-testid=pos-screen]').wait_for(timeout=10000);return p
  def trace(p):return p.evaluate("JSON.parse(localStorage.getItem('labTrace')||'[]')")
  def writes(p):return [x for x in trace(p) if x['path']=='sales.create']
  def basket(p):
   p.locator('#pos-q').fill('6900001');p.locator('#pos-q').press('Enter');p.locator('[data-pos-row]').wait_for(timeout=6000)
  def pay(p):
   p.locator('[data-testid=pos-pay]').click()
   try:p.get_by_role('button',name='Confirm and save sale',exact=True).click(timeout=6000)
   except Exception:
    print('PAY DIAGNOSTIC',p.locator('body').inner_text()[-3500:],errors);raise
   p.locator('[data-testid=pos-pending-recovery]').wait_for(timeout=6000)
  def recover(p):
   p.get_by_role('button',name='Recover draft',exact=False).first.click(timeout=6000)
  c=context();p=page(c);basket(p)
  p.reload();p.locator('[data-pos-row]').wait_for(timeout=6000);assert len(writes(p))==0
  b=page(c);assert b.locator('[data-pos-row]').count()==0;assert b.get_by_role('button',name='Recover draft',exact=False).count()==0;b.close()
  p.evaluate("localStorage.setItem('labMode','unconfirmed')");pay(p)
  assert p.locator('[data-testid=pos-pending-recovery]').count()==1
  assert p.locator('[data-testid=pos-success-dialog]').count()==0
  # Explicit retry preserves the original UUID and is never an automatic outbox.
  p.evaluate("localStorage.removeItem('labMode')")
  p.get_by_role('button',name='Retry the saved attempt',exact=True).click()
  p.wait_for_function("JSON.parse(localStorage.getItem('labLedger')||'{}') && Object.keys(JSON.parse(localStorage.getItem('labLedger')||'{}')).length===1")
  assert len(writes(p))==2;assert writes(p)[0]['input']['requestId']==writes(p)[1]['input']['requestId']
  original=writes(p)[0]['input']['requestId']
  p.reload();p.locator('[data-testid=pos-pending-recovery]').wait_for(timeout=6000);assert len(writes(p))==2
  p.evaluate("localStorage.setItem('labMode','conflict')")
  p.get_by_role('button',name='Check sale receipt',exact=True).click()
  p.locator('[data-testid=pos-recovery-result]').filter(has_text='conflict').wait_for(timeout=6000)
  assert p.get_by_role('button',name='Retry the saved attempt',exact=True).is_disabled();assert len(writes(p))==2
  p.evaluate("localStorage.removeItem('labMode')")
  # Actual Chromium shutdown and reopening reuses a private persistent profile.
  c.close();time.sleep(46)
  c=context();p=page(c);recover(p);p.locator('[data-testid=pos-pending-recovery]').wait_for(timeout=6000)
  assert len(writes(p))==2
  p.get_by_role('button',name='Check sale receipt',exact=True).click()
  p.locator('[data-testid=pos-recovery-result]').filter(has_text='LAB-POS-0042').wait_for(timeout=6000)
  assert len(writes(p))==2;assert p.locator('[data-testid=pos-pending-recovery]').count()==0
  receipt_reads=[x for x in trace(p) if x['path']=='sales.receiptStatus'];assert all(x['input']['requestId']==original for x in receipt_reads)
  assert len(p.evaluate("Object.keys(JSON.parse(localStorage.getItem('labLedger')))") )==1
  basket(p);before=len(writes(p));c.set_offline(True)
  p.locator('[data-connection-lost]').wait_for(timeout=6000)
  assert p.locator('[data-offline-financial-policy]').inner_text().find('not confirmed sales')>=0
  assert p.locator('[data-testid=pos-screen]').count()==0
  c.set_offline(False);p.locator('[data-pos-row]').wait_for(timeout=6000);assert len(writes(p))==before
  p.evaluate("window.switchPrincipal('lab-B','other-user')")
  p.locator('[data-testid=pos-screen]').wait_for(timeout=6000);p.wait_for_function("sessionStorage.getItem('currentStoreId')==='lab-B'")
  assert p.locator('[data-pos-row]').count()==0;assert len(writes(p))==before
  p.evaluate("window.switchPrincipal('lab-A','lab-user')");p.wait_for_function("sessionStorage.getItem('currentStoreId')==='lab-A'")
  p.evaluate('()=>{window.op=window.sendOperation()}')
  p.get_by_role('button',name='تحقق من الإيصال',exact=True).wait_for(timeout=6000)
  p.evaluate("localStorage.setItem('labMode','hold')")
  p.get_by_role('button',name='تحقق من الإيصال',exact=True).click()
  p.wait_for_function("typeof window.releaseRead==='function'")
  p.evaluate("window.switchPrincipal('lab-B','other-user')");p.wait_for_function("sessionStorage.getItem('currentStoreId')==='lab-B'")
  p.evaluate('window.releaseRead()');p.wait_for_timeout(150)
  assert p.locator('[data-operation-recovery]').count()==0
  assert p.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('xm:op:')).length")==1
  p.evaluate("localStorage.removeItem('labMode');window.switchPrincipal('lab-A','lab-user')")
  p.get_by_role('button',name='تحقق من الإيصال',exact=True).wait_for(timeout=6000)
  p.get_by_role('button',name='تحقق من الإيصال',exact=True).click()
  p.get_by_text('LAB-OP-RECEIPT',exact=False).wait_for(timeout=6000)
  assert len([x for x in trace(p) if x['path']=='delivery.recordSettlement'])==1
  assert p.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('xm:op:')).length")==0
  assert not errors,errors
  before=len(writes(p));c.set_offline(True);p.reload();p.locator('[data-connection-lost]').wait_for(timeout=6000)
  assert p.locator('[data-testid=pos-screen]').count()==0;assert len(writes(p))==before
  c.set_offline(False);p.locator('[data-testid=pos-screen]').wait_for(timeout=6000);assert len(writes(p))==before
  print('PASS Chromium Playwright: real NewSale/StoreAccessBoundary/OperationRecovery + actual tRPC links; unsent refresh, two isolated tabs, unconfirmed result, stable explicit retry, receipt conflict, actual browser shutdown/reopen, status-only recovery, offline draft retained, no online posting, user/store switch, late reconciliation rejected. Synthetic ledger: 1 committed POS sale; 2 explicit same-ID writes; 1 generic mutation, no resubmissions.')
  c.close()
