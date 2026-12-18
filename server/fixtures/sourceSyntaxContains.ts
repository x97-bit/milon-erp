import ts from 'typescript';

// Compatibility for source-contract excerpts after formatter changes.
// Quoted text (including its spaces), token order, names, values and operators
// are preserved. Optional single-argument arrow parentheses and trailing commas
// before closing delimiters are syntax-only differences.
export function syntaxTokens(text: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, text);
  const tokens: {kind: ts.SyntaxKind; text: string}[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    tokens.push({kind, text: kind === ts.SyntaxKind.StringLiteral ? scanner.getTokenValue() : scanner.getTokenText()});
  }
  const filtered = tokens.filter((token, index) => {
    const before = tokens[index - 1]; const next = tokens[index + 1];
    if (token.kind === ts.SyntaxKind.CommaToken && next && [ts.SyntaxKind.CloseBraceToken, ts.SyntaxKind.CloseParenToken, ts.SyntaxKind.CloseBracketToken].includes(next.kind)) return false;
    if (token.kind === ts.SyntaxKind.OpenParenToken && next?.kind === ts.SyntaxKind.Identifier && tokens[index+2]?.kind === ts.SyntaxKind.CloseParenToken && tokens[index+3]?.kind === ts.SyntaxKind.EqualsGreaterThanToken) return false;
    if (token.kind === ts.SyntaxKind.CloseParenToken && before?.kind === ts.SyntaxKind.Identifier && tokens[index-2]?.kind === ts.SyntaxKind.OpenParenToken && next?.kind === ts.SyntaxKind.EqualsGreaterThanToken) return false;
    return true;
  });
  return filtered.map(token => `|${token.kind}:${JSON.stringify(token.text)}|`).join('');
}
const parsedChunks = new Map<string, string[]>();
export function containsCode(source: string, excerpt: string): boolean {
  if (source.includes(excerpt)) return true;
  const expected = syntaxTokens(excerpt);
  if (syntaxTokens(source).includes(expected)) return true;
  // A standalone scanner cannot resume a template expression as the parser can.
  // Restart only on parser-recognized statements/expressions/JSX attributes.
  let chunks = parsedChunks.get(source);
  if (!chunks) {
    chunks = [];
    const file = ts.createSourceFile('contract.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    function visit(node: ts.Node) {
      if (ts.isStatement(node) || ts.isExpression(node) || ts.isJsxExpression(node) || ts.isJsxAttribute(node) || ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) chunks!.push(syntaxTokens(node.getText(file)));
      ts.forEachChild(node, visit);
    }
    ts.forEachChild(file, visit);
    parsedChunks.set(source, chunks);
  }
  return chunks.some(chunk => chunk.includes(expected));
}
