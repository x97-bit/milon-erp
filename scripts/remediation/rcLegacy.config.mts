import { defineConfig } from 'vitest/config';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
const repo=process.cwd();
const evidence='/home/ubuntu/xm-repair24/rc25/legacy26';
let root=process.env.RC_LEGACY_ROOT;
const unitMode=!root;
if(unitMode){
  // Unit execution is accepted only from closure/unit.sh's offline preload.
  const preload=process.env.NODE_OPTIONS?.match(/^--require=(.+)$/)?.[1];
  if(!preload||fs.realpathSync(preload)!=='/home/ubuntu/xm-repair24/offline.cjs'||process.env.NODE_ENV!=='test')throw Error('Offline unit wrapper required');
  if(Object.keys(process.env).some(k=>/^(DATABASE|DB|MYSQL|MARIADB|TEST_DATABASE|INTEGRATION_DATABASE|REDIS)/i.test(k)))throw Error('Service environment forbidden');
  fs.mkdirSync(evidence,{recursive:true});
  root=fs.mkdtempSync(evidence+'/run-');
  const fixtures=path.join(repo,'scripts/remediation/rcLegacyFixtures');
  const pins=JSON.parse(fs.readFileSync(path.join(fixtures,'provenance.json'),'utf8'));
  for(const pin of pins){
    if(!['server-middleware-performance.ts.txt','server-clientAddress.ts.txt'].includes(pin.file))continue;
    const data=fs.readFileSync(path.join(fixtures,pin.file));
    if(crypto.createHash('sha256').update(data).digest('hex')!==pin.sha256)throw Error('Historical fixture checksum mismatch');
    const target=path.join(root,'source',pin.originalPath);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,data);
  }
  fs.mkdirSync(path.join(root,'continuation/evidence/monitor'),{recursive:true});
}
if(!root || !/^\/home\/ubuntu\/xm-repair24\/rc25\/legacy26\/run-[a-zA-Z0-9_-]+$/.test(root))throw Error('Fresh legacy root required');
const allowed=new Set(['deletionRetention.socket.test.ts','platformDelegation.socket.test.ts','platformDelegation.preview.test.ts','superAdminHome.mysql.test.ts','b4-monitor.benchmark.test.ts']);
export default defineConfig({
 plugins:[{name:'legacy-private-fixture-paths',enforce:'pre',transform(source,id){
   const base=path.basename(id.split('?')[0]);if(!allowed.has(base)||!id.startsWith(repo+'/server/'))return;
   let s=source;
   if(base==='deletionRetention.socket.test.ts'||base==='superAdminHome.mysql.test.ts')s=s.replaceAll('"/home/ubuntu/xm-renewal-lab-20261209/continuation"',JSON.stringify(root+'/continuation'));
   if(base==='platformDelegation.socket.test.ts')s=s.replaceAll('"/home/ubuntu/xm-renewal-lab-20261209/continuation/mysql/m.sock"',JSON.stringify(root+'/continuation/mysql/m.sock')).replaceAll('"../mysql/READY"',JSON.stringify(root+'/continuation/mysql/READY')).replaceAll('"../mysql/data"',JSON.stringify(root+'/continuation/mysql/data'));
   if(base==='platformDelegation.preview.test.ts')s=s.replace('const R = resolve("..");',`const R = ${JSON.stringify(root+'/continuation')};`).replace('configFile: false, root,','configFile: false, root, cacheDir: '+JSON.stringify(root+'/vite-cache')+',').replace('allow: [R, resolve("node_modules")','allow: [R, '+JSON.stringify(repo)+', resolve("node_modules")');
   if(base==='b4-monitor.benchmark.test.ts')s=s.replace('"../../../source/server/middleware/performance"',JSON.stringify(root+'/source/server/middleware/performance.ts')).replace('new URL("../../evidence/monitor/performance.json", import.meta.url)',JSON.stringify(root+'/continuation/evidence/monitor/performance.json'));
   return {code:s,map:null};
 },closeBundle(){
   if(!unitMode)return;
   const src=path.join(root!,'continuation/evidence/monitor/performance.json');
   if(fs.existsSync(src))fs.copyFileSync(src,path.join(evidence,path.basename(root!)+'-monitor-performance.json'));
   fs.rmSync(root!,{recursive:true});
 }}],
 test:{include:['server/**/*.test.ts'],exclude:['server/**/*.integration.ts'],globals:true,cache:false,pool:'threads',minWorkers:1,maxWorkers:1,
   env:unitMode?{RUN_MONITOR_LAB_BENCHMARK:'1',VITE_APP_LOGO:'https://x-milon.com/milon-brand/v3/milon-logo-master.png'}:{}},
 resolve:{alias:{'@':path.resolve(repo,'client/src'),'@shared':path.resolve(repo,'shared')}},
});
