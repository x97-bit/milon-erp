import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const pagePath = "client/src/pages/Privacy.tsx";
const source = readFileSync(resolve(process.cwd(), pagePath), "utf8");
// Local delivery contains no approved-v7 fixture. Pin the reviewed current copy
// explicitly, not a purported v7 snapshot. Historical equivalence is unresolved
// in public-classification.md; no git process or silently skipped check is used.
const baseline = JSON.parse(readFileSync(resolve(process.cwd(), "server/fixtures/public/privacy-reviewed-7f15435.json"), "utf8")).sections;
const layoutSource = readFileSync(resolve(process.cwd(), "client/src/components/landing/LegalPageLayout.tsx"), "utf8");

type Element = { type: unknown; props: Record<string, any> };

function evaluate(page: string, language: "ar" | "en" = "ar", exposeDocument = false) {
  const result = ts.transpileModule(
    page + "\nexport const contractSections = sections;\n" +
      (exposeDocument ? "export const contractDocument = PrivacyDocument;\n" : ""),
    {
      fileName: pagePath,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
      reportDiagnostics: true,
    },
  );
  expect(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error)).toEqual([]);
  const exports: Record<string, any> = {};
  const jsx = (type: unknown, props: Record<string, any>): Element => ({ type, props });
  runInNewContext(result.outputText, {
    exports,
    require: (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (name === "@/components/public/PublicLocale") return {
        usePublicLocale: () => ({
          locale: language,
          language,
          isRtl: language !== "en",
          text: (arabic: string, english: string) => language === "ar" ? arabic : english,
        }),
      };
      return {};
    },
  });
  return exports;
}

function plainText(node: any): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  return plainText(node.props.children);
}

function legalContract(page: string) {
  // VM objects have a different prototype: compare plain JSON, not cross-realm identity.
  return JSON.parse(JSON.stringify(evaluate(page).contractSections.map((section: any) => ({
    id: section.id,
    title: section.title,
    content: plainText(section.content).replace(/\s+/g, " ").trim(),
  }))));
}

describe("Workspace v8 Privacy presentation", () => {
  it("preserves the nine legal sections, their exact readable copy, anchor ids and order", () => {
    expect(legalContract(source)).toHaveLength(9);
    expect(source).toContain('document.title = "سياسة الخصوصية - Milon"');
    expect(source).toContain("window.scrollTo(0, 0)");
  });
  it("matches the nine legal sections of the reviewed local-delivery fixture exactly", () => {
    const current = legalContract(source);
    expect(current).toHaveLength(9);
    expect(current).toEqual(baseline);
    expect(current.map((section: any) => section.id)).toEqual([
      "collection", "usage", "protection", "sharing", "rights", "cookies", "retention", "updates", "contact",
    ]);
    // Prove that the readable-copy comparison detects changes to substantive
    // retention promises, ids, headings and section order, not just formatting.
    for (const changed of [
      source.replace("90 يوماً", "9 يوماً"),
      source.replace('id: "rights"', 'id: "rights-removed"'),
      source.replace('title: "حقوقك"', 'title: "حقوق أخرى"'),
      source + "\nsections.reverse();",
    ]) {
      expect(changed).not.toBe(source);
      expect(legalContract(changed)).not.toEqual(baseline);
    }
  });

  it("announces Arabic-only legal content in English without inventing locale state or translating the policy", () => {
    const english: Element = evaluate(source, "en", true).contractDocument();
    const arabic: Element = evaluate(source, "ar", true).contractDocument();
    expect(english.props["data-milon-page"]).toBe("Privacy");
    const note: Element = english.props.children[0];
    expect(note.type).toBe("p");
    expect(note.props.lang).toBe("en");
    expect(note.props.dir).toBe("ltr");
    expect(note.props.role).toBe("note");
    expect(plainText(note)).toBe("This legal document is available in Arabic only.");
    expect(arabic.props.children[0]).toBe(false);
    for (const tree of [english, arabic]) {
      expect(tree.props.children[1].props.title).toBe("سياسة الخصوصية");
      expect(tree.props.children[1].props.sections).toHaveLength(9);
      expect(JSON.parse(JSON.stringify(tree.props.children[1].props.sections.map((section: any) => ({
        id: section.id, title: section.title, content: plainText(section.content).replace(/\s+/g, " ").trim(),
      }))))).toEqual(baseline);
    }
    expect(source).not.toMatch(/localStorage|sessionStorage|useState|fetch\(|useMutation|mutate/);
  });

  it("renders the real legal layout as Arabic RTL with nine matching native anchors and focusable headings in both public locales", () => {
    const jsx = (type: unknown, props: Record<string, any>): Element => ({ type, props });
    const exports: Record<string, any> = {};
    const compiled = ts.transpileModule(layoutSource, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText;
    runInNewContext(compiled, { exports, require: (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (name === "react") return { useEffect: () => {} };
      if (name === "lucide-react") return { ShieldCheck: "shield", FileText: "file" };
      throw new Error(`Unexpected legal-layout dependency ${name}`);
    } });
    const elements = (node: any): Element[] => {
      if (node == null || typeof node !== "object") return [];
      if (Array.isArray(node)) return node.flatMap(elements);
      return [node, ...elements(node.props.children)];
    };
    for (const language of ["ar", "en"] as const) {
      const document = evaluate(source, language, true).contractDocument();
      const layout = exports.LegalPageLayout(document.props.children[1].props);
      expect(layout.type).toBe("main"); expect(layout.props.lang).toBe("ar"); expect(layout.props.dir).toBe("rtl");
      const rendered = elements(layout);
      expect(rendered.filter(node => node.type === "h1").map(plainText)).toEqual(["سياسة الخصوصية"]);
      expect(rendered.filter(node => node.type === "a").map(node => node.props.href)).toEqual(baseline.map((section: any) => `#${section.id}`));
      expect(rendered.filter(node => node.props.className === "legal-section").map(node => node.props.id)).toEqual(baseline.map((section: any) => section.id));
      expect(rendered.filter(node => node.type === "h2").map(node => ({ id: node.props.id, tabIndex: node.props.tabIndex, text: plainText(node) }))).toEqual(
        baseline.map((section: any) => ({ id: `privacy-${section.id}-title`, tabIndex: -1, text: section.title })),
      );
    }
  });

  it("uses neutral emphasis tokens and isolates Latin body terms without changing their text", () => {
    expect(source).not.toContain("#112b4f");
    expect(source.match(/var\(--milon-ink, var\(--public-ink\)\)/g)).toHaveLength(9);
    for (const term of ["IP", "TLS/SSL", "bcrypt", "Multi-tenant isolation"]) {
      expect(source).toContain(`<bdi dir="ltr">${term}</bdi>`);
    }
  });
});
