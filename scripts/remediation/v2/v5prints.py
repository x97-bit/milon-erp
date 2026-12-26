import csv,hashlib,io,json,os,subprocess,sys,tempfile
from playwright.sync_api import sync_playwright
assert __debug__ and 'DATABASE_URL' not in os.environ
payload=json.load(sys.stdin)
jsx='''
import React from 'react';import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {observable} from '@trpc/server/observable';
import {trpc} from './client/src/lib/trpc';
import Stock from './client/src/components/v2/stock';
import {PartyStatementExport} from './client/src/components/v2/v5partyDocuments';
const q=new QueryClient({defaultOptions:{queries:{retry:false}}});
const client=trpc.createClient({links:[()=>({op})=>observable(o=>{
 const d=window.fixture;
 const result=op.type==='query' && (op.path==='v2stock.list'?d.list:op.path==='v2stock.writeOffDocument'&&op.input.writeOffId===d.doc.id?d.doc:op.path==='v2party.statement'&&op.input.partyId===d.statement.party.id&&op.input.fullExport?d.statement:null);
 if(!result){window.denied.push(op.path);o.error(Error('unexpected query'));return;}
 o.next({result:{data:result}});o.complete();
})]});
createRoot(document.body.appendChild(document.createElement('div'))).render(<trpc.Provider client={client} queryClient={q}><QueryClientProvider client={q}><Stock/><PartyStatementExport partyId={window.fixture.statement.party.id} role='all'/></QueryClientProvider></trpc.Provider>);
'''
build="const es=require('esbuild');process.stdout.write(es.buildSync({stdin:{contents:require('fs').readFileSync(0,'utf8'),loader:'tsx',resolveDir:process.cwd()},tsconfig:'tsconfig.json',format:'iife',bundle:true,write:false,platform:'browser',minify:true,logLevel:'silent',define:{'process.env.NODE_ENV':'\"production\"'}}).outputFiles[0].text)"
bundle=subprocess.check_output(['node','-e',build],input=jsx,text=True)
def pdf(page,terms):
 b=page.pdf(format='A4',print_background=True);assert b.startswith(b'%PDF-')
 text=subprocess.check_output(['pdftotext','-','-'],input=b).decode();normalized=''.join(text.split())
 for t in terms:assert t in normalized,(t,normalized[:200])
 return dict(size=len(b),sha256=hashlib.sha256(b).hexdigest(),pages=text.count('\f'))
with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as tmp,sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-gpu','--disable-background-networking','--disk-cache-size=1'],env={**os.environ,'TMPDIR':tmp,'HOME':tmp})
 try:
  c=browser.new_context(service_workers='block',accept_downloads=True);c.route('**/*',lambda r:r.abort());p=c.new_page();p.set_default_timeout(7500);errors=[];p.on('pageerror',lambda e:errors.append(str(e)[:120]));p.evaluate('(d)=>{window.fixture=d;window.denied=[]}',payload);p.add_script_tag(content=bundle)
  p.get_by_role('checkbox').first.check();p.get_by_label('سند الشطب للطباعة').select_option(payload['doc']['id']);p.locator('article.stock-writeoff-print').wait_for();assert p.get_by_text('طباعة سند الشطب المؤكد',exact=True).is_enabled()
  stock=pdf(p,[payload['doc']['imei'],'200000']);d=payload['statement']
  with p.expect_download() as dl:p.get_by_text('تصدير كشف الطرف الكامل CSV',exact=True).click()
  data=dl.value.path().read_bytes();rows=list(csv.reader(io.StringIO(data.decode('utf-8-sig'))));start=next(i for i,r in enumerate(rows) if r[0]=='المصدر');assert len(rows)-start-1==len(d['items']);assert [r[1] for r in rows[start+1:]]==[str(r['sourceId']) for r in d['items']]
  with p.expect_popup() as win:p.get_by_text('طباعة كشف الطرف الكامل',exact=True).click()
  popup=win.value;popup.locator('table').wait_for(timeout=6500);statement=pdf(popup,['IQD','USD','80.15','100.25']);assert not errors and not p.evaluate('window.denied')
  print(json.dumps(dict(stock=stock,statement=statement,csvRows=len(d['items']),csvSHA256=hashlib.sha256(data).hexdigest(),errors=0)))
 finally:browser.close()
