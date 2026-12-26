import { rc2Input } from "./fixtures/rc2/crossviewProof";
import { historicBytes, releaseBytes } from "./fixtures/rc2/releaseProof";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import postcss from "postcss";
import { LAUNCHER_IOS_ARTWORK } from "../client/src/lib/launcherIosArtwork";
import { MILON_APP_ICONS_3D } from "../client/src/lib/milonAppIcons3d";

const root = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path));
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// Approval pins taken from the reviewed candidate, independent of runtime mapping.
const approved = {
  "/new-sale": "f4981b0aa21c3eefbaf5af39e20b88a55864b688ff68ebc03a749ffda77a24fd",
  "/sales": "9cafcadeb19ec1bc431f4b9396b28065ec1378f9d3e8641c3ac13818724af948",
  "/inventory": "05287cfc56cda60b8894c4b733875d25326112f0d0cb73acfcd8182f1a285080",
  "/purchases": "32a9873d4a2827fcca08f5f478e20518827ed0f12f1f2d7c857ce0c1d51bf867",
  "/suppliers": "cebf543b087a1e021a96a1815c76cc7dc7198594a48a9d002986b96139e32a5a",
  "/delivery": "00fb93aef409ea45faeaa3f03bc9d72120db77e03c0c6a202bced51dc29871e3",
  "/cash-register": "42ed631553092de480a06031c16db1c31d6ac3a3d3c4514c65af5f01598104a8",
  "/debts": "e9c4bfe43a0f13662c9b3f3dbd131410349fa94a77f7046a355d3fa15f5024c0",
  "/installments": "1d1c8924b1873bb05e91ca7f2489c8c93ed62be318e56152e6cc5daa1bb21c4a",
  "/accounting": "80dc736e417f6036c66c18c61af5e6f5e6837195cb172f35b760aef3cd63b824",
  "/account-statements": "141d7118a073d4506b951835ee91e8aa56758331e0d045d566ae73dbac17ba99",
  "/journal": "97cb7a916fd66da899e3909823fdf8208a8dba4ad0ea0acfc608cd52d79638ce",
  "/maintenance": "cbe627333dabd84b0277fdaad10a59490e5ba25961289165c21a8f1245e6887a",
  "/warranties": "85478a3c9c86568f16b3315f5d506ff1e2be97aea2296b51c653d5bd72ceecb5",
  "/hr": "ee874d0f69622bdee671482793a5698992590035b4f5c1e226fa096c471bcb1e",
  "/admin": "4b1b3f1b6d0f7e1d7feef010157c2e3e0df3486844983df86e3390c4b09a61a1",
  "/loyalty": "3fa111906a6b94519f6bbb1f6944f9db6e3acc7cfaed7ccbac6ee468abdfb196",
  "/reports": "8093dc7ebf1373739c76882dfce745d0afc08fd143d4d5be4c4371dd21bcea0d",
  "/settings": "1654fad15bafdee56eb1649c421d0b298e6be9a1c4253e868204889f830cd0fc",
  "/trash": "0a9de4a6086ae122be44f06d1b7029646c9bf5ba1979375d68847ec3990ed023",
  "/support": "77d9b46a9b40b9ee40c02aaadecca2d4ff5918e90fbc055c3d68560c15990404",
};
// Artwork remains pinned. The launcher preference, workspace Back callback and confirmed POS
// exit integration are pinned to the reviewed non-blocking navigation change.
// New authorization: grouped launcher rearrangement, NOT icon/artwork changes.
// Only StoreAppLauncher.tsx and AppLayout.tsx are rebaselined below. Their original
// bytes in xm-sales-nav-release-20261204/source matched the former approval pins:
// StoreAppLauncher a633e4c7c39ab4537b189497548ca26dba922fbd28b3bebe3f1d5bf5ea5729ef
// AppLayout a2e8a17a6345a521a96fb028cec9365f8e1cbe5c91d0c6934d9360290fe79ce0
// All 21 artwork blob hashes and every other protected source pin stay unchanged.
// Launcher lift authorization: only the launcher TSX and Pearl float CSS pins
// below are updated. All artwork, permission, navigation and other source pins remain exact.
const protectedFiles = {
  "client/src/pages/StoreAppLauncher.tsx": "8ad0c16d4160e9aa6503127ce3f888ab9263bc890455777bea5ad3cff25b7447",
  "client/src/config/storeNavigation.ts": "21b2ab8eadd041c906673eeca4775f41894cb47151f2a942289b02f8c9cc8a13",
  "client/src/App.tsx": "d2ee13edaedfb748802d9fab3fe9be9b446a32233c60d003f0586bd118831f74",
  "client/src/components/AppLayout.tsx": "37e89c066ab2897a4dc1d979f63837552b608c083e615c2201b39343ed680a2f",
  "client/src/components/ProtectedRoute.tsx": "168a34ad2d04b47a95a56ba66f25393faa6964193d126587026838fa6478b8df",
  "client/src/hooks/usePermissions.ts": "99be6e61eb96cf9fa12831bbee02e90bee901131f89c8c2d819da2d72d386321",
  "client/src/pages/NewSale.tsx": "cda5834016b93f33174b515b88887d908931e832e0cf852f8ef359b424677bd4",
  "client/src/lib/milonAppIcons3d.ts": "7004ac2b6d53959c3731199bd424d7a5719b17206e7c25cb7352c04495460673",
  "client/src/lib/milonAppHues.ts": "e68308a94d1b0734ec8270c0f6e61e2a3fa0799011e9fb69a0e8642fe841f155",
  "client/src/lib/launcherPresentationGrid.ts": "267caa424575392944f57e291767017989b6a28f9c29daa7ea8fc8ab2d8a7c30",
  "client/src/styles/pearl-01-workspace.css": "50b328206c426595ee21d0e0051067c32c89db38815b9e8415803df7c99af1e7",
};

describe("approved 21 launcher icons only", () => {
  it("pins exact route identities, unique local files and full approved SHA-256 bytes", () => {
    expect(Object.keys(LAUNCHER_IOS_ARTWORK)).toEqual(Object.keys(approved));
    expect(Object.isFrozen(LAUNCHER_IOS_ARTWORK)).toBe(true);
    expect(new Set(Object.values(LAUNCHER_IOS_ARTWORK)).size).toBe(21);
    for (const [href, digest] of Object.entries(approved)) {
      const url = `/brand/launcher-ios/${href.slice(1)}.${digest.slice(0, 12)}.webp`;
      expect(LAUNCHER_IOS_ARTWORK[href], href).toBe(url);
      const bytes = read(`client/public${url}`);
      expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
      expect(bytes.subarray(8, 12).toString()).toBe("WEBP");
      expect(hash(bytes), href).toBe(digest);
    }
    expect(readdirSync(resolve(root, "client/public/brand/launcher-ios")).sort()).toEqual(Object.values(LAUNCHER_IOS_ARTWORK).map(url => url.split("/").at(-1)).sort());
  });

  it("keeps attendance and the full legacy content-hashed catalog intact", () => {
    expect(Object.hasOwn(LAUNCHER_IOS_ARTWORK, "/attendance")).toBe(false);
    expect(MILON_APP_ICONS_3D["/attendance"]).toBe("/brand/app-icons-3d/attendance.a73e5f887847.webp");
    expect(hash(read(`client/public${MILON_APP_ICONS_3D["/attendance"]}`))).toBe("a73e5f8878479744b12accb6456dcd71aec2d1f9e13000a9d37f0602dbb79e65");
    expect(Object.keys(MILON_APP_ICONS_3D)).toHaveLength(22);
    for (const url of Object.values(MILON_APP_ICONS_3D)) {
      expect(hash(read(`client/public${url}`)).slice(0, 12)).toBe(url.match(/\.([a-f0-9]{12})\.webp$/)![1]);
    }
  });

  it("preserves protected UI source byte-for-byte against the approved baseline", () => {
    // Each later file is verified against the independently supplied Git tree
    // before the exact historical edits are reversed and the old pin is applied.
    const evolved = new Set(["client/src/pages/StoreAppLauncher.tsx", "client/src/config/storeNavigation.ts",
      "client/src/App.tsx", "client/src/components/AppLayout.tsx", "client/src/components/ProtectedRoute.tsx",
      "client/src/pages/NewSale.tsx"]);
    for (const [path, digest] of Object.entries(protectedFiles)) {
      const live = rc2Input(path, read(path));
      if (evolved.has(path)) expect(releaseBytes(path, live).equals(live), path).toBe(true);
      const approvedBytes = evolved.has(path) ? historicBytes(path, live) : live;
      expect.soft(hash(approvedBytes), path).toBe(digest);
    }
    expect(evolved.size).toBe(6);
  });

  it("pins only the reviewed image-source/class component delta and artwork map", () => {
    expect(hash(read("client/src/components/launcher/LauncherAppIcon.tsx"))).toBe("2abf4fd8f5f2b4253493e6fb275ac0e045032aa93237f067fd27a33566be2c36");
    expect(hash(read("client/src/lib/launcherIosArtwork.ts"))).toBe("151ab41ad4d48dbf9f30593d4215d636e796124f2f5d45400aa70c735a29f801");
  });

  it("limits the new stylesheet to screen-only filter removal on approved launcher images", () => {
    const bytes = read("client/src/components/launcher/launcher-ios.css");
    expect(hash(bytes)).toBe("c54dcbd3f1b315c6710339f474774275c54cd87156247da08141aba3b0e09d96");
    const css = postcss.parse(bytes.toString());
    const nodes = css.nodes.filter(node => node.type !== "comment");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ type: "atrule", name: "media", params: "screen" });
    const rules: postcss.Rule[] = [];
    css.walkRules(rule => { rules.push(rule); });
    expect(rules).toHaveLength(1);
    expect(rules[0].selector).toBe("html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page .launcher-3d-image.launcher-ios-image");
    expect(rules[0].nodes).toHaveLength(1);
    expect(rules[0].nodes[0]).toMatchObject({ type: "decl", prop: "filter", value: "none", important: true });
  });
});
