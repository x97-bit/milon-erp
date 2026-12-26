#!/usr/bin/env python3
"""Process-only benchmark. Run through env -i and the offline preload; no SQL."""
import os,sys,pathlib,tempfile,subprocess as sp,json,hashlib,shutil,re
P=pathlib.Path;C=P('/home/ubuntu/xm-repair24/code');D=C.parent/'rc25/legacy'
label=sys.argv[1];assert re.fullmatch('legacy[0-9]+',label)
assert not any(re.match('(?i)(DATABASE|REDIS|MYSQL|DB_)',k) for k in os.environ)
assert os.environ.get('NODE_OPTIONS')=='--require='+str(C.parent/'offline.cjs')
root=P(tempfile.mkdtemp(prefix='run-',dir=D));fixtures=C/'scripts/remediation/rcLegacyFixtures';pins=json.loads((fixtures/'provenance.json').read_text());log=D/(label+'-monitor.log');report=D/(label+'-monitor.json')
try:
    for pin in pins:
        if pin['file'] not in ['server-middleware-performance.ts.txt','server-clientAddress.ts.txt']:continue
        b=(fixtures/pin['file']).read_bytes();assert hashlib.sha256(b).hexdigest()==pin['sha256'];p=root/'source'/pin['originalPath'];p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
    (root/'continuation/evidence/monitor').mkdir(parents=True)
    env=dict(os.environ,RC_LEGACY_ROOT=str(root),RUN_MONITOR_LAB_BENCHMARK='1',NODE_DISABLE_COMPILE_CACHE='1',TSX_DISABLE_CACHE='1')
    with log.open('x') as out:
        r=sp.run(['node_modules/.bin/vitest','run','--config','scripts/remediation/rcLegacy.config.mts','--no-cache','--minWorkers=1','--maxWorkers=1','--pool=threads','--reporter=default','--reporter=json','--outputFile='+str(report),'server/b4-monitor.benchmark.test.ts'],cwd=C,env=env,stdout=out,stderr=sp.STDOUT,timeout=90)
    p=root/'continuation/evidence/monitor/performance.json'
    if p.exists():shutil.copyfile(p,D/(label+'-monitor-performance.json'))
    print(log.read_text()[-2400:]);sys.exit(r.returncode)
finally:
    assert root.parent==D and root.name.startswith('run-');shutil.rmtree(root)
