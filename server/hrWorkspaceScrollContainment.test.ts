import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const css = readFileSync(new URL('../client/src/styles/hr-workspace.css', import.meta.url), 'utf8');
describe('HR RTL table scrollport paint containment', () => {
  it('contains inherited sticky actions in the HR table scroll region only', () => {
    expect(css).toMatch(/\.hr-workspace\s+\.overflow-x-auto\s*\{\s*contain:\s*paint;\s*\}/);
  });
  it('keeps deliberate scrolling, touch/focus access and no global page overflow mask', () => {
    expect(css).toMatch(/\.hr-workspace-navigation\s*\{[^}]*overflow-x:\s*auto/s);
    expect(css).not.toMatch(/(?:^|\})\s*(?:html|body|#root)[^{]*\{/m);
    expect(css).not.toMatch(/overflow(?:-x)?:\s*(?:hidden|clip)/);
  });
});
