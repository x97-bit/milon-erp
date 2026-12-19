# X-Milon ERP | إكس ميلون

نظام لإدارة متاجر الموبايل. يربط رقم الجهاز بالمخزون والفاتورة والضمان، ويتابع الديون والأقساط وحركة القاصة لكل متجر. تدعم الواجهة العربية والكردية السورانية والإنكليزية.

[الموقع الرسمي](https://x-milon.com) · [الدليل العربي](README.ar.md) · [نسخة الموقع](https://github.com/x97-bit/milon-erp/tree/production/live) · [سجل الإصدارات](docs/RELEASES.md)

**[Web · 19 Dec 2026](https://github.com/x97-bit/milon-erp/tree/web-2026.12.19-1615fa6)** · [Duo tour](https://x-milon.com/) · [Highlights](https://x-milon.com/#highlights) · [Sign in](https://x-milon.com/login)

`stable` is the default release snapshot with guides. Use `main` for development and `production/live` for the deployed source. [Branch policy](CONTRIBUTING.md)

## Start here

**X-Milon** tracks a device from purchase to sale, repair and settlement. A store can sell to a walk-in customer or link an invoice to a customer profile for credit and installments. The application records electronic payments. It does not imply that an external gateway processed them.

| I want to… | Start with |
| --- | --- |
| Review the deployed web source | [`production/live`](https://github.com/x97-bit/milon-erp/tree/production/live) and the [release register](docs/RELEASES.md) |
| Make a change | Branch from `main` and follow [the contribution guide](CONTRIBUTING.md) |
| Understand a sale | [Checkout](client/src/pages/NewSale.tsx) → [sales API](server/salesRouter.ts) → [cash register](server/cashRegisterRouter.ts) |
| Trace a return or installment | [Returns](server/returnsRouter.ts) · [installments](server/installmentsInlineRouter.ts) · [customer debts](server/debtRouter.ts) |
| Review isolated checks | [Test runbook](docs/RC_RUNBOOK_AR.md) · [financial scenarios](server/rcFinance.lab.ts) · [change history](CHANGELOG.md) |

## Code map

| Path | Responsibility |
| --- | --- |
| [`client/`](client/) | React 19, TypeScript, RTL layouts, point of sale and reports |
| [`cinema/`](cinema/) | Duo animation, WebGL and lightweight views. The web app loads [prebuilt modules](client/public/assets/) on demand. |
| [`server/`](server/) | Express, tRPC, permissions, transactions, inventory, maintenance and audit records |
| [`shared/`](shared/) | Shared rules for business dates, money and customer identity |
| [`drizzle/`](drizzle/) | MySQL/TiDB schema and migration history |
| [`electron/`](electron/) | Desktop packaging, separate from the web release |
| [`docs/`](docs/README.md) | Release evidence, architecture and isolated database procedures |

## Local checks

Use Node.js 22 and pnpm 10.4.1 in a clean checkout without production configuration. Installation runs the project build.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm lint
node scripts/verify-rc2.mjs
```

The last command runs focused checks without a database. It does not replace the full suite. The GitHub snapshot lacks the original CI workflow. [Read the known limitation](docs/RELEASES.md) before interpreting a full test run. Use synthetic records and an isolated database for integration tests.

**Proprietary software.** Public visibility does not grant a license to reuse the code. See [LICENSE](LICENSE). Use [private reporting](SECURITY.md) for sensitive issues. Never post a customer record, database export or credential in an issue or pull request.
