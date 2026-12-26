import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync,readlinkSync,statSync} from 'node:fs';
import {networkInterfaces} from 'node:os';
import {v2stockRouter} from '../../../server/v2stockRouter.ts';
import {accessoriesRouter} from '../../../server/accessoriesRouter.ts';
import {inventoryRouter} from '../../../server/inventoryRouter.ts';
import {cashRegisterRouter} from '../../../server/cashRegisterRouter.ts';
import {salesRouter} from '../../../server/salesRouter.ts';
import {returnsRouter} from '../../../server/returnsRouter.ts';

// Inject only in a dedicated one-process lab. The independent observer is never wrapped.
export async function exercise({pool,rows,storeA}:any,writer:string,action:()=>Promise<any>,inventory:RegExp,financial:boolean){
  assert.equal(process.env.NODE_ENV,'test');
  const folder=process.env.XM_DISPOSABLE_LAB!;
  if (/^\/home\/ubuntu\/xm-repair24\/rc25\/db-[a-z0-9_-]{8}$/.test(folder)) {
    assert.equal(realpathSync(folder),folder);
    assert.equal(statSync(folder).mode&0o077,0);
    assert.equal(statSync(folder).uid,process.getuid!());
    assert.deepEqual(Object.keys(networkInterfaces()),['lo']);
    const scope=JSON.parse(readFileSync(folder+'/scope','utf8'));
    assert.match(scope.hostNet,/^net:\[\d+\]$/);
    assert.equal(readlinkSync('/proc/self/ns/net'),scope.labNet);
    assert.notEqual(scope.hostNet,scope.labNet);
    assert.equal(scope.pid,Number(readFileSync(folder+'/lab.pid','utf8')));
    assert.match(scope.source,/^milon_ac[a-f0-9]{12}_test$/);
    const [server]=await rows('SELECT @@datadir AS dir,@@server_uuid AS uuid,DATABASE() AS db,@@log_bin AS binlog');
    assert.deepEqual([server.dir,server.uuid,server.db,server.binlog],[folder+'/data/',scope.uuid,scope.source,0]);
  } else assert.match(folder,/\/v6\/compat-[a-z0-9_-]{8}$/);
  const tables=['accessories_inventory','inventory','inventory_movements','xm_inventory_ledger','xm_v2_stock_events','xm_v2_stock_links','xm_accessory_reconciliations','suppliers','sales','sale_items','returns','cash_register_transactions','journal_entries','journal_sequences','xm_operation_receipts','xm_v2_preturn_documents','xm_v2_preturn_lines','xm_v2_preturn_entries','xm_v2_preturn_credits','xm_v2_bank_movements','xm_v2_bank_operations'];
  async function capture(){const digest=createHash('sha256');for(const name of tables){const records=await rows(`SELECT * FROM \`${name}\` WHERE store_id=?`,[storeA]);digest.update(JSON.stringify([name,records.map((r:any)=>JSON.stringify(r)).sort()]));}return digest.digest('hex');}
  const initial=await capture(),passed=[];
  const guards:[string,RegExp][]=[['inventory',inventory],['ledger',/^insert into `xm_inventory_ledger`/i]];
  if(financial)guards.push(['financial',/^insert into `journal_entries`/i]);
  guards.push(['commit',/^commit\b/i]);
  for(const [name,pattern] of guards)for(const when of name==='commit'?['before']:['before','after']){
    const checkout=pool.getConnection,undo:(()=>void)[]=[];let fired=false,transaction=false,rollback=false;
    pool.getConnection=async function(){const cn=await checkout.call(pool),query=cn.query;undo.push(()=>cn.query=query);
      cn.query=async function(...args:any[]){const sql=String(args[0]?.sql??args[0]).trim();if(/^(begin|start transaction)/i.test(sql))transaction=true;if(/^rollback/i.test(sql))rollback=true;
        const matches=transaction&&!fired&&pattern.test(sql);
        if(matches&&when==='before'){fired=true;throw Error('controlled V6 boundary before '+name);}
        const res=await query.apply(cn,args);
        if(matches&&when==='after'){fired=true;throw Error('controlled V6 boundary after '+name);}return res;
      };return cn;};
    try{await assert.rejects(action());}finally{pool.getConnection=checkout;undo.reverse().forEach(f=>f());}
    assert.ok(fired&&rollback,`${writer}:${when}:${name}: missing injection or transaction rollback`);
    assert.equal(await capture(),initial,`${writer}:${when}:${name}: persistent row mismatch`);passed.push(`${when}:${name}`);
  }
  return {writer,passed,tables:tables.length,unchanged:true};
}
export default async function run(input:any){
  const {ctx,storeA,date,key,rows}=input;process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['stock']});
  const stock=v2stockRouter.createCaller(ctx()),legacy=accessoriesRouter.createCaller(ctx()),inv=inventoryRouter.createCaller(ctx()),cash=cashRegisterRouter.createCaller(ctx()),sales=salesRouter.createCaller(ctx()),returns=returnsRouter.createCaller(ctx());
  const reason='اعتماد الكمية والكلفة للدفعة التجريبية',base=()=>({reason,businessDate:date,requestId:key()});
  const approve=async(identity:string)=>{const p=await stock.previewOpening({identity});await stock.approveOpening({...base(),identity,approvalToken:p.approvalToken,confirmCount:true});};
  const category=await legacy.categories.create({name:'فئة الدفعة'});
  const lot=await legacy.inventory.create({categoryId:category.id,name:'عينة ملحق',quantity:10,purchasePriceDinar:1000,salePriceDinar:1500,requestId:key()});
  const old='legacy_accessory:'+lot.id;await approve(old);
  const probes=[];const legacyWrite=/^update `accessories_inventory`/i,stockWrite=/^update `inventory`/i;
  const count={id:lot.id,expectedQuantity:10,quantity:8,requestId:key()};
  probes.push(await exercise(input,'accessories.inventory.stockCount',()=>legacy.inventory.stockCount(count),legacyWrite,false));
  const adjustment=await legacy.inventory.stockCount(count);const rev={...base(),postingId:adjustment.postingId!,confirmCount:true as const};
  probes.push(await exercise(input,'v2stock.reverseLegacyCount',()=>stock.reverseLegacyCount(rev),legacyWrite,false));
  const reversed=await stock.reverseLegacyCount(rev);assert.deepEqual(await stock.reverseLegacyCount(rev),reversed);
  const move={...base(),legacyId:lot.id,expectedQuantity:10,mode:'move_to_unified' as const,confirmPhysicalIdentity:true as const};
  probes.push(await exercise(input,'v2stock.linkLegacy',()=>stock.linkLegacy(move),/^insert into `inventory`/i,false));
  const linked=await stock.linkLegacy(move),item=linked.inventoryId,identity='inventory:'+item;await approve(identity);
  const observe=async(n:number)=>{const source=await stock.reconcile({identity:old}),target=await stock.reconcile({identity});assert.ok(source.verified&&target.verified);assert.equal(source.reconstructed.physical,0);assert.equal(target.reconstructed.physical,n);assert.equal(target.reconstructed.available,n);assert.equal(target.reconstructed.value,String(n*1000));};
  await observe(10);await cash.openSession({requestId:key(),openingBalanceIQD:50000});
  const saleInput={requestId:key(),saleDate:date,guest:true,sellerName:'Synthetic owner',customerName:'عميل عابر',saleType:'cash' as const,paymentMethod:'cash' as const,items:[{inventoryId:item,productType:'accessory' as const,name:'عينة ملحق',quantity:3,priceDinar:1500}]};
  probes.push(await exercise(input,'sales.create',()=>sales.create(saleInput),stockWrite,true));
  const sale=await sales.create(saleInput);await observe(7);const detail=await sales.getById(sale.id);
  const ret={requestId:key(),saleId:sale.id,saleItemId:detail!.items[0].id,returnDate:date,quantity:1,refundAmountDinar:1500,reason:'استلام ملحق صالح من المشتري'};
  probes.push(await exercise(input,'returns.create',()=>returns.create(ret),stockWrite,true));
  await returns.create(ret);await observe(8);
  const check={id:item,physicalQuantity:7,expectedQuantity:8,countDate:date};
  probes.push(await exercise(input,'inventory.stockCount',()=>inv.stockCount(check),stockWrite,false));
  await inv.stockCount(check);await observe(7);
  const [cost]=await rows('SELECT purchase_cost_dinar amount FROM sale_items WHERE store_id=? AND sale_id=?',[storeA,sale.id]);assert.equal(Number(cost.amount),1000);
  return {probes,imported:10,cost:1000,count:8,reversal:10,moved:10,sold:3,returned:1,adjustment:-1,final:7,value:7000,legacyPhysical:0};
}
