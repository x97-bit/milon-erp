/* @vitest-environment node */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import postcss from "postcss";
import { baselineReachable, gitShowOrNull } from "./testSupport/gitBaseline";
import { describe, expect, it } from "vitest";
import { LAUNCHER_WIDE_GRID_MIN_WIDTH, launcherPresentationCapacity, planLauncherPresentationGrid } from "../client/src/lib/launcherPresentationGrid";
import { LAUNCHER_GRID_GAP, LAUNCHER_MIN_CARD_WIDTH, LAUNCHER_MAX_COLUMNS, launcherGridCapacity, planLauncherGrid } from "../client/src/lib/launcherGrid";

// Declaration/algebra policy and source equivalence, NOT browser pixels. Only
// the two pure planners run: no page, DB, permissions hook, query or API import.
const BASELINE = "c0733252cf58c763dbf51a3f4c0ebf97842afc7c";
const repository = resolve(import.meta.dirname, "..");
const pagePath = "client/src/pages/StoreAppLauncher.tsx";
const envPattern = /^(DATABASE|DB|MYSQL|MARIADB|TEST_DATABASE|INTEGRATION_DATABASE)/i;
const sanitizedEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !envPattern.test(key)));
const git = (...args: string[]) => execFileSync("git", args, { cwd: repository, env: sanitizedEnv, encoding: "utf8" });
const read = (path: string) => readFileSync(resolve(repository, path), "utf8");
const source = read(pagePath);
const baselineAvailable = baselineReachable(repository, BASELINE);
const baselineText = baselineAvailable ? gitShowOrNull(repository, BASELINE, pagePath) : null;
const original = baselineText ?? "";
// Baseline comparisons need the historical commit; they are skipped (visibly) when it is not reachable.
const withBaseline = it.skipIf(baselineText === null);
const parse = (text: string) => ts.createSourceFile("launcher.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const currentAst = parse(source), originalAst = parse(original);
const printer = ts.createPrinter({ removeComments: true });
const print = (node: ts.Node, file: ts.SourceFile) => printer.printNode(ts.EmitHint.Unspecified, node, file);
function fn(file: ts.SourceFile, name: string) {
  const found = file.statements.filter(ts.isFunctionDeclaration).filter(node => node.name?.text === name);
  expect(found, name).toHaveLength(1); return found[0];
}
function protectedPage(file: ts.SourceFile) {
  return file.statements.filter(node => {
    if (ts.isFunctionDeclaration(node) && ["AppTile", "LauncherGrid"].includes(node.name?.text || "")) return false;
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && ["@/lib/launcherGrid", "@/lib/launcherPresentationGrid"].includes(node.moduleSpecifier.text)) return false;
    if (ts.isVariableStatement(node) && node.declarationList.declarations.some(decl => decl.name.getText(file) === "LAUNCHER_COMPACT_CARD_WIDTH")) return false;
    return true;
  }).map(node => print(node, file));
}
function protectedTileBody(file: ts.SourceFile) {
  let removed = 0;
  const result = ts.transform(fn(file, "AppTile").body!, [context => node => {
    const visit: ts.Visitor = child => {
      if (ts.isObjectLiteralExpression(child)) {
        const properties = child.properties.filter(prop => {
          if (ts.isPropertyAssignment(prop) && prop.name.getText(file) === "gridColumnStart") { removed++; return false; }
          return true;
        });
        return ts.visitEachChild(ts.factory.updateObjectLiteralExpression(child, properties), visit, context);
      }
      return ts.visitEachChild(child, visit, context);
    };
    return ts.visitNode(node, visit) as ts.Block;
  }]);
  expect(removed).toBe(1);
  const signature = print(result.transformed[0], file); result.dispose(); return signature;
}
function layoutEffect(file: ts.SourceFile) {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(file) === "useLayoutEffect") calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(fn(file, "LauncherGrid")); expect(calls).toHaveLength(1); return calls[0];
}
function protectedMeasurement(file: ts.SourceFile) {
  let replacements = 0;
  const result = ts.transform(layoutEffect(file), [context => node => {
    const visit: ts.Visitor = child => {
      if (ts.isCallExpression(child) && ["launcherGridCapacity", "launcherPresentationCapacity"].includes(child.expression.getText(file))) {
        replacements++;
        return ts.factory.createCallExpression(ts.factory.createIdentifier("capacity"), undefined, [child.arguments[0]]);
      }
      return ts.visitEachChild(child, visit, context);
    };
    return ts.visitNode(node, visit) as ts.CallExpression;
  }]);
  expect(replacements).toBe(2);
  const signature = print(result.transformed[0], file); result.dispose(); return signature;
}
const compact = (value: string) => value.replace(/\s+/g, "");
const css = postcss.parse(read("client/src/styles/pearl-01-workspace.css"));
const widths = [0, 216, 332, 448, 564, 680, 1008]; // Independent 100px + 16px capacity boundaries.
function expectedRows(count: number, columns: number) {
  const rows: number[] = [];
  for (let offset = 0; offset < count; offset += columns) rows.push(Math.min(columns, count - offset));
  return rows;
}

describe("Workspace v14 launcher presentation: sequential full rows and centered remainder", () => {
  it("runs with all DB-prefixed child variables removed, including DBUS, without service imports", () => {
    expect(Object.keys(process.env).filter(key => envPattern.test(key))).toEqual([]);
    const helper = read("client/src/lib/launcherPresentationGrid.ts");
    const imports = parse(helper).statements.filter(ts.isImportDeclaration).map(node => (node.moduleSpecifier as ts.StringLiteral).text);
    expect(imports).toEqual(["./launcherGrid"]);
    expect(helper).not.toMatch(/\bfetch\s*\(|\btrpc\b|useMutation|localStorage|sessionStorage|setInterval|setTimeout/);
  });

  it.each(widths.map((width, index) => ({ width, capacity: index + 1 })))("uses independent capacity $capacity at width $width", ({ width, capacity }) => {
    expect(launcherPresentationCapacity(width)).toBe(capacity);
  });

  it.each(widths.flatMap((width, index) => Array.from({ length: 37 }, (_, count) => ({ count, width, capacity: index + 1 }))))
  ("fills count $count at capacity $capacity without changing tile order or row widths", ({ count, width, capacity }) => {
    const plan = planLauncherPresentationGrid(count, width);
    const columns = Math.min(count, capacity);
    const rows = count ? expectedRows(count, columns) : [];
    const remainder = count ? count % columns : 0;
    const starts = Array<number | undefined>(count).fill(undefined);
    if (remainder) starts[count - remainder] = columns - remainder + 1;
    expect(plan).toEqual({ columns, rowCounts: rows, rowColumns: rows.flatMap(row => Array(row).fill(row)), columnStarts: starts });
    expect(plan.rowCounts.slice(0, -1).every(row => row === columns)).toBe(true);
    expect(plan.rowCounts.reduce((sum, row) => sum + row, 0)).toBe(count);
    expect(plan.columnStarts.filter(start => start !== undefined)).toHaveLength(remainder ? 1 : 0);
    // Index-only occupancy model preserves original item identity and sequence.
    const ids = Array.from({ length: count }, (_, index) => `tile-${index}`);
    let offset = 0;
    expect(rows.flatMap(row => { const occupied = ids.slice(offset, offset + row); offset += row; return occupied; })).toEqual(ids);
  });

  it.each([Number.NaN, Infinity, -Infinity, -9, -0.25, 0])("normalizes invalid/nonpositive count %s to a safe empty plan", count => {
    for (const width of widths) expect(planLauncherPresentationGrid(count, width)).toEqual({ columns: 0, rowCounts: [], rowColumns: [], columnStarts: [] });
  });
  it.each([1.99, 5.5, 7.001, 21.999, 36.9])("floors finite fractional count %s", count => {
    for (const width of widths) expect(planLauncherPresentationGrid(count, width)).toEqual(planLauncherPresentationGrid(Math.floor(count), width));
  });
  it.each([Number.NaN, Infinity, -Infinity, -100, -0.1])("clamps nonfinite/negative width %s without promoting it to seven", width => {
    expect(launcherPresentationCapacity(width)).toBe(1);
    expect(planLauncherPresentationGrid(5, width)).toEqual(planLauncherPresentationGrid(5, 0));
  });
  it("changes only at the exact 1008px wide boundary and returns exactly 7 × 3 for 21 apps", () => {
    expect(LAUNCHER_WIDE_GRID_MIN_WIDTH).toBe(1008);
    expect(launcherPresentationCapacity(1007.999)).toBe(6);
    for (const width of [1008, 1008.001, 1120, 1440, 100000, Number.MAX_VALUE]) {
      expect(launcherPresentationCapacity(width)).toBe(7);
      expect(planLauncherPresentationGrid(21, width)).toEqual({ columns: 7, rowCounts: [7, 7, 7], rowColumns: Array(21).fill(7), columnStarts: Array(21).fill(undefined) });
    }
    expect(planLauncherPresentationGrid(21, 1007.999).rowCounts).toEqual([6, 6, 6, 3]);
    for (let capacity = 2; capacity <= 6; capacity++) {
      const boundary = capacity * 100 + (capacity - 1) * 16;
      expect(launcherPresentationCapacity(boundary - 0.001)).toBe(capacity - 1);
      expect(launcherPresentationCapacity(boundary)).toBe(capacity);
    }
  });

  it.each(Array.from({ length: 6 }, (_, index) => index + 2).flatMap(columns => Array.from({ length: columns - 1 }, (_, index) => ({ columns, remainder: index + 1 }))))
  ("centers $remainder/$columns for both parity cases and directions using equal span-two tracks", ({ columns, remainder }) => {
    const width = columns === 7 ? 1120 : columns * 100 + (columns - 1) * 16;
    const plan = planLauncherPresentationGrid(columns * 2 + remainder, width);
    expect(plan.columnStarts[columns * 2]).toBe(columns - remainder + 1);
    const gap = 16;
    const trackWidth = (width - (2 * columns - 1) * gap) / (2 * columns);
    const tileWidth = 2 * trackWidth + gap;
    expect(tileWidth).toBeCloseTo((width - (columns - 1) * gap) / columns, 10);
    const firstTrackOffset = plan.columnStarts[columns * 2]! - 1;
    const leadingSpace = firstTrackOffset * (trackWidth + gap);
    const rowWidth = remainder * tileWidth + (remainder - 1) * gap;
    const trailingSpace = width - leadingSpace - rowWidth;
    expect(leadingSpace).toBeCloseTo(trailingSpace, 10);
    expect(firstTrackOffset + 2 * remainder).toBeLessThanOrEqual(2 * columns);
    // RTL mirrors logical leading/trailing, not the DOM or href sequence.
    for (const direction of ["ltr", "rtl"]) {
      const [left, right] = direction === "rtl" ? [trailingSpace, leadingSpace] : [leadingSpace, trailingSpace];
      expect(left).toBeCloseTo(right, 10);
    }
  });

  it("preserves every public shared planner default and its deliberately balanced legacy semantics", () => {
    expect([LAUNCHER_GRID_GAP, LAUNCHER_MIN_CARD_WIDTH, LAUNCHER_MAX_COLUMNS]).toEqual([16, 176, 6]);
    expect(planLauncherGrid(6, 1000)).toEqual({ columns: 3, rowCounts: [3, 3], rowColumns: Array(6).fill(3) });
    expect(planLauncherGrid(21, 1440, 100)).toEqual({ columns: 6, rowCounts: [6, 5, 5, 5], rowColumns: [...Array(6).fill(6), ...Array(15).fill(5)] });
    expect(planLauncherGrid(5, 768)).toEqual({ columns: 3, rowCounts: [3, 2], rowColumns: [3, 3, 3, 2, 2] });
    for (const width of [NaN, Infinity, -5, 0, 358, 1007.999, 1008, 1120, 100000]) {
      expect(launcherGridCapacity(width)).toBeLessThanOrEqual(6);
      expect(launcherGridCapacity(width, 100)).toBeLessThanOrEqual(6);
    }
  });

  withBaseline("preserves the entire remaining page AST, including permission filtering, API/trial inputs, routes, AR/EN and every handler", () => {
    expect(protectedPage(currentAst)).toEqual(protectedPage(originalAst));
    expect(protectedTileBody(currentAst)).toEqual(protectedTileBody(originalAst));
    expect(fn(currentAst, "AppTile").parameters[0].getText(currentAst)).toContain("columnStart: number | undefined");
    expect(source).toContain("gridColumnStart: columnStart");
    expect(source).toContain("columnStart={plan.columnStarts[index]}");
    expect(source).toContain("key={item.href}");
    expect(source).not.toMatch(/\.sort\s*\(|\.reverse\s*\(|gridAutoFlow|useMutation|\btrpc\b|\bfetch\s*\(|requestAnimationFrame|setInterval|setTimeout/);
  });
  withBaseline("preserves the exact ResizeObserver boundary suppression, measurement and fallback lifecycle except its capacity function", () => {
    expect(protectedMeasurement(currentAst)).toEqual(protectedMeasurement(originalAst));
    expect(source).toMatch(/launcherPresentationCapacity\(measuredWidth\.current\)\s*===\s*launcherPresentationCapacity\(nextWidth\)/);
    expect(source).toContain("planLauncherPresentationGrid(items.length, width)");
  });
  it.skipIf(!baselineAvailable)("proves original shared planner, native image component/catalog, hues and 22 WebP paths unchanged through path-limited metadata", () => {
    const files = [
      "client/src/lib/launcherGrid.ts", "client/src/lib/milonAppIcons3d.ts", "client/src/lib/milonAppHues.ts",
      // Approved icon component delta is pinned by launcherIosArtworkContract.test.ts.
      "client/src/lib/launcherDiscovery.ts",
      "client/src/config/storeNavigation.ts", "client/src/App.tsx", "client/src/components/ProtectedRoute.tsx",
      "client/src/components/TrialBanner.tsx", "client/src/contexts/ThemeContext.tsx", "client/src/contexts/WorkspaceLocale.tsx",
    ];
    expect(git("ls-tree", "--name-only", BASELINE, "--", ...files).trim().split("\n").sort()).toEqual([...files].sort());
    const icons = git("ls-tree", "-r", "--name-only", BASELINE, "--", "client/public/brand/app-icons-3d").trim().split("\n").filter(path => path.endsWith(".webp"));
    expect(icons).toHaveLength(22);
    expect(git("diff", "--name-only", BASELINE, "--", ...files, ...icons).trim()).toBe("");
    expect(git("diff", "--name-only", "--cached", BASELINE, "--", ...files, ...icons).trim()).toBe("");
  });
  it("applies shared tracks/span-two without important column starts, fake selectors, row widths, hiding or reordering", () => {
    css.walkRules(rule => {
      if (!/\.launcher-(?:grid|tile)(?![\w-])/.test(rule.selector)) return;
      expect(rule.selector).not.toMatch(/nth-(?:child|of-type)|data-row-columns/);
      rule.walkDecls(decl => {
        expect(decl.prop).not.toMatch(/^(order|grid-column-start|grid-column|grid-row(?:-start|-end)?|grid-area|direction|writing-mode|unicode-bidi|flex-wrap|flex-basis)$/);
        expect(decl.value).not.toMatch(/--launcher-row|dense|reverse/);
        if (decl.prop === "grid-template-columns") expect(compact(decl.value)).toBe("repeat(calc(var(--launcher-columns,1)*2),minmax(0,1fr))");
        if (decl.prop === "grid-column-end") { expect(decl.value).toBe("span 2"); expect(Boolean(decl.important)).toBe(false); }
        if (decl.prop === "grid-auto-flow") expect(decl.value).toBe("row");
        if (decl.prop === "display") expect(decl.value).not.toBe("none");
      });
    });
  });
});
