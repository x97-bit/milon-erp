import { defineConfig } from 'vitest/config';
import path from 'node:path';
import fs from 'node:fs';
const root=process.env.RC_LEGACY_ROOT;
if(!root || !/^\/home\/ubuntu\/xm-repair24\/rc25\/legacy\/run-[a-zA-Z0-9_-]+$/.test(root)) throw Error('Fresh legacy root required');
const repo=process.cwd();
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
 }}],
 test:{include:['server/**/*.test.ts'],exclude:['server/**/*.integration.ts'],globals:true,cache:false,pool:'threads',minWorkers:1,maxWorkers:1},
 resolve:{alias:{'@':path.resolve(repo,'client/src'),'@shared':path.resolve(repo,'shared')}},
});
