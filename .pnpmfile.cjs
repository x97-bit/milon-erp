/**
 * Security-only dependency metadata corrections.
 *
 * Express 4.22.2 and body-parser 1.20.6 restrict qs to the vulnerable 6.15.x
 * line although qs 6.16.0 is API-compatible. ExcelJS 4.4.0 only uses uuid.v4,
 * which remains available in uuid 11.1.1. Keep these corrections narrow and
 * remove them when the parent packages publish compatible dependency ranges.
 *
 * 2026-10-17: Express 4.22.2 allows proxy-addr ~2.0.7 and wait-on 9.1.0 allows
 * joi ^18.2.3, but the lockfile kept the vulnerable proxy-addr 2.0.7
 * (GHSA-jqcg-44mw-7w3h) and joi 18.2.8. Pin the patched releases inside those
 * same ranges so every install resolves them.
 *
 * 2026-10-21: axios 1.20.0 allows follow-redirects ^1.16.0 but the lockfile kept
 * 1.16.0 (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c). Pin the patched 1.16.1
 * inside the same range.
 *
 * 2026-10-21: @tensorflow/tfjs 4.22.0 (face engine ported from Dawam) lists
 * argparse 1.x only for an unused CLI; argparse 1.x pulls sprintf-js 1.0.3
 * (GHSA-hp3w-g68c-fv3c, no patched release). No tfjs file requires argparse,
 * so drop that one dependency edge.
 *
 * 2026-10-21: @simplewebauthn/server 13.3.3 (^2.6.0), @peculiar/x509 (^2.6.0)
 * and webcrypto-core (^2.7.0) kept @peculiar/asn1-schema 2.9.4 while
 * @peculiar/asn1-ecc 2.11.0 requires ^2.11.0. Two copies keep two schema
 * registries, so passkey sign-in failed with "Cannot get schema for
 * 'ECDSASigValue' target". Narrow every caller to ^2.11.0 (inside each
 * original range) so a single copy is installed.
 *
 * 2026-10-23: The registry audit flags DOMPurify 3.4.16 and ip-address 10.7.1.
 * Pin 3.4.17 inside jsPDF's optional ^3.3.1 dependency and 10.7.4 inside
 * express-rate-limit's ^10.2.0 dependency, without changing their parents.
 *
 * 2026-10-24: body-parser GHSA-27r3-jxmh-p828 is fixed in 1.20.9.
 * Keep Express 4's existing ~1.20.5 range and select the patched 1.x release.
 *
 * 2026-10-31: audited follow-redirects 1.16.2, joi 18.3.1 and qs 6.16.1
 * patch GHSA-mrwp-f3q8-3g9p, GHSA-4528-x5fx-h6hg and GHSA-6pq8-jhm2-2vcw.
 * Keep the existing parent packages and narrow only these dependency edges.
 */
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === "express" && pkg.version === "4.22.2" && pkg.dependencies?.qs) {
        pkg.dependencies.qs = "6.16.1";
      }
      if (pkg.name === "express" && pkg.version === "4.22.2" && pkg.dependencies?.["body-parser"] === "~1.20.5") {
        pkg.dependencies["body-parser"] = "1.20.9";
      }
      if (pkg.name === "body-parser" && ["1.20.6", "1.20.9"].includes(pkg.version) && pkg.dependencies?.qs) {
        pkg.dependencies.qs = "6.16.1";
      }
      if (pkg.name === "exceljs" && pkg.version === "4.4.0" && pkg.dependencies?.uuid) {
        pkg.dependencies.uuid = "11.1.1";
      }
      if (pkg.name === "express" && pkg.version === "4.22.2" && pkg.dependencies?.["proxy-addr"]) {
        pkg.dependencies["proxy-addr"] = "2.0.8";
      }
      if (pkg.name === "wait-on" && pkg.dependencies?.joi === "^18.2.3") {
        pkg.dependencies.joi = "18.3.1";
      }
      if (pkg.name === "@hookform/resolvers" && pkg.peerDependencies?.joi) {
        pkg.peerDependencies.joi = "18.3.1";
      }
      if (pkg.name === "axios" && pkg.dependencies?.["follow-redirects"] === "^1.16.0") {
        pkg.dependencies["follow-redirects"] = "1.16.2";
      }
      if (pkg.name === "jspdf" && pkg.version === "4.2.1" && pkg.optionalDependencies?.dompurify === "^3.3.1") {
        pkg.optionalDependencies.dompurify = "3.4.17";
      }
      if (pkg.name === "express-rate-limit" && pkg.version === "8.7.0" && pkg.dependencies?.["ip-address"] === "^10.2.0") {
        pkg.dependencies["ip-address"] = "10.7.4";
      }
      if (pkg.name === "@tensorflow/tfjs" && pkg.version === "4.22.0" && pkg.dependencies?.argparse) {
        delete pkg.dependencies.argparse;
      }
      const asn1Schema = pkg.dependencies?.["@peculiar/asn1-schema"];
      if (pkg.name?.startsWith("@peculiar/") || pkg.name === "@simplewebauthn/server" || pkg.name === "webcrypto-core") {
        if (asn1Schema && /^\^2\.(6|7|8|9|10)\.\d+$/.test(asn1Schema)) {
          pkg.dependencies["@peculiar/asn1-schema"] = "^2.11.0";
        }
      }
      return pkg;
    },
  },
};
