import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { gitShowOrNull } from "./testSupport/gitBaseline";

const pagePath = "client/src/pages/Privacy.tsx";
const source = readFileSync(resolve(process.cwd(), pagePath), "utf8");
// Approved v7 reference; comparison is skipped (visibly) when the historical commit is not reachable.
const baseline = gitShowOrNull(process.cwd(), "83f6de6576edba0a8b22820886f2b3891b8feb22", pagePath);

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
          language,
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
  it.skipIf(baseline === null)("matches the nine legal sections of the approved v7 baseline exactly", () => {
    const current = legalContract(source);
    expect(current).toHaveLength(9);
    expect(current).toEqual(legalContract(baseline!));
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
    }
    expect(source).not.toMatch(/localStorage|sessionStorage|useState|fetch\(|useMutation|mutate/);
  });

  it("uses neutral emphasis tokens and isolates Latin body terms without changing their text", () => {
    expect(source).not.toContain("#112b4f");
    expect(source.match(/var\(--milon-ink, var\(--public-ink\)\)/g)).toHaveLength(9);
    for (const term of ["IP", "TLS/SSL", "bcrypt", "Multi-tenant isolation"]) {
      expect(source).toContain(`<bdi dir="ltr">${term}</bdi>`);
    }
  });
});
