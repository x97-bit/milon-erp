#!/usr/bin/env bash
set -euo pipefail
A=/home/ubuntu/xm-repair24
label=${1:?usage: bash code/scripts/remediation/rcLegacyUnit.sh legacy26LABEL}
[[ $label =~ ^legacy26[a-zA-Z0-9_-]*$ ]] || exit 2
files=(b4-monitor.benchmark appLogoConfig workspaceV8-SuperAdminManagement workspaceV8-InternalMaintenanceTab workspaceV8-Maintenance workspaceV13-launcher-compact-css workspaceV14-launcher-balanced)
# All units use the approved offline wrapper, separately labelled and no services.
for i in "${!files[@]}"; do
  key="$label-u$i"
  [[ ! -e "$A/closure/$key.log" && ! -e "$A/closure/$key.code" ]] || { echo 'Use a fresh label' >&2; exit 2; }
done
status=0
for i in "${!files[@]}"; do
  cd "$A"
  bash closure/unit.sh "$label-u$i" "server/${files[$i]}.test.ts" --config scripts/remediation/rcLegacy.config.mts || status=1
done
exit "$status"
