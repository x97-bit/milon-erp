# Working on X-Milon ERP

**للتطوير:** أنشئ فرعاً قصيراً من `main` وافتح طلب دمج إليه. **للمراجعة:** استخدم `production/live` لنسخة الموقع أو [وسماً ثابتاً](docs/RELEASES.md) لإصدار محدد. لا تنشر أو تختبر على قاعدة متجر من خلال طلب الدمج.

## Branches and tags

| Ref | Purpose | Update policy |
| --- | --- | --- |
| `stable` | Default branch: verified release with guides | Publish a reviewed snapshot after release verification. Keep development and merge history on `main`. |
| `main` | Development branch for reviewed work and documentation | Merge focused pull requests here. Updates may precede deployment. |
| `production/live` | Source snapshot of the last verified web deployment | Release maintainer advances it after verification. No direct feature work. |
| `archive/*` | Preserved historical branches | Reference only. Do not use them as development bases. |
| `web-YYYY.MM.DD-<source7>` | Tag for an individual web release | Use the Baghdad release date and the first seven characters of the deployed source ID. Do not move a published tag. |

GitHub blocks deletion and force pushes on `stable`, `main` and `production/live`. The pull request process is a team convention. These two rules do not enforce approval or run tests.

## Start a change

```sh
git fetch origin --prune --tags
git switch -c fix/returns-quantity origin/main
```

Use a short name describing one change: `feature/warranty-search`, `fix/returns-quantity`, `perf/invoice-list`, `docs/setup` or `chore/update-tooling`. For an urgent production fix, branch from `origin/production/live` under `hotfix/` and reconcile it into `main`. Check for unrelated unreleased work before preparing a deployment.

## Verify the change

1. Run `pnpm check`, `pnpm lint`, `pnpm test` and `pnpm build` in a clean test environment. Report failures and skips separately. Check the [CI limitation](docs/RELEASES.md) when comparing results with the original source.
2. Keep every tenant-owned query scoped by `storeId`. Test permitted and denied roles using synthetic stores. Preserve transaction boundaries and duplicate submission protections.
3. For money changes, reconcile the invoice, cash, inventory, debt and journal effects that apply. Keep IQD and USD separate. Verify a transaction's result before considering a retry.
4. For UI changes, check Arabic, Sorani and English on narrow and wide screens. For performance changes, report comparable timings with the same synthetic input.
5. Use [the isolated runbook](docs/RC_RUNBOOK_AR.md) for database changes. Document prerequisites, compatibility, restore evidence and any limits on rollback. Never point tests at production.

Select `main` rather than `stable` as the base when opening a pull request using the [template](.github/pull_request_template.md). Keep credentials, real customer data and production exports out of commits, issues and attachments. Follow [SECURITY.md](SECURITY.md) for private reports.
