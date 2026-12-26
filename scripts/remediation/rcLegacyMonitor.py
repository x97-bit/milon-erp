#!/usr/bin/env python3
"""Process-only benchmark; executes exclusively through closure/unit.sh offline."""
import pathlib,re,subprocess,sys
A=pathlib.Path('/home/ubuntu/xm-repair24')
label=sys.argv[1]
assert re.fullmatch(r'legacy26[a-zA-Z0-9_-]*',label),'Use a unique legacy26 label'
assert not (A/'closure'/f'{label}.log').exists(),'Use a fresh label'
sys.exit(subprocess.call(['bash','closure/unit.sh',label,'server/b4-monitor.benchmark.test.ts','--config','scripts/remediation/rcLegacy.config.mts'],cwd=A))
