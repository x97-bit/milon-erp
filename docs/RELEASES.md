# سجل إصدارات الويب | Web release register

[المصدر المنشور](https://github.com/x97-bit/milon-erp/tree/production/live) · [الوسوم](https://github.com/x97-bit/milon-erp/tags) · [سياسة الفروع](../CONTRIBUTING.md)

يحدّد كل وسم نسخة ثابتة من مصدر GitHub. يشير `production/live` إلى آخر نسخة تحقّق الفريق من نشرها. معرّف المصدر الذي بُني على أساسه التطبيق يختلف عن معرّف التزام GitHub بسبب اختلاف سجل المستودعين وملف تشغيل الفحوص.

| Tag | GitHub commit | Source ID | Scope |
| --- | --- | --- | --- |
| [web-2026.12.19-1615fa6](https://github.com/x97-bit/milon-erp/tree/web-2026.12.19-1615fa6) | [e070eeb](https://github.com/x97-bit/milon-erp/commit/e070eebfa8eec48cf9cf828995a6e6649486a681) | `1615fa6` | Duo orientation, public tour, clearer benefit cards and matching sign-in page |
| [web-2026.12.19-e5a20ce](https://github.com/x97-bit/milon-erp/tree/web-2026.12.19-e5a20ce) | [b39f50b](https://github.com/x97-bit/milon-erp/commit/b39f50ba24e08ccadfd0774b4378175114eb70f8) | `e5a20ce` | Shared loading indicator, light and dark themes, reduced motion |
| [web-2026.12.19-d784afa](https://github.com/x97-bit/milon-erp/tree/web-2026.12.19-d784afa) | [826d1af](https://github.com/x97-bit/milon-erp/commit/826d1af967fec5d482c2d6028950086bbbb51a56) | `d784afa` | RC2: returns, installments, reconciliation, business dates and installation checks |
| [web-2026.12.18-7f15435](https://github.com/x97-bit/milon-erp/tree/web-2026.12.18-7f15435) | [a8f406a](https://github.com/x97-bit/milon-erp/commit/a8f406ac24ac35dea85c817b52f79b4e6faeb8da) | `7f15435` | Warranty numbering and linked customer statistics |
| [web-2026.12.18-5215b25](https://github.com/x97-bit/milon-erp/tree/web-2026.12.18-5215b25) | [98453b1](https://github.com/x97-bit/milon-erp/commit/98453b133928e48948ed8f5e1e192c40fcdcd48e) | `5215b25` | ERP audit corrections |

[baseline-2026.10.04](https://github.com/x97-bit/milon-erp/tree/baseline-2026.10.04) preserves the earlier `main` and [historical portfolio walkthrough](https://github.com/x97-bit/milon-erp/blob/baseline-2026.10.04/docs/PORTFOLIO.md). It is not the current deployment.

## Public tour and sign-in · 19 December 2026, Baghdad

نُشر الإصدار الساعة **06:05:38 بتوقيت بغداد**. عند فتح جهاز Duo تظهر الشاشة بالاتجاه الصحيح. أزيل زر «افتح مساحة العمل» من موضعيه، ووُحّدت ألوان تسجيل الدخول مع الرئيسية. ارتفع تباين عناوين البطاقات الثلاث من 1.09:1 إلى 14.93:1 والوصف من 1.81:1 إلى 11.48:1.

- Build source: `1615fa66c35d79630fc6b5f3518b83767d938a99`. Includes the loading placeholder fix and the tour and palette changes since `e5a20ce`. Backend, worker, server dependencies and database schema are unchanged. The optional [tour build](../cinema/) has its own lockfile.
- Before deployment: 271 focused tests in 21 files passed, along with TypeScript and Vite. This was not a full-suite or GitHub Actions run.
- After deployment: 16 HTML routes and 317 current or retained assets passed checks on each origin, with eight healthy rounds. Chromium covered WebGL, touch fallback and reduced motion. Contrast checks covered Arabic, Sorani and English at 390 and 1366 px. No physical iPhone or authenticated store test was performed.

## X-Milon loading indicator · 19 December 2026, Baghdad

The web update went live at **03:33:45 Baghdad time** from source `e5a20cee151f2ba722d7c42e5debc72b18ff880d`. The shared SVG animates the X and two arcs in a 1.6-second cycle. It stays still when users request reduced motion and disappears as soon as content is ready. The backend, worker, dependencies and schema did not change from RC2.

- Before deployment, 492 focused tests in 18 files passed, along with TypeScript and the production build. Isolated Chromium checks covered Arabic, Kurdish and English. This was not a full-suite or GitHub Actions run.
- After deployment, 16 HTML routes and 318 current or retained assets passed checks locally and over HTTPS. Eight health rounds passed. Playwright checked the public home and sign-in pages at 390 and 1366 px without signing in or submitting a store transaction.

## RC2 · 19 December 2026, Baghdad

**Web deployment verified at 01:46:49 Baghdad time.** The application source ID was `d784afae6f912d5d9f4e67a499da5da8a30c0664`. The public snapshot matches the 188 changed paths. The web release changed the frontend and backend. It did not run a production schema migration or change the dependency lockfile.

| Check | Evidence and limits |
| --- | --- |
| Full source before mirroring | 8,694 passed, 0 failed and 418 skipped. These figures describe the original build source, not a GitHub Actions run. |
| Isolated MySQL 8.0.46 | All 368 cases passed, including 39 previously skipped cases. These 368 overlap with the 418 above. The other 50 are outside this MySQL run. This is not a TiDB acceptance test. |
| After installation | Eight successful health rounds. The home and sign-in pages rendered at 390 and 1366 px. No live store transaction was submitted for testing. |

The [RC2 lab report](RC2_AR.md) predates these deployment checks. Its original assessment stays in the record. A historical tag preserves source, not customer data. Never use it as an automatic financial rollback after new postings. Review carrier settlements and return allocations first.

## GitHub mirror limitation

The GitHub App could not write `.github/workflows/quality.yml`. This file is missing from the web snapshots and `main` at the time of this entry. [The containment test](../server/platformContainmentContract.test.ts) reads it directly. A clone without that file cannot reproduce the full-source result. Restore the reviewed workflow through an authorized maintainer before asserting full CI coverage. Do not skip or weaken the test.

## Recording the next release

After an approved deployment, compare the installed source ID and the GitHub tree. Record any differences, link the verified commit, and create `web-YYYY.MM.DD-<source7>` using the Baghdad release date. Advance `production/live` only to a verified descendant. If histories diverge, review the differences instead of forcing the pointer. Keep previous tags intact. Publish the verified release with its guides on `stable` as a snapshot, not a merge from development. Keep the full integration history on `main`.
