# V6 lane I — authorized external acceptance

Reuse V5 native automation. Keep XM-05-02, XM-13-04 and XM-16-02 through XM-16-06 on the external acceptance track. No external scenario was executed during implementation. Offline financial posting, automatic financial replay and production ledger activation remain disabled.

## Windows lab

Use a separately authorized interactive Windows 10/11 desktop, PowerShell 5.1+, an already installed approved `electron.exe`, reviewed previous/candidate releases, a dedicated loopback backend and synthetic data. Source/restore schemas must be distinct `xm_v4desktop_*` identifiers of at most 64 characters, distinct ignoring case. Real printing needs separate consent. Production credentials, live providers and installed production profiles are forbidden.

`electron/V5DESKTOP_ACCEPTANCE.md` defines the plan, dependency hashes and stable selectors. V4 creates the isolation marker; V5 prepares and runs native automation. Existing profile, permissions, URL, artifact, UIA and exact process-ownership guards stay active. V6 only admits a validated opt-in controller ownership marker into an otherwise untouched prepared root.

From the reviewed project root, with pre-created empty `C:\XM-Lab\fresh`:

```powershell
.\electron\v4desktop-windows.ps1 -Action Prepare -Root C:\XM-Lab\fresh -RunId XM-V6I-run -Origin http://127.0.0.1:3124 -DatabaseId xm_v4desktop_source -RestoreDatabaseId xm_v4desktop_restore -Consent ISOLATED-SYNTHETIC-ONLY
.\electron\v5desktop-windows.ps1 -Action Prepare -Root C:\XM-Lab\fresh -Plan C:\XM-Lab\reviewed-plan.json -Consent PREPARE-ISOLATED-AUTOMATION
```

Start the controller in a second authorized terminal **before** V5 Run. Supply an existing reviewed local CJS adapter and its exact SHA-256 digest. The placeholder digest below deliberately cannot run.

```powershell
node .\scripts\remediation\v6external\controller.cjs serve C:\XM-Lab\fresh C:\XM-Lab\approved-controller.cjs APPROVED_64_LOWERCASE_HEX_DIGEST OBSERVE-ISOLATED-SYNTHETIC 600
.\electron\v5desktop-windows.ps1 -Action Run -Root C:\XM-Lab\fresh -Run -Consent AUTOMATE-ISOLATED-SYNTHETIC
node .\scripts\remediation\v6external\controller.cjs verify C:\XM-Lab\fresh
```

The controller processes at most 128 commands within the bounded run. Consent, digest and fresh ownership precede adapter loading. Each observation runs once; foreign, rejected, late or missing proofs stop execution. Final results are published atomically without overwrite; `.pending` hardlinks remain. Use a local filesystem supporting hardlinks. Reusing a root, resuming a failed run and automatic retries are forbidden. Preserve evidence, barriers and surviving owned processes; no cleanup is provided.

The verifier reads V5 command/result/proof records. It checks four actual shell/web pairs, complete negotiated capabilities and scenario-specific independent observations. Report checkboxes and generic observation IDs cannot pass. Printing remains spooler submission. Source A→B→A remains a source-runtime switch, not an installer upgrade.

## Approved adapter contract

Provide `module.exports.observe = async (command, scope, signal) => proof` in a separately reviewed CJS module. Its dependencies and execution environment require review; a single-file digest is not an OS sandbox. It must honor cancellation, bound SQL/backend calls, retain held barriers safely and never retry financial operations automatically. It has no authorization to read production configuration or call external services.

Commands use `xm-v5desktop-lab-command-v1`; proofs use `xm-v5desktop-lab-proof-v1`. Echo exact run, nonce, sequence, request, database and scenario identities. `electron/v5desktop-evidence.cjs` defines financial effects, recovery receipts and reconciliation. `electron/v6external.cjs` limits verbs and binds observations to owned commands. No sample adapter fabricates these fields.

| Workflow | Required actual observation |
| --- | --- |
| Isolation | Exclusive synthetic backend, exact source/empty restore target, least privilege, no live provider access |
| POS termination | Exclusive held server barrier before first COMMIT or after COMMIT before response; verify before killing only the owned native process |
| Draft/receipt recovery | Same draft/operation; independent reads before explicit retry, exactly one commit, original receipt and six reconciled effects |
| Menus | Every actual route, restricted actor denied, draft veto honored, old session revoked |
| Backup/restore | Ordinary native readback, full archive into reserved empty independent target, financial/inventory/relationship/receipt comparisons, reopened attachment content/references |
| Network | Session-only interruption/restart, original draft/ID, independent no-financial-replay proof |
| Version/upgrade/rollback | All four shell/web pairs, same profile/draft/operation/receipt, approved artifacts, no business migration or database restoration |
| V5 TiDB controller | Actual engine identity and every original V5 TiDB check; separate from engine probes below |

Missing commit-barrier hooks, business adapters or restoration services remain blockers. This package supplies transport and gates, not invented backend observations.

## Separate TiDB probes

`tidb.cjs` imports without SQL or driver initialization. Exact consent and a bounded local plan are required. Use existing mysql2 dependencies; install nothing. Provision two entirely empty schemas and dedicated least-privilege lab credentials separately. Non-TiDB identity, duplicate connection IDs and nonempty targets are rejected before DDL. No application migrations or cleanup commands run.

Example **plan shape**, not evidence:

```json
{
  "format": "xm-v6i-tidb-plan-v1",
  "runId": "XM-V6I-authorized-run",
  "syntheticDataOnly": true,
  "exclusiveRun": true,
  "emptySchemasOnly": true,
  "noProductionCredentials": true,
  "noLivePaymentProviders": true,
  "host": "127.0.0.1",
  "port": 4000,
  "sourceDatabaseId": "xm_v6i_source",
  "restoreDatabaseId": "xm_v6i_restore",
  "timeoutMs": 5000
}
```

In the authorized lab only, provide `XM_V6I_LAB_USER` and `XM_V6I_LAB_PASSWORD` through a reviewed environment. Never put credentials in the plan, repository, output or shell history. App dotenv/database URLs are not read.

```powershell
node .\scripts\remediation\v6external\tidb.cjs run C:\XM-Lab\tidb-plan.json RUN-ISOLATED-TIDB-SYNTHETIC
```

Fixed SQL checks distinct connections, TiDB identity, UTC, exact IQD/USD DECIMAL strings across year-end, pessimistic rollback, unique operations, valid/invalid FK writes and observed row contention. Contention requires independent PROCESSLIST visibility; absence fails rather than inferring locking from sleep. Only synthetic probe tables are restored and compared through a fourth connection. Connections get a final rollback and close attempt. Partial tables remain; retries require fresh schemas.

Full schema parity, required application isolation, migration replay, full archive recovery, attachments and actual workflows stay `BLOCKED_BY_ENVIRONMENT` even when engine probes pass. Probe results are never converted to V5 proofs. Driver exception messages, credentials and row payloads are excluded from output.

## Exit status and local tests

Exit **2** retains unresolved external acceptance; failed checks return **1**. No generated report sets `accepted: true`, hardware/signing/installed-upgrade verification or production activation.

`server/v6Iexternal.test.ts` uses VM-only file adapters and deterministic fake SQL transport. It verifies safety/execution logic, not external acceptance. Run only the parent-authorized targeted command. No dependencies, evidence artifacts, archives, installers or signing certificates are bundled.
