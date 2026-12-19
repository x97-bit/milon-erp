import {describe, expect, it} from 'vitest';
import {containsCode, syntaxTokens} from './fixtures/sourceSyntaxContains';

describe('source contract formatting compatibility', () => {
  it('allows multiline formatting, trailing commas and optional one-argument arrow parentheses only', () => {
    expect(containsCode('const f = (entry) => ({\n id: entry.id,\n amount: 0,\n});', 'const f = entry => ({ id: entry.id, amount: 0 });')).toBe(true);
    expect(containsCode('const canDelete = isAdmin ||\n (!loading && permissions.salesDelete);', 'const canDelete = isAdmin || (!loading && permissions.salesDelete);')).toBe(true);
  });
  it('restarts on parsed expressions after a template without changing literal text', () => {
    const source = 'const label = `item ${id}`; const selected = entries.find(entry => entry.id === current) || entries[0] || null;';
    expect(containsCode(source, 'entries.find((entry) => entry.id === current) || entries[0] || null')).toBe(true);
    expect(containsCode(source, 'entries.find((entry) => entry.id === foreign) || entries[0] || null')).toBe(false);
    expect(syntaxTokens("'a b'")).toBe(syntaxTokens('"a b"'));
  });
  it('rejects changes to financial values, fields, permissions, order, operators and literal spaces', () => {
    expect(containsCode('const amount = 1;', 'const amount = 0;')).toBe(false);
    expect(containsCode('canView("sales")', 'canView("debts")')).toBe(false);
    expect(containsCode('const payload = {a:1,b:2}', 'const payload = {b:2,a:1}')).toBe(false);
    expect(containsCode('const amount = value ?? 0;', 'const amount = value || 0;')).toBe(false);
    expect(containsCode('if (!loading || permissions.salesDelete) {}', 'if (!loading && permissions.salesDelete) {}')).toBe(false);
    expect(syntaxTokens('"a b"')).not.toBe(syntaxTokens('"ab"'));
  });
});
