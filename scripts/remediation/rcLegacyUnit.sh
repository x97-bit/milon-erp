#!/usr/bin/env bash
set -euo pipefail
C=/home/ubuntu/xm-repair24/code
D=/home/ubuntu/xm-repair24/rc25/legacy
label=${1:?usage: bash scripts/remediation/rcLegacyUnit.sh legacyDIGITS}
[[ $label =~ ^legacy[0-9]+$ ]] || exit 2
mkdir -p "$D"
[[ ! -e "$D/$label-unit.log" && ! -e "$D/$label-unit.json" ]] || { echo 'Use a fresh label' >&2; exit 2; }
cd "$D"
# The official URL is configuration only. CHECK_APP_LOGO_URL deliberately remains absent:
# external availability must never be represented as a successful offline fixture fetch.
env -i PATH="$PATH" HOME="$D" TMPDIR="$D" NODE_OPTIONS=--require=/home/ubuntu/xm-repair24/offline.cjs NODE_ENV=test VITE_APP_LOGO=https://x-milon.com/milon-brand/v3/milon-logo-master.png \
 bash -c 'cd /home/ubuntu/xm-repair24/code; exec node_modules/.bin/vitest run --no-cache --minWorkers=1 --maxWorkers=1 --pool=threads --reporter=default --reporter=json --outputFile="$1" server/workspaceV8-SuperAdminManagement.test.ts server/workspaceV8-InternalMaintenanceTab.test.ts server/workspaceV8-Maintenance.test.ts server/workspaceV13-launcher-compact-css.test.ts server/workspaceV14-launcher-balanced.test.ts server/appLogoConfig.test.ts' _ "$D/$label-unit.json" >"$D/$label-unit.log" 2>&1
