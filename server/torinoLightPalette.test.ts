import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import postcss from "postcss";
import { beforeAll, describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");
const palette = source("client/src/styles/torino-light-palette.css");
// App's static CSS is evaluated before main's remaining dependencies. Lazy
// workspace/route CSS then follows. Replay both route orders: loaded CSS persists.
const staticFiles = [
  "counter-system", "milon-unified-screen", "milon-v3", "milon-identity",
  "xm-platform-brand", "xm-trellis-interactions", "torino-controls", "torino-feedback",
];
const lazyFiles = [
  "workspace", "workspace-palette", "pearl-system",
  "dark-fix-admin", "dark-fix-branch", "dark-fix-hr", "dark-fix-maintenance",
  "dark-fix-money", "dark-fix-purchases", "dark-fix-sales", "dark-fix-shared",
  "dark-fix-stock", "dark-fix-agent", "workspace-navigation",
  "workspace-launcher-header", "torino-navigation", "pearl-08-debts",
  "pearl-09-statements", "pearl-07-cash", "reports-hub",
  "admin-brand-shell", "admin-brand-home", "public-secondary",
];
function safeCss(files: string[]) {
  const tree = postcss.parse(files.map(name => source(`client/src/styles/${name}.css`)).join("\n"));
  tree.walkAtRules(rule => { if (["font-face", "import", "source"].includes(rule.name)) rule.remove(); });
  tree.walkDecls(decl => { decl.value = decl.value.replace(/url\([^)]*\)/g, "none"); });
  return tree.toString();
}
// These fixture-only utility definitions mirror the exact existing Tailwind
// class contracts; native Chrome evaluates all real CSS layers/nesting/cascade.
const utilities = `@layer utilities {
  [class~="bg-primary"] { background-color: var(--primary); }
  [class~="text-primary-foreground"] { color: var(--primary-foreground); }
  [class~="text-destructive"] { color: var(--destructive); }
  [class~="bg-destructive"] { background-color: var(--destructive); }
  [class~="text-white"] { color: white; }
  [class~="text-[#18283E]"] { color: #18283e; }
  [class~="text-[#5D6A7A]"] { color: #5d6a7a; }
  [class~="text-[#25634A]"] { color: #25634a; }
  [class~="text-[#815800]"] { color: #815800; }
  [class~="bg-[#F5F6F8]"] { background-color: #f5f6f8; }
  [class~="bg-[#FFFFFF]"] { background-color: white; }
  [class~="border-[#18283E]/15"] { border: 1px solid rgb(24 40 62 / .15); }
  [class~="border-[var(--milon-success)]"] { border: 1px solid var(--milon-success); }
  [class~="border-[var(--milon-warning)]"] { border: 1px solid var(--milon-warning); }
  [class~="text-[var(--milon-success)]"] { color: var(--milon-success); }
  [class~="text-[var(--milon-warning)]"] { color: var(--milon-warning); }
  [class~="bg-[var(--milon-ground)]"] { background-color: var(--milon-ground); }
  [class~="text-[var(--milon-ink)]"] { color: var(--milon-ink); }
  [class~="bg-popover"] { background-color: var(--popover); color: var(--popover-foreground); }
}`;
const workspace = "milon-unified-screen milon-counter-active milon-workspace-active milon-pearl-active";
const markup = `<div class="counter-system pearl-scope store-workspace" id="workspace">
 <header class="pearl-topbar" id="header"></header>
 <main class="counter-workspace-main"><div class="counter-page pearl-08-finance" id="page">
  <div class="counter-panel" id="panel"></div>
  <button data-slot="button" data-variant="default" class="bg-primary text-primary-foreground" id="primary">Save</button>
  <button data-slot="button" data-variant="destructive" class="bg-destructive text-white" id="danger">Delete</button>
  <div class="pearl-08-row-actions">
   <button data-slot="button" data-variant="outline" class="border-[var(--milon-success)] text-[var(--milon-success)]" id="collect">Collect</button>
   <button data-slot="button" data-variant="outline" class="border-[var(--milon-warning)] text-[var(--milon-warning)]" id="pay">Pay</button>
  </div>
  <div class="pearl-08-tabs"><button aria-pressed="true" id="tab">All</button></div>
 </div></main></div>
 <div data-slot="select-content" class="bg-popover" id="select">Portal</div>
 <div data-slot="context-menu-content" class="bg-popover" id="context">Portal</div>
 <div data-slot="dialog-content" class="pearl-09 pearl-09-financial-dialog" id="dialog">
  <section class="bg-[#F5F6F8] border-[#18283E]/15" id="paper">
   <p class="text-[#18283E]" id="ink">Balance</p>
   <p class="text-[#5D6A7A]" id="muted">Details</p>
   <p class="text-[#25634A]" id="receivable">100 IQD</p>
   <p class="text-[#815800]" id="payable">100 USD</p>
  </section>
 </div>`;
const agentMarkup = `<div data-milon-page="AgentDashboard" id="agent"><div class="counter-page bg-[var(--milon-ground)] text-[var(--milon-ink)]" data-counter-page="agent-dashboard" id="agentPage"><button class="counter-action-primary" id="agentAction">Renew</button></div></div><div data-slot="dialog-content" id="agentDialog">Portal</div>`;
const adminMarkup = `<div class="counter-system milon-admin-shell xm-admin-brand-shell" id="admin"><div class="xm-admin-home" id="home"></div></div><div class="xm-admin-utilities" id="adminPortal"></div>`;
const posMarkup = `<div class="counter-system pearl-scope store-workspace" id="posAncestor"><div class="counter-page" id="posPage"><div class="milon-pos" id="pos"><div class="pos-header" id="posHeader"></div><button class="bb-pay" id="posPay">Pay</button><input id="posInput"></div></div></div><div class="milon-pos-dialog" data-slot="dialog-content" id="posDialog"><input id="posDialogInput"></div>`;
const cases = [
  { name: "light", html: "", body: workspace, markup, reverse: false },
  { name: "lightReverse", html: "", body: workspace, markup, reverse: true },
  { name: "dark", html: "dark", body: workspace, markup, reverse: false },
  { name: "pos", html: "", body: workspace, markup: posMarkup, reverse: false },
  { name: "agent", html: "milon-agent-scale", body: "milon-unified-screen milon-counter-active", markup: agentMarkup, reverse: false },
  { name: "admin", html: "", body: "milon-unified-screen milon-counter-active milon-admin-sizing", markup: adminMarkup, reverse: false },
  { name: "public", html: "", body: "milon-unified-screen milon-counter-active", markup: '<div class="counter-page milon-public" id="public"><button class="counter-action-primary" id="publicAction">Login</button></div>', reverse: false },
  { name: "darkAgent", html: "dark milon-agent-scale", body: "milon-unified-screen milon-counter-active", markup: agentMarkup, reverse: false },
  { name: "darkAdmin", html: "dark", body: "milon-unified-screen milon-counter-active milon-admin-sizing", markup: adminMarkup, reverse: false },
  { name: "darkPos", html: "dark", body: workspace, markup: posMarkup, reverse: false },
];
type Paint = Record<string, Record<string, string>>;
let results: Record<string, { before: Paint; after: Paint }>;
beforeAll(() => {
  const folder = mkdtempSync(resolve(process.cwd(), ".torino-palette-test-"));
  const base = utilities + safeCss(staticFiles);
  const normal = safeCss(lazyFiles), reverse = safeCss([...lazyFiles].reverse());
  const html = `<!doctype html><html><body><pre id="result"></pre><script>
    const scenarios=${JSON.stringify(cases)};
    const base=${JSON.stringify(base)}, normal=${JSON.stringify(normal)}, reverse=${JSON.stringify(reverse)}, patch=${JSON.stringify(palette)};
    const result={};
    for(const c of scenarios){result[c.name]={}; for(const enabled of [false,true]){
      const frame=document.createElement('iframe');document.body.append(frame);
      const doc=frame.contentDocument;
      doc.open();doc.write('<!doctype html><html class="'+c.html+'"><head><style>'+base+(enabled?patch:'')+(c.reverse?reverse:normal)+'</style></head><body class="'+c.body+'">'+c.markup+'</body></html>');doc.close();
      const paint={};for(const el of doc.querySelectorAll('[id]')){const s=frame.contentWindow.getComputedStyle(el);paint[el.id]={};for(const prop of ['color','background-color','border-top-color','outline-color','font-family','--milon-success','--milon-warning','--milon-danger','--counter-window','--admin-ground','--admin-ink','--xm-home-line'])paint[el.id][prop]=s.getPropertyValue(prop).trim();}
      result[c.name][enabled?'after':'before']=paint;frame.remove();
    }}
    document.querySelector('#result').textContent=JSON.stringify(result);
  </script></body></html>`;
  const file = join(folder, "fixture.html"); writeFileSync(file, html);
  try {
    const dump = execFileSync("chromium", ["--headless", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--disable-component-update", "--disable-extensions", "--no-first-run", "--host-resolver-rules=MAP * ~NOTFOUND", `--user-data-dir=${join(folder, "profile")}`, "--dump-dom", "--virtual-time-budget=1000", `file://${file}`], { encoding: "utf8", maxBuffer: 8_000_000, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });
    results = JSON.parse(dump.match(/<pre id="result">([^<]+)<\/pre>/)![1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  } finally { rmSync(folder, { recursive: true, force: true }); }
}, 70_000);

describe("Torino light palette — offline native Chromium CSS replay", () => {
  it("loads after identity/controls once and contains only screen light paint", () => {
    const main = source("client/src/main.tsx");
    expect(main.indexOf('import "./styles/torino-light-palette.css"')).toBeGreaterThan(main.indexOf('import "./styles/torino-controls.css"'));
    const tree = postcss.parse(palette); let count = 0;
    tree.walkDecls(decl => {
      count++; let owner: any = decl.parent; let screen = false, light = false;
      while (owner) { if (owner.type === "atrule" && owner.name === "media" && owner.params === "screen") screen = true; if (owner.type === "rule" && owner.selector.includes("html:not(.dark)")) light = true; owner = owner.parent; }
      expect(screen && light).toBe(true);
      expect(decl.prop).not.toMatch(/^(?:--(?:milon|counter|pearl|p09).*(?:success|warning|danger)|direction|width|height|position|transform|overflow|font-size)$/);
    });
    expect(count).toBeGreaterThan(50);
  });
  it("harmonizes the actual shell and portalled statement neutral literals", () => {
    const p = results.light.after;
    expect(p.workspace["background-color"]).toBe("rgb(245, 243, 239)");
    expect(p.header["background-color"]).toBe("rgb(255, 255, 255)");
    expect(p.paper["background-color"]).toBe("rgb(250, 248, 244)");
    expect(p.ink.color).toBe("rgb(48, 49, 52)");
    expect(p.muted.color).toBe("rgb(98, 94, 89)");
    expect(p.paper["border-top-color"]).toBe("rgb(216, 212, 205)");
    expect(p.select["background-color"]).toBe(p.dialog["background-color"]);
    expect(p.context.color).toBe(p.ink.color);
    expect(p.primary["background-color"]).toBe("rgb(174, 48, 58)");
    expect(p.tab["background-color"]).toBe("rgb(48, 49, 52)");
  });
  it("retains financial direction colors and destructive paint; restores semantic action borders", () => {
    const { before, after } = results.light;
    expect(after.receivable.color).toBe(before.receivable.color);
    expect(after.payable.color).toBe(before.payable.color);
    expect(after.danger.color).toBe(before.danger.color);
    expect(after.danger["background-color"]).toBe(before.danger["background-color"]);
    expect(after.collect["border-top-color"]).toBe(after.collect.color);
    expect(after.pay["border-top-color"]).toBe(after.pay.color);
    expect(after.collect.color).not.toBe(after.pay.color);
  });
  it("has identical paint after reversed lazy route CSS order", () => {
    expect(results.lightReverse.after).toEqual(results.light.after);
  });
  it("changes no dark, POS/portalled POS, or public paint", () => {
    for (const name of ["dark", "pos", "public", "darkAgent", "darkAdmin", "darkPos"]) expect(results[name].after).toEqual(results[name].before);
  });
  it("harmonizes only the existing authenticated agent and admin roots/portal tokens", () => {
    expect(results.agent.after.agentPage["background-color"]).toBe("rgb(245, 243, 239)");
    expect(results.agent.after.agentPage.color).toBe("rgb(48, 49, 52)");
    expect(results.agent.after.agentDialog["background-color"]).toBe("rgb(255, 255, 255)");
    expect(results.agent.after.agentAction["background-color"]).toBe("rgb(174, 48, 58)");
    expect(results.admin.after.admin["--admin-ground"]).toBe("#f5f3ef");
    expect(results.admin.after.adminPortal["--admin-ink"]).toBe("#303134");
    expect(results.admin.after.home["--xm-home-line"]).toBe("#d8d4cd");
  });
});
