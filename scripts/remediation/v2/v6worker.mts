import { createBusinessFreshnessHints } from '../../../server/businessFreshness.ts';
import { createV6FBusinessFreshness } from '../../../server/v6FBusinessFreshnessTransport.ts';
import { createInterface } from 'node:readline';
import { statSync,realpathSync } from 'node:fs';
import { resolve,dirname } from 'node:path';
import assert from 'node:assert/strict';
import Redis from 'ioredis';

const path=process.argv[2];
assert.equal(process.env.NODE_ENV,'test');assert.ok(!process.env.REDIS_URL&&!process.env.DATABASE_URL);
assert.equal(realpathSync(path),resolve(path));assert.ok(path.endsWith('/hints.sock'));
const dir=statSync(dirname(path));assert.ok(dir.uid===process.getuid!() && (dir.mode&0o077)===0 && statSync(path).isSocket());
const redis=new Redis({path,lazyConnect:true,enableOfflineQueue:false,maxRetriesPerRequest:0,retryStrategy:()=>null});
await redis.connect();assert.equal(await redis.dbsize(),0);
let commands=0;
const transport=createV6FBusinessFreshness(createBusinessFreshnessHints(),()=>({eval:async(script,n,...args)=>{commands++;return redis.eval(script,n,...args);}}));
console.log('ready');
try {
  for await(const line of createInterface({input:process.stdin})){
    const {action,store,cursor}=JSON.parse(line);assert.ok(['alpha','bravo'].includes(store));
    if(action==='close')break;
    if(action==='publish'){
      for(const path of ['sales.create','sales.create','customerPurchases.void'])transport.committed(store,path);
      await transport.flush(); console.log('true');
    }else if(action==='read')console.log(JSON.stringify(await transport.read(store,cursor)));
    else if(action==='resources')console.log(JSON.stringify({cpu:process.cpuUsage(),rss:process.memoryUsage().rss,commands}));
    else throw new Error('Unknown test operation');
  }
} finally {redis.disconnect();}
