import mysql from 'mysql2/promise';
import assert from 'node:assert/strict';
import {legacyIndexPlan,historicalKeys} from '../../server/legacyIndexPlan.ts';
import {readFileSync} from 'node:fs';
const url=process.env.REPORTS_TEST_DATABASE_URL!;
assert.match(url,/^mysql:\/\/ac[a-f0-9]{12}:[a-f0-9]{48}@127\.0\.0\.1:3306\/milon_ac[a-f0-9]{12}_test$/);assert.equal(process.env.NODE_ENV,'test');
const db=await mysql.createConnection(url);
const q=async(s:string)=>(await db.query(s))[0] as any[];
const out:any={indexes:[],products:[],transactions:[]};
try{
 const [login]=await q('SELECT CURRENT_USER() AS u,DATABASE() AS d');assert.equal(login.d,`milon_${login.u.split('@')[0]}_test`);
 const meta=(f:string)=>readFileSync(new URL(`../../../v3/indexes-${f}.tsv`,import.meta.url),'utf8').trim().split('\n').map(l=>{const [tableName,indexName,n,p,columnName,direction,method,prefix,visible]=l.split('\t');return {tableName,indexName,columnName,position:+p,nonUnique:+n,direction,method,visible,prefix:prefix==='NULL'?null:+prefix,expression:null};});
 const next=legacyIndexPlan(meta('v3'));assert.ok(next.every(x=>x.sql===null));
 for(const [i,plan] of legacyIndexPlan(meta('v2')).entries()){
  const name='`probe_idx_'+i+'`',column='`'+plan.column+'`';assert.ok(plan.sql);
  await q(`CREATE TEMPORARY TABLE ${name} (${column} varchar(64) NOT NULL, UNIQUE INDEX ${column} (${column})) ENGINE=InnoDB`);
  await q(`INSERT INTO ${name} VALUES ('x')`);const dup=()=>assert.rejects(q(`INSERT INTO ${name} VALUES ('x')`),{code:'ER_DUP_ENTRY'});await dup();
  await q(plan.sql.replace('`'+plan.table+'`',name));await dup();const [row]=await q(`SHOW INDEX FROM ${name}`);assert.equal(row.Key_name,plan.expected);assert.equal(row.Non_unique,0);assert.equal(row.Column_name,plan.column);out.indexes.push({...plan,duplicateRejectedBeforeAndAfter:true});
 }
 await q('SET SESSION max_heap_table_size=67108864');
 await q('CREATE TEMPORARY TABLE xm_bench_product (id int PRIMARY KEY, imei bigint, barcode int, unitcost int, KEY ix(imei) USING BTREE, KEY bx(barcode) USING BTREE) ENGINE=MEMORY');
 const digits=Array.from({length:10},(_,i)=>`SELECT ${i} n`).join(' UNION ALL ');
 const series=(n:number)=>`SELECT ${Array.from({length:n},(_,i)=>`d${i}.n*${10**i}`).join('+')}+1 AS i FROM ${Array.from({length:n},(_,i)=>`(${digits}) d${i}`).join(' CROSS JOIN ')}`;
 let last=0;
 for(const count of [10000,50000,100000]){
  await q(`INSERT INTO xm_bench_product SELECT i,990000000000000+i,1000000+i,1000 FROM (${series(5)}) src WHERE i>${last} AND i<=${count}`);last=count;
  const product:any={count};for(const [field,value] of [['imei',990000000000000+count],['barcode',1000000+count]]){
   const sql=`SELECT id FROM xm_bench_product WHERE ${field}=${value}`;const [plan]=await q('EXPLAIN '+sql);const times=[];for(let i=0;i<9;i++){const start=performance.now();const [hit]=await q(sql);times.push(performance.now()-start);assert.equal(hit.id,count);}product[field]={index:plan.key,type:plan.type,ms:times};
  }out.products.push(product);console.error('products',count);
 }
 for(const n of [100000,500000,1000000]){
  const sql=`SELECT COUNT(*) n,SUM(IF(i%2=0,1,-1)) net,SUM(IF(i%10000=1,1,0)) hits FROM (${series(6)}) src WHERE i<=${n}`;
  const times=[];for(let i=0;i<3;i++){const start=performance.now();const [row]=await q(sql);times.push(performance.now()-start);assert.deepEqual([+row.n,+row.net,+row.hits],[n,0,n/10000]);}out.transactions.push({n,times,method:'generated arithmetic rows, not persisted invoices'});
 }
 console.log(JSON.stringify(out));
}finally{await db.end()}
