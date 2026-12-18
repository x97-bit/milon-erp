import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

// Source-level geometry complements the JSDOM interaction/motion suites; it does
// not claim real painted layout, hit-testing or assistive-technology validation.
const read = (file: string) => readFileSync(resolve(import.meta.dirname, '../client/src', file), 'utf8');
const css = postcss.parse(read('styles/workspace-navigation.css'));
const compact = (value: string) => value.replace(/\s+/g, '');
function media(rule: postcss.Rule) {
  const result: string[] = [];
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'media') result.push(parent.params);
  }
  return result;
}
function rule(selector: string, query?: string) {
  const found: postcss.Rule[] = [];
  css.walkRules(node => {
    if (compact(node.selector) !== compact(selector)) return;
    if (query ? media(node).includes(query) : media(node).every(value => value === 'screen')) found.push(node);
  });
  expect(found, `${selector} ${query ?? 'base'}`).toHaveLength(1);
  return found[0];
}
const declarations = (node: postcss.Rule) => Object.fromEntries(node.nodes
  .filter((child): child is postcss.Declaration => child.type === 'decl')
  .map(child => [child.prop, child.value]));
const rail = 'html body .counter-shell .xm-page-context-rail';
const back = 'html body .counter-shell .xm-page-return';
const apps = 'html body .pearl-topbar-row .pearl-apps-trigger.xm-all-apps';

describe('approved All apps and shared page Return controls', () => {
  it('aligns the return rail to the exact existing content safe-area gutters at desktop and phone widths', () => {
    const screen = postcss.parse(read('styles/milon-unified-screen.css'));
    const contentSelector = 'body.milon-unified-screen.milon-counter-active .counter-workspace-main:not(.counter-launcher-main)';
    for (const [query, gutter] of [[undefined, '32px'], ['(max-width: 768px)', '16px']] as const) {
      const values = declarations(rule(rail, query));
      const content: postcss.Rule[] = [];
      screen.walkRules(node => {
        if (node.selector === contentSelector && (query ? media(node).includes(query) : media(node).every(value => value === 'screen'))) content.push(node);
      });
      expect(content).toHaveLength(1);
      for (const side of ['left', 'right']) {
        expect(values[`padding-${side}`]).toBe(`max(${gutter}, env(safe-area-inset-${side}, 0px))`);
        expect(values[`padding-${side}`]).toBe(declarations(content[0])[`padding-${side}`]);
      }
    }
    expect(declarations(rule(rail))).toMatchObject({ display: 'flex', flex: 'none', 'align-items': 'center', 'justify-content': 'flex-start' });
    expect(declarations(rule(`${rail}:not([hidden]) + .counter-workspace-main`))['padding-block-start']).toBe('16px');
    // The rail never enters fixed/sticky chrome or a transformed route surface.
    for (const selector of [rail, back]) {
      const values = declarations(rule(selector));
      for (const property of ['position', 'inset', 'left', 'right', 'top', 'bottom', 'transform', 'opacity', 'z-index']) expect(values[property], `${selector} ${property}`).toBeUndefined();
    }
  });

  it('preserves 44px targets, named All apps at normal phone widths, and accessible narrow-phone labels', () => {
    for (const selector of [apps, back]) expect(declarations(rule(selector))).toMatchObject({ 'min-width': '44px', 'min-height': '44px', cursor: 'pointer' });
    expect(declarations(rule(`${apps} span`)).display).toBe('inline');
    expect(declarations(rule(apps, '(max-width: 767px)'))['inline-size']).toBe('auto');
    expect(declarations(rule(apps, '(max-width: 359px)'))['inline-size']).toBe('44px');
    expect(declarations(rule(`${apps} span`, '(max-width: 359px)'))).toMatchObject({ width: '1px', height: '1px', overflow: 'hidden', 'clip-path': 'inset(50%)' });
    expect(declarations(rule(`${apps} span`, '(max-width: 359px)')).display).toBeUndefined();
    expect(read('components/AppLayout.tsx')).toContain('aria-label={text("فتح كل التطبيقات", "Open all apps")}');
  });

  it('keeps visible focus, dark-theme tokens, reduced-motion, forced-colors and print contracts', () => {
    const controls = 'html body .counter-shell :is(.xm-all-apps, .xm-page-return)';
    expect(declarations(rule(`${controls}:focus-visible`))).toMatchObject({ outline: '2px solid var(--pearl-ink)', 'outline-offset': '3px' });
    expect(declarations(rule('html.dark body .counter-shell .xm-page-return'))).toMatchObject({ '--return-text': '#BCD0E7' });
    expect(declarations(rule(back, '(prefers-reduced-motion: reduce)')).transition).toBe('none');
    expect(declarations(rule(controls, '(forced-colors: active)'))).toMatchObject({ color: 'ButtonText', 'border-color': 'ButtonText', background: 'ButtonFace' });
    expect(declarations(rule('html body .counter-shell :is(.xm-page-context-rail, .xm-page-return)[hidden]')).display).toBe('none');
    expect(declarations(rule('.xm-page-context-rail, .xm-page-return', 'print')).display).toBe('none');
  });

  it('scopes the redesign to navigation and the compact approved signature without changing drawer or POS controls', () => {
    const source = read('components/AppLayout.tsx');
    expect(source).toContain('import "@/styles/workspace-navigation.css"');
    css.walkRules(node => {
      expect(node.selector).not.toMatch(/pearl-brand|xm-workspace-signature|milon-pos|pos-titlebar|counter-store-drawer|counter-nav-item/);
    });
    expect(source).toContain('data-xm-brand="platform"');
    expect(source).toContain('<BrandLogo variant="full" tone="dark" alt="" width={104} height={28}');
    expect(read('components/counter/CounterPage.tsx')).not.toMatch(/xm-page-return|PageReturnButton|PageReturnContext/);
  });
});
