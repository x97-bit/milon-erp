#!/usr/bin/env python3
"""Invoke ONLY via ../rc25/sql legacyDIGITS empty python3 this-file.
Private mount namespace + private network inherited from central sql wrapper.
No pre-existing datadir/socket or externally routable network is accepted.
"""
import os,sys,subprocess as sp,tempfile,pathlib,time,json,shutil,hashlib,socket,re
P=pathlib.Path
C=P('/home/ubuntu/xm-repair24/code');D=C.parent/'rc25/legacy'
if '--inside' not in sys.argv:
    assert os.environ.get('NODE_ENV')=='test' and os.environ.get('XM_DISPOSABLE_LAB','').startswith(str(C.parent/'rc25/db-'))
    assert [n for _,n in socket.if_nameindex()]==['lo']
    oldmnt=os.readlink('/proc/self/ns/mnt'); label=sys.argv[1] if len(sys.argv)>1 else 'socket'
    assert re.fullmatch('legacy[0-9]+',label)
    env={'PATH':os.environ['PATH'],'LANG':'C.UTF-8','NODE_ENV':'test','OLD_MNT':oldmnt,'LEGACY_LABEL':label}
    cmd=['sudo','-n','unshare','-m','--propagation','private','runuser','-u','ubuntu','--','env','-i',*[k+'='+v for k,v in env.items()],'python3','-B',__file__,'--inside']
    sys.exit(sp.call(cmd,cwd=C))
assert os.readlink('/proc/self/ns/mnt')!=os.environ['OLD_MNT']
assert [n for _,n in socket.if_nameindex()]==['lo'] and os.getuid()!=0
os.umask(0o077);label=os.environ['LEGACY_LABEL'];root=P(tempfile.mkdtemp(prefix='run-',dir=D));inode=root.stat().st_ino
cont=root/'continuation';sql=cont/'mysql';data=sql/'data';data.mkdir(parents=True);sock=sql/'m.sock';pid=sql/'pid';p=None
for d in ['evidence/home','evidence/monitor','preview/b5','evidence']: (cont/d).mkdir(parents=True,exist_ok=True)
(cont/'node_modules').symlink_to((C/'node_modules').resolve(),target_is_directory=True)
(root/'source/server/middleware').mkdir(parents=True)
result={'label':label,'privateNetwork':True,'privateMount':True,'files':{},'sourceHead':sp.check_output(['git','rev-parse','HEAD'],cwd=C,text=True).strip(),'historicalSources':[],'tests':[],'ok':False}
fixtures=C/'scripts/remediation/rcLegacyFixtures'
pins=json.loads((fixtures/'provenance.json').read_text())
for item in pins:
    b=(fixtures/item['file']).read_bytes();assert hashlib.sha256(b).hexdigest()==item['sha256']
    if item['file'].startswith('server-'):
        target=root/'source'/item['originalPath'];target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(b)
        result['historicalSources'].append(item)
# Preserve historical browser assertions; only move the expired 2026-12-10 synthetic expiry forward.
source=fixtures/'b5-browser.py.txt';b=source.read_text()
b=b.replace('import asyncio, json, sys','import asyncio, json, sys\nfrom datetime import datetime, timedelta, timezone\nexpiry=(datetime.now(timezone.utc)+timedelta(hours=1)).replace(second=0,microsecond=0)')
b=b.replace("'2026-12-10T20:00'","expiry.strftime('%Y-%m-%dT%H:%M')").replace("'2026-12-10T20:00:00.000Z'","expiry.strftime('%Y-%m-%dT%H:%M:00.000Z')")
(cont/'evidence/b5-browser.py').write_text(b)
result['browserSource']={'path':str(source),'sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'adaptation':'fresh one-hour expiry only; original browser assertions unchanged'}
env=dict(PATH=os.environ['PATH'],HOME=str(root),TMPDIR=str(root),LANG='C.UTF-8',NODE_ENV='test',RC_LEGACY_ROOT=str(root),NODE_DISABLE_COMPILE_CACHE='1',TSX_DISABLE_CACHE='1',PYTHONDONTWRITEBYTECODE='1')
options=['/usr/sbin/mysqld','--no-defaults','--basedir=/usr','--datadir='+str(data),'--tmpdir='+str(root),'--socket='+str(sock),'--pid-file='+str(pid),'--skip-networking','--skip-log-bin','--mysqlx=OFF','--innodb-buffer-pool-size=64M','--innodb-redo-log-capacity=32M','--performance-schema=OFF','--local-infile=0','--secure-file-priv=NULL','--default-time-zone=+00:00']
def query(q):
    assert p.poll() is None and int(pid.read_text())==p.pid and root.stat().st_ino==inode
    z=sp.run(['mysql','--no-defaults','-uroot','--protocol=SOCKET','--socket='+str(sock),'--ssl-mode=DISABLED','-NBr'],input=q,env=env,capture_output=True,text=True,timeout=30)
    assert z.returncode==0,z.stderr;return z.stdout.strip()
def tests(tag,files,flags):
    ee=dict(env,**flags);log=D/(label+'-'+tag+'.log');report=D/(label+'-'+tag+'.json')
    cmd=['node_modules/.bin/vitest','run','--config','scripts/remediation/rcLegacy.config.mts','--no-cache','--minWorkers=1','--maxWorkers=1','--pool=threads','--reporter=default','--reporter=json','--outputFile='+str(report),*files]
    with log.open('x') as f:r=sp.run(cmd,cwd=C,env=ee,stdout=f,stderr=sp.STDOUT,timeout=245)
    j=json.loads(report.read_text()) if report.exists() else {};rec={'tag':tag,'files':files,'exit':r.returncode,'passed':j.get('numPassedTests'),'failed':j.get('numFailedTests'),'pending':j.get('numPendingTests'),'log':str(log),'report':str(report)};result['tests'].append(rec);print(json.dumps(rec),flush=True)
    if r.returncode:print(log.read_text()[-4200:],flush=True)
    return r.returncode==0
try:
    assert shutil.disk_usage(D).free>900000000
    with (root/'mysql.log').open('wb') as f:
        sp.run(options+['--initialize-insecure'],env=env,cwd=root,stdout=f,stderr=sp.STDOUT,check=True,timeout=80)
        p=sp.Popen(options,env=env,cwd=root,stdout=f,stderr=sp.STDOUT)
        for i in range(500):
            if p.poll()!=None or (pid.exists() and sock.is_socket() and 'ready for connections' in (root/'mysql.log').read_text()):break
            time.sleep(.05)
        assert p.poll() is None and sock.is_socket(),(root/'mysql.log').read_text()[-1200:]
        identity=query('SELECT version(),@@datadir,@@socket,@@skip_networking,@@log_bin').split('\t')
        assert identity==['8.0.46',str(data)+'/',str(sock),'1','0'],identity
        (sql/'READY').write_text(str(sock)+'\nskip_networking=1\n')
        result['sqlIdentity']={'version':identity[0],'isolated':True,'binlog':False,'fresh':True}
        query('CREATE DATABASE xm_b5_lab')
        ok=tests('delegation',['server/platformDelegation.socket.test.ts'],{'RUN_B5_SOCKET_TESTS':'1'})
        # Browser fixture depends on the actual fresh B5 SQL setup, never on old evidence.
        if ok:ok=tests('preview',['server/platformDelegation.preview.test.ts'],{'RUN_B5_PREVIEW':'1'}) and ok
        ok=tests('retention',['server/deletionRetention.socket.test.ts'],{'RUN_RETENTION_SOCKET_TESTS':'1'}) and ok
        ok=tests('home',['server/superAdminHome.mysql.test.ts'],{'XM_ISOLATED_HOME_TEST':'1'}) and ok
        # No SQL imports occur in this process-only benchmark; offline guard still enabled.
        ok=tests('monitor',['server/b4-monitor.benchmark.test.ts'],{'RUN_MONITOR_LAB_BENCHMARK':'1','NODE_OPTIONS':'--require='+str(C.parent/'offline.cjs')}) and ok
        for file in ['evidence/b5-browser.json','evidence/retention-sql-results.json','evidence/home/performance.json','evidence/home/fixture-summary.json','evidence/monitor/performance.json']:
            src=cont/file
            if src.exists():dst=D/(label+'-'+file.replace('/','-'));shutil.copyfile(src,dst);result['files'][file]=str(dst)
        result['ok']=ok
except Exception as e:
    result['error']=str(e)[:2000];print(type(e).__name__,str(e)[-1400:],flush=True)
finally:
    if p and p.poll() is None:p.terminate();p.wait(60)
    assert root.parent==D and root.stat().st_ino==inode and root.name.startswith('run-') and (not p or p.poll()!=None)
    result['removedFreshDisposable']=True;shutil.rmtree(root)
    (D/(label+'-result.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print('LEGACY_RESULT',json.dumps(result,ensure_ascii=False),flush=True)
sys.exit(0 if result['ok'] else 1)
