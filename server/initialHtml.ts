import fs from "node:fs";
import path from "node:path";

const font = "/milon-brand/media/fe356932d23e9a9a74f667a0.woff2";
const localCairo = `<link rel="preload" href="${font}" as="font" type="font/woff2" crossorigin />
    <style>@font-face { font-family: "Cairo"; src: url("${font}") format("woff2"); font-style: normal; font-weight: 200 1000; font-display: swap; }</style>`;

/** Old release chunks coexist for already-open tabs. Only hint literal public
 * assets referenced by THIS entry; never scan the directory or reflect a URL. */
export function initialHtml(template: string, entry: string) {
  const shell = template.replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"\s*\/>\s*<link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin\s*\/>\s*<link\s+href="https:\/\/fonts\.googleapis\.com\/css2\?family=Cairo:[^"]+"\s+rel="stylesheet"\s*\/>/, localCairo);
  const assets = new Set(Array.from(entry.matchAll(/["']assets\/((?:Login|Landing|PublicShell|RosetteArc)-[a-zA-Z0-9_-]+\.(?:js|css))["']/g), m => m[1]));
  const page = (name: "Login" | "Landing") => {
    const hints = [...assets].filter(file => file.startsWith(`${name}-`) || /^(PublicShell|RosetteArc)-/.test(file))
      .map(file => file.endsWith(".js") ? `<link rel="modulepreload" crossorigin href="/assets/${file}">` : `<link rel="preload" as="style" crossorigin href="/assets/${file}">`);
    if (name === "Landing") hints.push('<link rel="preload" as="image" fetchpriority="high" href="/milon-brand/media/0eb970a16d6054da71008079.webp">');
    return shell.replace("</head>", `${hints.join("\n")}\n</head>`);
  };
  const home = page("Landing");
  const login = page("Login");
  return (pathname: string) => pathname === "/" || pathname === "/landing" ? home : pathname === "/login" ? login : shell;
}

export function loadInitialHtml(template: string, root: string) {
  const entry = template.match(/<script\b[^>]*\bsrc="\/(assets\/index-[\w-]+\.js)"/);
  let source = "";
  if (entry) {
    try { source = fs.readFileSync(path.join(root, entry[1]), "utf8"); }
    catch { /* Hints are optional, not a startup dependency. */ }
  }
  return initialHtml(template, source);
}
