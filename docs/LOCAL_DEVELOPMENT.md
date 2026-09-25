# Local development and safe review

[Overview](../README.md) · [العربية](../README.ar.md) · [Architecture](ARCHITECTURE.md) · [Checks](VALIDATION.md)

There are two different tasks: **reviewing/building the source without services**, and **running a store against a development database**. Do not treat a successful build as a completed database setup.

## 1. Prerequisites

- Authorized access to this private repository and Git.
- **Node.js 22.12+ on the Node 22 line**; the recorded environment was Node 22.13.0 on Linux.
- **pnpm 10.4.1**, as pinned in [package.json](../package.json). The separate `pnpm` development dependency resolves to a different version in the lockfile; use the `packageManager` pin for installation.
- For interactive workflows only: an approved, disposable **MySQL-compatible development database** with a reviewed schema and synthetic store/user records. TiDB compatibility is referenced by the project history but was not integration-tested here.
- Optional local Redis for cache behavior. The source attempts localhost even when `REDIS_URL` is absent, then has an in-memory fallback; absence is not a no-network switch.

The build and start scripts use POSIX environment-variable syntax. Use a Linux/macOS shell or an appropriate Windows development shell; native Windows execution of every script has not been verified.

## 2. Start with service-free checks

Use a clean clone with no `.env`, `.env.local` or inherited database/service credentials. Vite reads root environment files during builds, and some runtime imports load dotenv.

```bash
pnpm --version # expected: 10.4.1
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm build
```

`--ignore-scripts` intentionally prevents dependency lifecycle execution, including Electron binary setup. It does **not** establish that desktop packaging is usable. Do not run `pnpm approve-builds` or rebuild all dependencies as a blanket workaround.

### If pnpm/Corepack cannot start

The recorded environment's Corepack failed with `Cannot find matching keyid` before installation. A same-version alternative succeeded without disabling integrity checks:

```bash
npm exec --yes --package=pnpm@10.4.1 -- pnpm install --frozen-lockfile --ignore-scripts
```

This downloads the pinned package-manager tool, not a new project dependency version. Preserve `pnpm-lock.yaml`; do not use `--no-frozen-lockfile`, suppress signature verification, or upgrade packages just to obtain a passing check.

Follow [Validation](VALIDATION.md) for the service-free test selection. **Do not run bare `pnpm test` yet**: its default Vitest configuration includes database-writing tests and a Redis connection test.

## 3. Configure an interactive development environment

This part was **source-reviewed, not end-to-end exercised** during the repository review.

1. Have the maintainer provision a separate local development database, review its schema/migrations and arrange a synthetic store and login. No verified first-run bootstrap or guaranteed demo credentials are shipped.
2. Only after that, copy the example:

   ```bash
   cp .env.example .env
   ```

3. Replace the local database password placeholder. Generate a unique local JWT secret and store it only in `.env`:

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

4. Leave external integrations blank unless a separately approved development integration is needed. Never copy a production environment or export into this clone.
5. Ensure the intended environment is loaded **before** server modules initialize their database pool. `server/db.ts` reads `process.env` at module evaluation; merely pointing Vite at `.env` is not enough to assume every spawned process receives it. A Node 22 command that preloads `.env` for Vite and its child API process is:

   ```bash
   node --env-file=.env ./node_modules/vite/bin/vite.js --host 127.0.0.1
   ```

   This is the same Vite entry used by `pnpm dev`, with explicit environment preloading and a loopback frontend host. The API process still uses its existing listen behavior; use a trusted machine/network, not a publicly exposed sandbox. No network-isolation guarantee is implied by the frontend flag.

6. Open `http://localhost:3000` only in that approved local environment. Vite can choose another frontend port if 3000 is occupied; the API proxy expects port **3001**. Keep both ports free because other development paths assume 3000.

`pnpm dev` runs `vite --host`: it starts the API automatically and binds the frontend to all interfaces. It is **not** a frontend-only preview. Do not launch it during a no-services review.

### Environment reference

| Variable                                                         | Consumer and meaning                                             | Local-review guidance                                                                                                                |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                   | `server/db.ts`, `drizzle.config.ts`: MySQL-compatible connection | Required for real store operations; disposable local database only                                                                   |
| `JWT_SECRET`                                                     | `server/auth.ts`; also encryption utilities                      | Fresh local secret; required when issuing/verifying sessions; never a `VITE_*` value                                                 |
| `NODE_ENV`                                                       | Server mode, cookie/security and client-serving behavior         | `development` for local interaction; checks need no application environment                                                          |
| `PORT`                                                           | `server/index.ts`                                                | Defaults to 3001; Vite's API plugin explicitly sets 3001                                                                             |
| `APP_URL`                                                        | Server CORS in production and generated links                    | Local frontend origin in `.env.example`; not a deployment instruction                                                                |
| `REDIS_URL`                                                      | Redis helpers and cache                                          | Optional local cache; unset still attempts localhost                                                                                 |
| `BUILT_IN_FORGE_API_URL`, `BUILT_IN_FORGE_API_KEY`               | Storage, notifications and platform helpers                      | Server-only; leave blank for source review. Related operations will be unavailable                                                   |
| `VITE_ANALYTICS_ENDPOINT`, `VITE_ANALYTICS_WEBSITE_ID`           | `client/index.html`                                              | Optional browser-facing analytics configuration. Missing values produce known build warnings; blank values do not disable the script |
| `VITE_FRONTEND_FORGE_API_URL`, `VITE_FRONTEND_FORGE_API_KEY`     | `client/src/components/Map.tsx`                                  | Browser-exposed map integration; only restricted public-client credentials, if used                                                  |
| `OAUTH_SERVER_URL`, `VITE_APP_ID`, `OWNER_OPEN_ID`, `OWNER_NAME` | `server/_core/env.ts` compatibility fields                       | Not prerequisites for the active username/password login path                                                                        |

All `VITE_*` variables can be embedded in browser assets. Never put server keys in them. Existing pages also reference external assets; this is not a guaranteed offline application. Review outbound requests before an interactive demonstration.

## 4. Commands and side effects

Commands below are defined by [package.json](../package.json); listing a command is **not** evidence it was run.

| Command                                           | What it actually does                            | Boundary                                                                                 |
| ------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `pnpm check`                                      | `tsc --noEmit`                                   | No server start; test files are excluded by `tsconfig.json`                              |
| `pnpm build`                                      | Vite browser bundle, then esbuild backend bundle | Writes ignored `dist/`; does not migrate or test the database                            |
| `pnpm test`                                       | All `server/**/*.test.ts` through Vitest         | Includes service-dependent, database-writing tests                                       |
| `pnpm dev`                                        | Vite plus spawned Express API                    | Requires local runtime setup; not static preview                                         |
| `pnpm preview`                                    | Vite preview of browser output                   | Not the complete API-backed application                                                  |
| `pnpm start`                                      | Production-mode `node dist/index.js`             | Needs build output, runtime packages and correctly preloaded environment                 |
| `pnpm db:push`                                    | `drizzle-kit generate && drizzle-kit migrate`    | **Changes database state** and may generate migration files; not a harmless schema check |
| `pnpm format`                                     | Prettier `--write .`                             | Broad rewrite; format only intended files for focused changes                            |
| `pnpm electron:dev`                               | Starts development stack and Electron            | Binary/development setup required; not validated here                                    |
| `pnpm electron:build` / `pnpm electron:build:dir` | Build plus Windows electron-builder targets      | Not validated; icon resources and production URL need review                             |

For a separately approved local production-mode smoke test, `NODE_ENV=production node --env-file=.env dist/index.js` explicitly preloads the environment. It starts the API and is **not** part of service-free validation. Do not infer that deployment, TLS, proxy trust or scheduling has been configured.

## 5. Database and operational safety

- [drizzle.config.ts](../drizzle.config.ts) points at `drizzle/schema.ts` and `drizzle/migrations`. Files such as `schema-fixed.ts` and `schema.ts.backup` are not the configured schema source.
- Review migration order, historical snapshots and compatibility before applying anything to a new database. This review did not prove clean-database migration success.
- `migrate-manual.mjs`, `seed-products.mjs`, `list_tables.mjs` and files under `scripts/maintenance/` are **not** the recommended getting-started path. Inspect each utility and its data provenance before any separately authorized use.
- Existing reference/seed data is not a certified synthetic demo dataset. Never reuse it in interview materials without a privacy review.
- Do not call scheduled backup, warranty, subscription or notification endpoints during setup. A callback route does not prove a scheduler is installed.

## 6. Troubleshooting without weakening safeguards

| Symptom                           | Next step                                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Corepack key-ID failure           | Use the pinned fallback above or repair the local toolchain separately; retain signature verification              |
| Login unavailable                 | Confirm local database/schema/user provisioning and `JWT_SECRET`; there is no documented universal demo login      |
| Database URL seemingly ignored    | Check environment preloading before module imports; do not log the connection string                               |
| Redis connection warnings         | Confirm local Redis configuration; do not borrow a production Redis URL                                            |
| Analytics or bundle-size warnings | Read [Validation](VALIDATION.md); these are known build warnings, not grounds to change unrelated runtime behavior |
| Electron fails after install      | Lifecycle scripts were intentionally disabled; desktop packaging is a separate reviewed task                       |

## ملخص الإعداد بالعربية

ابدأ بالتثبيت المقفل وفحص الأنواع والبناء دون ملف بيئة أو مفاتيح خدمات. تشغيل المتجر يحتاج قاعدة تطوير منفصلة ومخططًا وحسابًا اصطناعيًا يجهزهما المسؤول؛ لا توجد تهيئة أولية مثبتة أو كلمة مرور عامة. عند التشغيل المحلي حمّل `.env` قبل إنشاء اتصال قاعدة البيانات، ولا تخلط بين `pnpm preview` وAPI كامل. أمر `db:push` ينشئ ترحيلات ويطبقها فعليًا، ومجموعة `pnpm test` الكاملة تتضمن اختبارات تكتب في قاعدة البيانات. لا تستخدم أيًا منها على الإنتاج.
