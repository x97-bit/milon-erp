from pathlib import Path
import json
from playwright.sync_api import sync_playwright
from tempfile import TemporaryDirectory
import subprocess
build=TemporaryDirectory()
root=Path(build.name)
subprocess.run(['node',str(Path(__file__).with_suffix('.mjs')),str(root/'browser.js')],cwd=Path(__file__).resolve().parents[2],check=True)
js=(root/'browser.js').read_text()
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--disable-background-networking','--disable-component-update','--no-first-run','--disk-cache-size=1048576'])
 context=browser.new_context(locale='ar-IQ',viewport={'width':390,'height':844},service_workers='block')
 def respond(route):
  if route.request.url=='http://127.0.0.1:9967/delivery':route.fulfill(status=200,content_type='text/html; charset=utf-8',body='<!DOCTYPE html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/lab.js"></script></html>')
  elif route.request.url=='http://127.0.0.1:9967/lab.js':route.fulfill(status=200,content_type='application/javascript',body=js)
  else:route.abort()
 context.route('**/*',respond);err=[]
 def page():
  p=context.new_page();p.on('pageerror',lambda e:err.append(str(e)));p.goto('http://127.0.0.1:9967/delivery');p.wait_for_function('window.loaded === true',timeout=6000);return p
 a,b=page(),page();a.evaluate('()=>{window.one=send();window.double=send()}');b.evaluate('()=>{window.two=send()}');a.get_by_text('تحقق من الإيصال',exact=True).wait_for(timeout=7000);a.close();b.close()
 c=page();c.get_by_text('تحقق من الإيصال',exact=True).click(timeout=7000);c.get_by_text('LAB-RECEIPT-0042',exact=False).wait_for(timeout=5000)
 trace=c.evaluate("JSON.parse(localStorage.getItem('trace'))");assert [z[0] for z in trace]==['delivery.recordSettlement','operations.status'],trace
 assert trace[0][1]==trace[1][1];assert c.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('xm:op:'))")==[]
 c.set_viewport_size({'width':1440,'height':960});c.reload();c.wait_for_function('window.loaded===true');assert c.get_by_role('status').count()==0
 assert not err,err
 print('PASS Chromium Playwright actual tRPC link + React, synthetic transport, 2 tabs, double click, reopen, status-only. 1 business mutation, 1 read, 0 resubmissions.');browser.close()
