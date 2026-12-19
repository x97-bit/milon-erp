# Boosthis integration for Milon ERP

**Date:** 30 September 2026  
**Author:** Manus AI

## Result

Milon ERP now includes the official **Boosthis Website** and **Boosthis Node.js/Express** runtimes. Both runtimes report under the same Boosthis project, **Milon ERP Production**. The integration is enabled only in production builds so development traffic, Vite module requests, and automated test traffic do not distort the production baseline.

The browser runtime measures page responsiveness, Web Vitals, navigation, failed outbound calls, and privacy-safe crash signatures. The Node runtime measures Express route timing, event-loop health, memory pressure, garbage collection, open handles, failures, and process health. Boosthis can therefore show both sides of a user action rather than treating the frontend and backend as unrelated systems.[1] [2]

## Security and privacy controls

The runtime uses a **published-app (`ship`) key**. Boosthis describes this credential as able to register and upload measurements while reading nothing back. This is the appropriate scope for a credential that must be present in a browser bundle.[3]

The first integration used a broader AI/read-capable key. Boosthis detected that scope mismatch in its dashboard. The application was moved to a new `ship` key before release. The new key and both stable install identifiers are stored in WebDev environment secrets and are not committed to Git. A repository scan confirmed that the only plaintext copy is in the local, Git-ignored WebDev configuration file.

The customer-facing Boosthis bubble is disabled. Both runtimes request reduced telemetry with `issuesOnly: true`. Full telemetry overrides were switched off in the Boosthis dashboard. Page-map transmission and detailed crash text are disabled. The browser runtime performs explicit consent registration, and the Node runtime does not mount the optional `/_boosthis` dashboard.

## Performance-safe implementation

The browser runtime is dynamically imported after React renders and the browser becomes idle. It is absent from development and test sessions. The Node runtime is also production-only and is installed before Express application middleware so real production routes are timed correctly.

Boosthis is bundled into the server output by a dedicated esbuild script. The official vendor sources remain byte-for-byte intact. A SHA-256 verification script checks all **205 vendor files** before release and in GitHub Actions.

## Live verification

The limited production key was accepted by the Boosthis API for both stable runtime identifiers. A real production build then confirmed:

- the Node runtime started under the limited key and uploaded route measurements;
- the Website runtime loaded as a lazy chunk and called `/api/installs/consent` plus entitlement checks;
- the browser stored its registration state for the stable install identifier;
- the dashboard recognized the Website kit as `1.0.0-alpha.130` and the Node kit as `1.0.0-alpha.187`;
- both runtime rows use reduced telemetry, and the new project key is labelled **“for published apps · reads nothing back.”**

The first Node snapshot contained roughly one hundred synthetic verification requests. It is not a production performance baseline. Boosthis correctly states that it needs more representative traffic and completed days before it can judge trends. Early development-only warnings were therefore not treated as product defects. The integration now excludes development sessions so future readings represent the deployed application.

## Additional security repair

The release audit detected newly published advisories in transitive dependencies used by ExcelJS and `express-rate-limit`. The workspace now pins patched versions of `brace-expansion` and `ip-address`. The production dependency audit reports **no known vulnerabilities**.

## Validation

The final release gate passed:

- official Boosthis kit integrity: **205 files verified**;
- TypeScript: passed;
- Vitest: **126 files, 756 tests passed**;
- production build: passed;
- production dependency audit: **no known vulnerabilities**;
- Git whitespace validation: passed;
- plaintext key scan: no credential is tracked by Git.

## Account cleanup completed

After explicit approval, the previous broad AI/read-capable key and the already-rotated original key were both revoked. A fresh dashboard check showed both old fingerprints as **revoked** and removed the obsolete Milon ERP project from the active-project count. The limited **Milon ERP Production** `ship` key remains active with its Website and Node registrations, so the published application is unaffected.

## References

[1]: https://www.boosthis.com/docs/what-boosthis-adds "What Boosthis adds"
[2]: https://www.boosthis.com/docs/before-you-install "Before you install Boosthis"
[3]: https://www.boosthis.com/dashboard "Boosthis dashboard and project-key scope guidance"
[4]: https://www.boosthis.com/docs/connect-your-ai "Connect Boosthis to an AI tool"
