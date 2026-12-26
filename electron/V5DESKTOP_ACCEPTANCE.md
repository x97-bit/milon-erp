# V5 Windows acceptance

V5 automates the V4 Electron entry, menus, synthetic input, Windows UIA dialogs, owned interruption, restart and session network failure. Tests here are in-memory only.

## Operating instructions

Use a separately authorized Windows 10/11 lab, PowerShell 5.1+, interactive desktop, approved installed `electron.exe`, reviewed source copies, real default printer and a dedicated backend. Never use production credentials/data. Prepare a fresh V4 root using `v4desktop-windows.ps1 -Action Prepare` and its documented consent. Source and restore schemas must be distinct `xm_v4desktop_*` names.

Supply an ordinary local JSON plan (`xm-v5desktop-plan-v1`). Required fields are `syntheticDataOnly`, `storeId`, `currency`, `expectedEffects` (six integer fields in `EFFECTS`), four stable selectors (`draftSelector`, `operationSelector`, `submitSelector`, `retrySelector`), `seed`, two previous/candidate `releases`, and two previous/candidate `webs`. Each release supplies installed executable/entry paths, their SHA-256 digests, ID, actual observed shell version, and `dependencies` digests for the six files listed in `Assert-Plan`, including the transitive evidence dependency `compatibility-gates.cjs`. Web records supply ID/protocol. Printing additionally requires `allowHardwarePrint: true` and exact `defaultPrinterName`.

```powershell
.\electron\v5desktop-windows.ps1 -Action Prepare -Root C:\XM-Lab\fresh -Plan C:\XM-Lab\plan.json -Consent PREPARE-ISOLATED-AUTOMATION
.\electron\v5desktop-windows.ps1 -Action Run -Root C:\XM-Lab\fresh -Run -Consent AUTOMATE-ISOLATED-SYNTHETIC
```

## Independent controller

An existing authorized lab controller must consume `automation/lab.command.N.json` and atomically publish `lab.result.N.json`. Echo run ID, nonce, sequence and request ID. Proof format is `xm-v5desktop-lab-proof-v1`; provide actual automated observations, database/operation identities, distinct writer/reader connections and scenario-specific checks defined in `SCENARIOS`. POS barriers must remain held before first COMMIT or after COMMIT before response until release. Recovery requires full archive, receipt, independent reconciliation and reopened attachment content/references. TiDB requires actual server identity and every `TIDB_CHECKS` observation. Never populate proof fields from guesses or manual checkboxes. Missing controller means blocked; scripts do not connect to SQL.

Collection interruption is a separate workflow. The optional `collection` plan, dedicated selectors, collection-only proof kinds and owned-exit evidence are described in [V6 collection acceptance](V6DESKTOP_COLLECTION_ACCEPTANCE.md). Legacy POS plans still run, but missing collection coverage remains blocked rather than inheriting POS success.

Read `automation/acceptance.json`. Exit 1 means failed checks; exit 2 retains external blockers. Source A→B→A uses the same profile/draft/operation; `app.getVersion()` is the actual running source-runtime version. Installed upgrade/rollback, signing and paper delivery remain external. `submitted` means spooler acceptance. UIA pattern/localization absence blocks. Evidence and surviving owned processes remain for inspection; no cleanup. Offline posting stays disabled. Keep XM-05-02, XM-13-04 and XM-16-02 through XM-16-06 separate from software completion.

## Local closure guard coverage

`server/closureDesktop.test.ts` uses only in-memory native/financial fixtures and static runner checks. It covers malformed run identities, contradictory recovery cuts, missing operation scope, cross-store restore evidence, duplicate or unusable attachments, document changes during input lookup, and the runner's candidate-build/network-operation guards. Sale expectations require nonnegative payment legs and a decrease in saleable inventory. SQL target names are limited to 64 characters and must differ ignoring case.

The row summary reports `reportedCasesPassed` separately and always leaves `accepted: false`; self-reported case references cannot establish physical, installer or signing acceptance. The runner explicitly records physical output, printer disconnection, installed install/upgrade/rollback, approved signing and actual keyboard shortcut execution as `NOT_RUN`. Menu callback invocation is not a keyboard shortcut test. No real Windows, PowerShell/UIA, Electron interruption, SQL reconciliation, printer, installer or signing was executed during this local stabilization. Those requirements remain open pending a separately authorized lab.
