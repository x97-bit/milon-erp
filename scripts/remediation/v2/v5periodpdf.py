"""Run from the source root with sanitized v5speed evidence on stdin, offline."""
import hashlib,json,os,subprocess,sys,tempfile,re
from playwright.sync_api import sync_playwright
assert __debug__ and 'DATABASE_URL' not in os.environ
bench=json.load(sys.stdin)
assert bench['moduleName']=='v5speed' and bench['result']['executed'] and len(bench['result']['exports'])==8
script='''import {v5Fixture,v5Report,V5_RANGES} from './scripts/remediation/v2/v5speed.mts';
import {buildCustomerStatement} from './server/customerStatement.ts';
import {buildSupplierStatement} from './server/supplierStatement.ts';
import {buildReportHtml} from './client/src/components/statements/reportExports.ts';
import {createHash} from 'node:crypto';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const b=JSON.parse(readFileSync(0,'utf8')),f=v5Fixture(b.storeA,b.result.config.count);
for(const {name,...period} of V5_RANGES) for(const role of ['customer','supplier']){
 const original=b.result.exports.find(x=>x.role===role&&x.range===name);
 const statement=role==='customer'?buildCustomerStatement({...f.customerInput,...period}):buildSupplierStatement({...f.supplierInput,...period,opening:f.opening});
 const html=buildReportHtml(v5Report(statement,role,period),'en');
 assert.equal(createHash('sha256').update(JSON.stringify(html)).digest('hex'),original.printHtmlDigest);
 console.log(JSON.stringify({html,name,role,rows:original.rows,digest:original.printHtmlDigest}));
}'''
source={'storeA':bench['storeA'],'result':{k:bench['result'][k] for k in ['config','exports']}}
raw=subprocess.check_output(['node','--import','tsx','--input-type=module','-e',script],input=json.dumps(source),text=True)
records=[json.loads(r) for r in raw.splitlines() if r.startswith('{"html":')];assert len(records)==8
results=[]
with tempfile.TemporaryDirectory(dir='/dev/shm') as home,sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disk-cache-size=1'],env={'HOME':home,'PATH':os.environ['PATH'],'TMPDIR':home,'LANG':'C.UTF-8'})
 try:
  context=browser.new_context(service_workers='block',java_script_enabled=False);context.route('**/*',lambda r:r.abort());page=context.new_page()
  for rec in records:
   page.set_content(rec['html']);table=page.locator('table').last;rows=table.locator('tbody tr').count();assert rows==rec['rows']
   pdf=page.pdf(prefer_css_page_size=True,print_background=True);assert pdf.startswith(b'%PDF-')
   text=subprocess.check_output(['pdftotext','-raw','-','-'],input=pdf).decode();assert text.count('\f')>1
   assert 'Synthetic '+rec['role']+' statement' in text and 'IQD' in text and 'USD' in text
   # Each source movement has one business date. Compare the entire ordered sequence, not just the first page.
   dates=table.locator('tbody tr td:first-child').all_text_contents();assert len(dates)==rows and all(len(x)>=8 for x in dates)
   idx=0
   for date in dates:
    found=text.find(date,idx);assert found>=0,(rec['name'],rec['role'],date,text[:180]);idx=found+len(date)
   results.append(dict(range=rec['name'],role=rec['role'],htmlDigest=rec['digest'],pages=text.count('\f'),bytes=len(pdf),sha256=hashlib.sha256(pdf).hexdigest(),orderedDatesRead=rows))
 finally:browser.close()
print(json.dumps(results))
