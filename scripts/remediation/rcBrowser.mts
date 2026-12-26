import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import superjson from 'superjson';
import {build as bundleModule} from 'esbuild';
import {readFileSync,writeFileSync,realpathSync,mkdirSync,statSync,readdirSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import net from 'node:net';
let D='';
const evidence:any={id:'browser26',rerun:'cd /home/ubuntu/xm-repair24/rc25; bash sql browser26final01 custom node --import tsx scripts/remediation/rcBrowser.mts (use a fresh browser26 label each time)',codePaths:['scripts/remediation/rcBrowser.mts','scripts/remediation/rcBrowser.py'],started:new Date().toISOString(),method:'Actual complete React frontend via local Vite, actual appRouter HTTP tRPC and isolated MySQL 8.0.46; synthetic HTTP auth context, not login acceptance',http:[],ui:[],assertions:[],issues:[],limitations:['Synthetic authenticated context only; login screen not tested','Chromium navigator.onLine forced true because Linux loopback-only namespace reports offline; HTTP and SQL responses never mocked','No external requests or production data','Business transactions via Playwright Chromium page.fetch on the actual app; only named UI interactions use form clicks','Mixed payment in this cycle is maintenance cash plus credit; see separate electronic split SQL evidence']};
const save=()=>D&&writeFileSync(D+'/summary.json',JSON.stringify(evidence,null,2)+'\n');
let pool:any,conn:any,vite:any,server:any,browser:any;
try{
 assert.equal(process.env.NODE_ENV,'test');assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
 const folder=process.env.XM_DISPOSABLE_LAB!;assert.match(folder,/\/rc25\/db-[a-z0-9_-]{8}$/);assert.equal(realpathSync(folder),folder);
 const marker=JSON.parse(readFileSync(folder+'/scope','utf8'));
 const url=process.env.DATABASE_URL!;assert.match(url,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);assert.equal(new URL(url).pathname.slice(1),marker.source);
 D='/home/ubuntu/xm-repair24/rc25/browser26/'+marker.source;mkdirSync(D,{recursive:false});
 evidence.sourceRevision=process.env.XM_ACCEPTANCE_REVISION;evidence.source=marker.source;
 // Socket safety is independent of the private network namespace; HMR is loopback-only.
 const connect=net.Socket.prototype.connect;net.Socket.prototype.connect=function(...args:any[]){const a=Array.isArray(args[0])?args[0]:args;const o=typeof a[0]==='object'?a[0]:{port:a[0],host:a[1]};assert.ok(o.path===folder+'/hints.sock'||['127.0.0.1','localhost','::1'].includes(o.host),'nonlocal socket refused');return connect.apply(this,args as any)} as any;
 Object.assign(process.env,{MILON_CUSTOMER_DIRECTORY_ENABLED:'1',MILON_CUSTOMER_DIRECTORY_DEGRADED:'0',MILON_CUSTOMER_WORKFLOW_ENABLED:'1',MILON_UNIFIED_PARTIES:'1',MILON_PARTY_FINANCE:'1',JWT_SECRET:randomBytes(48).toString('hex'),REDIS_URL:folder+'/hints.sock'});
 // D/sql owns Redis; never start another server on its socket.
 assert.ok(statSync(folder+'/hints.sock').isSocket());evidence.redis='wrapper-owned private Unix socket';
 conn=await mysql.createConnection({uri:url,timezone:'Z'});
 const [[identity]]=await conn.query('SELECT @@datadir d,VERSION() v,@@server_uuid u');assert.equal(identity.d,folder+'/data/');assert.ok(typeof identity.u==='string'&&identity.u.length>20);assert.ok(identity.v.startsWith('8.0.46'));evidence.engine=identity.v;
 const {db,pool:p,schema:s}=await import('../../server/db.ts');pool=p;
 const {businessDate}=await import('../../shared/businessDate.ts');const date=businessDate();evidence.date=date;
 const {credentialVersion}=await import('../../server/auth.ts');const store='browser-'+randomBytes(4).toString('hex'),user='lab-'+store,password=randomBytes(32).toString('hex');
 evidence.phase='synthetic fixture';save();
 await db.insert(s.stores).values({id:store,name:'Synthetic Browser Lab',slug:store,ownerOpenId:user,isActive:true});await db.insert(s.subscriptions).values({id:'sub-'+store,storeId:store,plan:'pro',status:'active',endDate:new Date('2031-01-01T00:00:00Z')});await db.insert(s.users).values({storeId:store,openId:user,name:'Synthetic owner',displayName:'Synthetic owner',username:'browser-lab',password,role:'store_admin',isActive:true,storeName:'Synthetic Browser Lab'});
 process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[store]:['bank','ledger','preturn','advances','stock','party','freight']});
 const actor={storeId:store,role:'store_admin',userId:user,name:'Synthetic owner',credentialVersion:credentialVersion(password),sessionId:randomUUID(),sessionIssuedAt:Date.now()};
 const {appRouter}=await import('../../server/routers.ts');const {nodeHTTPRequestHandler}=await import('@trpc/server/adapters/node-http');const {createServer}=await import('node:http');
 const {createServer:createVite}=await import('vite');
 const contractPath=path.resolve('electron/contract.cjs');const contractBundle=await bundleModule({entryPoints:[contractPath],bundle:true,write:false,format:'esm',platform:'browser'});
 const localContract={name:'browser26-real-contract-cjs',enforce:'pre' as const,load(id:string){if(id.split('?')[0]===contractPath)return contractBundle.outputFiles[0].text;}};
 evidence.frontend='Full source React served by Vite; actual electron/contract.cjs bundled to ESM with esbuild; real loopback-only HMR websocket, no mocked responses';save();
 vite=await createVite({mode:'production',configFile:false,root:path.resolve('client'),envDir:folder,cacheDir:folder+'/vite-cache',plugins:[localContract,react(),tailwind()],resolve:{alias:{'@':path.resolve('client/src'),'@shared':path.resolve('shared'),'@assets':path.resolve('attached_assets')}},server:{middlewareMode:true,hmr:{host:'127.0.0.1',port:24678},watch:null,allowedHosts:['127.0.0.1']},optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','@tanstack/react-query','@trpc/client','@trpc/react-query','wouter','superjson','../electron/contract.cjs']}});
 const token=randomUUID();server=createServer((req,res)=>{const parsed=new URL(req.url!,'http://127.0.0.1');if(parsed.pathname.startsWith('/api/trpc/')){if(req.headers.cookie!=='lab='+token){res.writeHead(401);res.end();return}return nodeHTTPRequestHandler({req,res,router:appRouter,path:parsed.pathname.slice(10),createContext:()=>({req:Object.assign(req,{get:(k:string)=>req.headers[k.toLowerCase()]}),res,user:actor}) as any,onError:({path,error})=>console.error('HTTP_ERROR',path,error.code,error.message,JSON.stringify({cause:(error.cause as any)?.cause?.message??(error.cause as any)?.message,sqlCode:(error.cause as any)?.cause?.code}))});}vite.middlewares(req,res,()=>{res.writeHead(404);res.end()})});server.listen(0,'127.0.0.1');await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
 // Reuse the already installed Playwright runtime. The real browser performs all HTTP requests.
 const driver=execFileSync('python3',['-B','-c','import playwright,pathlib;print(pathlib.Path(playwright.__file__).parent/"driver/package/index.mjs")'],{encoding:'utf8'}).trim();
 const {chromium}=await import(driver);browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-background-networking','--disable-gpu','--disable-component-update','--no-first-run']});
 const context=await browser.newContext({locale:'ar-IQ',serviceWorkers:'block'});await context.addCookies([{name:'lab',value:token,url:origin,httpOnly:true,sameSite:'Strict'}]);
 await context.route('**/*',(route:any)=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 await context.addInitScript("Object.defineProperty(Navigator.prototype,'onLine',{get:()=>true});");
 const page=await context.newPage(),observed:any[]=[],errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message));
 page.on('response',(resp:any)=>{if(resp.url().startsWith(origin+'/api/trpc/'))observed.push([resp.request().method(),new URL(resp.url()).pathname,resp.status()])});
 evidence.browserTransport={version:browser.version(),observed,errors,fetchCount:0};
 await page.goto(origin+'/reports',{waitUntil:'domcontentloaded'});
 try{await page.locator('.reports-hub-body:not([aria-busy=true])').waitFor({timeout:60000})}catch(e){evidence.screen=(await page.locator('body').innerText()).slice(0,1000);throw e;}
 const appFetch=async(url:string|URL|Request,init?:RequestInit)=>{
   const endpoint=String(url);assert.ok(endpoint.startsWith(origin+'/api/trpc/'));
   const res=await page.evaluate(async({endpoint,method,headers,body}:any)=>{const r=await fetch(endpoint,{method,headers,body,credentials:'same-origin'});return {text:await r.text(),status:r.status,type:r.headers.get('content-type')}},{endpoint,method:init?.method,headers:Object.fromEntries(new Headers(init?.headers)),body:init?.body});
   evidence.browserTransport.fetchCount++;return new Response(res.text,{status:res.status,headers:{'content-type':res.type}});
 };
 const {createTRPCClient,httpLink}=await import('@trpc/client');const api:any=createTRPCClient({links:[httpLink({url:origin+'/api/trpc',transformer:superjson,fetch:appFetch})]});
 const rpc=async(name:string,input?:any)=>{const parts=name.split('.'),m=parts.at(-1)!;const method=parts.reduce((o,k)=>o[k],api);const type=name.endsWith('.create')||['openSession','createCompany','simpleReceive','simpleStart','simpleComplete','deliver','recordTechnicianObligation','settleTechnician','recordPayment','reverse','createAdvance'].includes(m)?'mutate':'query';const result=await method[type](input);evidence.http.push({name,type,status:'passed'});save();return result};
 const mutate=async(name:string,input:any)=>{const method=name.split('.').reduce((o,k)=>o[k],api);const result=await method.mutate(input);evidence.http.push({name,type:'mutate',status:'passed'});save();return result};
 const check=(label:string,a:any,b:any)=>{assert.deepEqual(a,b,label);evidence.assertions.push({label,actual:a,expected:b});save()};
 evidence.phase='HTTP business cycle';save();
 await mutate('cashRegister.openSession',{requestId:randomUUID(),openingBalanceIQD:1000000});
 const supplier=await mutate('suppliers.create',{name:'Browser synthetic supplier',preferredCurrency:'IQD'});
 const customer=await mutate('customerDirectory.create',{name:'Browser synthetic customer',scope:'sale',requestId:randomUUID()});
 const repairCustomer=await mutate('customerDirectory.create',{name:'Browser synthetic repair',scope:'maintenance',requestId:randomUUID()});
 const carrier=await mutate('delivery.createCompany',{name:'Browser synthetic carrier'});
 const phones:any[]=[];for(let i=0;i<6;i++)phones.push(await mutate('supplierPurchases.create',{requestId:randomUUID(),supplierId:supplier.id,purchaseDate:date,productType:'phone',name:'Browser Phone '+i,model:'LabPhone',imei:'99123456789000'+i,quantity:1,purchaseCurrency:'IQD',priceOriginal:200000,salePriceDinar:250000,destination:'inventory',payment:{method:'credit'}}));
 const accessory=await mutate('supplierPurchases.create',{requestId:randomUUID(),supplierId:supplier.id,purchaseDate:date,productType:'accessory',name:'Browser Cable',quantity:20,purchaseCurrency:'IQD',priceOriginal:10000,salePriceDinar:15000,destination:'inventory',payment:{method:'credit'}});
 const part=await mutate('supplierPurchases.create',{requestId:randomUUID(),supplierId:supplier.id,purchaseDate:date,productType:'spare_part',name:'Browser Spare',quantity:3,purchaseCurrency:'IQD',priceOriginal:20000,destination:'inventory',payment:{method:'credit'}});
 await mutate('supplierPayments.create',{requestId:randomUUID(),supplierId:supplier.id,paymentDate:date,paymentCurrency:'IQD',amountOriginal:200000,paymentMethod:'cash'});
 const base=()=>({sellerName:'Synthetic owner',customerName:'Synthetic guest',saleDate:date,paymentMethod:'cash',requestId:randomUUID(),guest:true});
 const item=(i:number,priceDinar:number)=>({inventoryId:phones[i].inventoryId,productType:'phone',name:'Browser Phone '+i,quantity:1,priceDinar});
 await mutate('sales.create',{...base(),saleType:'cash',items:[item(0,250000)]});
 let balance=await rpc('customerView.balance',{id:customer.id});const credit=await mutate('sales.create',{...base(),guest:false,customerName:'Browser synthetic customer',customerProfileId:customer.id,customerBalanceVersion:balance.version,saleType:'credit',items:[item(1,260000)]});
 balance=await rpc('customerView.balance',{id:customer.id});await mutate('sales.create',{...base(),guest:false,customerName:'Browser synthetic customer',customerProfileId:customer.id,customerBalanceVersion:balance.version,saleType:'installment',installmentMonths:4,installmentDownPayment:70000,items:[item(2,270000)]});
 const accSale=await mutate('sales.create',{...base(),saleType:'cash',items:[{inventoryId:accessory.inventoryId,productType:'accessory',name:'Browser Cable',quantity:2,priceDinar:15000}]});
 const detail=await rpc('sales.getById',credit.id);assert.ok(detail.linkedDebtId);check('credit response retains saved debt identity',credit.linkedDebtId,detail.linkedDebtId);await mutate('debts.recordPayment',{requestId:randomUUID(),debtId:detail.linkedDebtId,customerProfileId:customer.id,amount:100000,paymentDate:date,paymentMethod:'cash'});
 const party=await mutate('partyDirectory.create',{kind:'person',name:'Browser Advance Customer',phone:'',category:'customer',requestId:randomUUID()});
 await mutate('v2party.createAdvance',{requestId:randomUUID(),partyId:party.id,optedIn:true,direction:'in',currency:'IQD',amount:'40000',effectiveDate:date,reason:'Synthetic customer advance',approved:true});
 const intake=await mutate('externalMaintenance.simpleReceive',{clientRequestId:randomUUID(),customerProfileId:repairCustomer.id,customerName:'Browser synthetic repair',deviceModel:'Browser LabRepair',issueDescription:'Synthetic repair',privacyAcknowledged:true,pricing:{partSource:'inventory',inventoryId:part.inventoryId,quantity:1,partCharge:20000,laborCharge:55000,actualLaborCost:15000}});const repairId=intake.record.id;
 await mutate('externalMaintenance.simpleStart',{id:repairId});await mutate('externalMaintenance.simpleComplete',{id:repairId,requestId:randomUUID()});
 await mutate('externalMaintenance.deliver',{id:repairId,requestId:randomUUID(),paymentMethod:'credit',allocations:[{paymentMethod:'cash',amountIqd:25000}]});
 await mutate('externalMaintenance.recordTechnicianObligation',{id:repairId,requestId:randomUUID(),technicianKind:'external',beneficiaryId:'LAB-TECH',beneficiaryName:'Synthetic Technician',costTreatment:'independent',effectiveDate:date});await mutate('externalMaintenance.settleTechnician',{id:repairId,requestId:randomUUID(),amountIqd:15000,paymentMethod:'cash',effectiveDate:date});
 await mutate('sales.create',{...base(),customerName:'Synthetic delivery',saleType:'delivery',deliveryCompanyId:carrier.id,items:[item(3,280000)]});
 const accDetail=await rpc('sales.getById',accSale.id);const before=await rpc('cashRegister.activeSession');const returned=await mutate('returns.create',{requestId:randomUUID(),saleId:accSale.id,saleItemId:accDetail.items[0].id,returnDate:date,quantity:1,refundAmountDinar:15000,reason:'Synthetic partial quantity return'});check('partial refund cash delta',Number((await rpc('cashRegister.activeSession')).expectedIQD),Number(before.expectedIQD)-15000);await mutate('returns.reverse',{requestId:randomUUID(),id:returned.id,reversalDate:date,reason:'Synthetic confirmed refund recovered',confirmRefundRecovered:true});check('refund reversal cash restored',Number((await rpc('cashRegister.activeSession')).expectedIQD),Number(before.expectedIQD));
 const [[preTill]]=await conn.query('SELECT status,opening_balance_iqd FROM cash_register_sessions WHERE store_id=?',[store]);check('SQL open till before UI',preTill.status,'open');
 const [[preCash]]=await conn.query('SELECT COALESCE(SUM(IF(direction="in",amount_iqd,-amount_iqd)),0) amount FROM cash_register_transactions WHERE store_id=?',[store]);check('SQL cash flow before UI expense',Number(preCash.amount),300000);
 const [[preSupplier]]=await conn.query('SELECT balance_iqd b FROM suppliers WHERE id=?',[supplier.id]);check('SQL supplier payable before UI',Number(preSupplier.b),1260000);
 const [[preDebt]]=await conn.query('SELECT SUM(remaining_amount) b FROM debts WHERE store_id=?',[store]);check('SQL debt receivable before UI',Number(preDebt.b),210000);
 evidence.phase='Playwright UI';save();
 const ui=spawn('python3',['-B','scripts/remediation/rcBrowser.py'],{env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,NODE_ENV:'test',PYTHONDONTWRITEBYTECODE:'1'},stdio:['pipe','pipe','pipe'],timeout:180000});let out='',err='';ui.stdout.on('data',d=>out+=d);ui.stderr.on('data',d=>err+=d);ui.stdin.end(JSON.stringify({origin,token,date,expectedClose:1270000,output:D}));const [exit]=await once(ui,'exit');evidence.uiOutput=out.slice(-12000);if(exit!==0){evidence.issues.push('UI failed: '+err.slice(-3500));save();throw Error('UI run failed '+err.slice(-900))}evidence.ui=JSON.parse(out);
 evidence.phase='SQL and report reconciliation';save();
 const daily=await rpc('accounting.reports.daily',{date});const pnl=await rpc('accounting.profitAndLoss',{dateFrom:date,dateTo:date});const stock=await rpc('reports.stock',{startDate:date,endDate:date});const cash=await rpc('cashRegister.dailySummary',{date});evidence.reports={daily,pnl,stock,cash};save();
 check('daily net profit',daily.profit.net,280000);check('P&L net profit',pnl.netProfit,280000);check('stock report book value',stock.summary.inventoryBookValueIQD,620000);
 const [[closed]]=await conn.query('SELECT status,expected_balance_iqd,closing_balance_iqd,difference_iqd FROM cash_register_sessions WHERE store_id=?',[store]);check('UI till close status',closed.status,'closed');check('UI counted close',closed.closing_balance_iqd,1270000);check('UI expected close',closed.expected_balance_iqd,1270000);check('UI till difference',closed.difference_iqd,0);
 const [cashRows]=await conn.query('SELECT COALESCE(SUM(IF(direction="in",amount_iqd,-amount_iqd)),0) amount FROM cash_register_transactions WHERE store_id=?',[store]);check('cash net flow excluding opening',Number(cashRows[0].amount),270000);
 const [inventory]=await conn.query('SELECT product_type,quantity,total_cost_dinar FROM inventory WHERE store_id=? AND status="in_stock"',[store]);check('remaining stock valuation',inventory.reduce((a:any,x:any)=>a+Number(x.quantity)*Number(x.total_cost_dinar),0),620000);
 const [[supplierRow]]=await conn.query('SELECT balance_iqd b FROM suppliers WHERE id=?',[supplier.id]);check('supplier remaining payable',Number(supplierRow.b),1260000);
 const [[deliveryRow]]=await conn.query('SELECT pending_balance_dinar b FROM delivery_companies WHERE id=?',[carrier.id]);check('carrier receivable',Number(deliveryRow.b),280000);
 const [[installmentRow]]=await conn.query('SELECT SUM(remaining_amount) b FROM installments WHERE store_id=?',[store]);check('installment receivable',Number(installmentRow.b),200000);
 const [[debtRow]]=await conn.query('SELECT SUM(remaining_amount) b FROM debts WHERE store_id=?',[store]);check('credit and maintenance receivable',Number(debtRow.b),210000);
 // Schema-only clone into wrapper-owned new target: no migration seed rows, no DELETE/TRUNCATE.
 // Source wrapper adds reviewed CREATE-only extensions; reproduce them on its empty restore target.
 const targetUrl=process.env.BACKUP_RESTORE_DRILL_DATABASE_URL!;assert.equal(new URL(targetUrl).pathname.slice(1),marker.target);assert.notEqual(marker.source,marker.target);
 const targetDDL=await mysql.createConnection({uri:targetUrl,timezone:'Z'});try{
  const [[targetIdentity]]=await targetDDL.query('SELECT @@datadir d,@@server_uuid u');assert.equal(targetIdentity.d,identity.d);assert.equal(targetIdentity.u,identity.u);
  const [existingTargetTables]=await targetDDL.query('SHOW TABLES');assert.equal(existingTargetTables.length,0,'restore target starts with no tables');
  const [sourceTables]=await conn.query('SHOW TABLES');await targetDDL.query('SET FOREIGN_KEY_CHECKS=0');
  for(const row of sourceTables){const name=Object.values(row)[0] as string;assert.match(name,/^[a-zA-Z0-9_]+$/);const [[ddl]]=await conn.query('SHOW CREATE TABLE `'+name+'`');const create=ddl['Create Table'];assert.match(create,/^CREATE TABLE /);await targetDDL.query(create);}
  await targetDDL.query('SET FOREIGN_KEY_CHECKS=1');evidence.restoreTargetSchema='Exact SHOW CREATE TABLE schema-only copy of current isolated source; no data or migration seeds copied, no deletion';
  const manifest=readFileSync('scripts/v4schema-manifest.mjs','utf8');let extensions=0;
  for(const file of readdirSync('deploy/compatibility').sort()){
   if(!/^rem24_(?!operation_receipts)[a-z]+\.sql$|^rem25[a-z]+\.sql$/.test(file))continue;
   const raw=readFileSync('deploy/compatibility/'+file,'utf8');assert.ok(manifest.includes('"'+file+'", "'+createHash('sha256').update(raw).digest('hex')+'"'),'approved extension '+file);
   for(const statement of raw.replace(/^\s*--.*$/gm,'').split(';')){
    if(!statement.trim())continue;assert.match(statement.trim(),/^CREATE TABLE IF NOT EXISTS `?xm_\w+`?\s*\(/i);assert.ok(!/\b(DROP|TRUNCATE|DELETE FROM|ALTER TABLE)\b/i.test(statement));await targetDDL.query(statement);extensions++;
   }
  }check('restore target approved CREATE-only extensions',extensions,44);
 }finally{await targetDDL.end()}
 const backup=await import('../../server/scheduledBackup.ts');const snapshot=await backup.collectConsistentBackupSnapshot();const sealed=backup.sealVerifiedSnapshot(snapshot);const restore=await backup.runFullRestoreDrill(sealed,{emptyOnly:true});check('restore status',restore.status,'passed');evidence.backup={tables:Object.keys(snapshot).length,rows:Object.values(snapshot).reduce((n:any,t:any)=>n+t.count,0),bytes:Buffer.byteLength(sealed),restore};
 const target=await mysql.createConnection({uri:process.env.BACKUP_RESTORE_DRILL_DATABASE_URL,timezone:'Z'});try{const [tables]=await conn.query('SHOW TABLES');let compared=0,total=0;for(const row of tables){const name=Object.values(row)[0] as string;if(name==='__drizzle_migrations')continue;assert.match(name,/^[a-zA-Z0-9_]+$/);const [a]=await conn.query('SELECT * FROM `'+name+'`');const [b]=await target.query('SELECT * FROM `'+name+'`');const canonical=(rows:any[])=>rows.map(x=>JSON.stringify(x)).sort();assert.deepEqual(canonical(b),canonical(a),'restore table '+name);compared++;total+=a.length}evidence.backup.excludedDeploymentMetadata=['__drizzle_migrations'];evidence.backup.comparedAllBusinessPhysicalTables=compared;evidence.backup.comparedRows=total;evidence.backup.allRowsEqual=true;}finally{await target.end()}
 check('Chromium calls vs logged RPCs',evidence.browserTransport.fetchCount,evidence.http.length);assert.ok(observed.length>=evidence.http.length);assert.ok(observed.every((r:any)=>r[2]===200));assert.deepEqual(errors,[]);
 evidence.phase='complete';evidence.complete=true;evidence.status='نجحت الدورة عبر المتصفح وHTTP وSQL، والسلفة عبر v2party';save();console.log('BROWSER_RESULT '+JSON.stringify({complete:true,ui:evidence.ui,assertions:evidence.assertions.length,backup:evidence.backup}));
}catch(e:any){evidence.complete=false;evidence.status='غير مكتمل: يوجد توقف موثق يجب معالجته';evidence.error={message:e.message,stack:e.stack?.split('\n').slice(0,8)};save();console.error('BROWSER_FAILED',e.message);process.exitCode=1}finally{if(browser)await browser.close();if(vite)await vite.close();if(server){server.closeAllConnections();server.close()}if(pool)await pool.end();if(conn)await conn.end();await (await import('../../server/infrastructure/redis.ts')).closeRedis();}

setTimeout(()=>process.exit(process.exitCode||0),500);
