import { describe, expect, test } from 'vitest';
import { allCssDiffCases } from './cases.ts';
import {
  auditChromiumDiff,
  compareCase,
  cssValuesMatch,
  parseChromiumXfailManifest,
  renderDomTreeToHtml,
} from './compare.ts';
import { auditLayoutDiff, compareLayoutCase, layoutRectsMatch, layoutStylesheet } from './layout.ts';

describe('css-diff pure comparator & manifest audit', () => {
  test('cssValuesMatch tolerates 1/255 color rounding and 0.05px length rounding', () => {
    expect(cssValuesMatch('color', 'rgb(128, 0, 128)', 'rgb(127, 0, 128)')).toBe(true);
    expect(cssValuesMatch('color', 'color(srgb 0.5 0 0.5)', 'rgb(128, 0, 128)')).toBe(true);
    expect(cssValuesMatch('color', 'oklch(0.627955 0.257683 29.2339)', 'rgb(255, 0, 0)')).toBe(true);
    expect(cssValuesMatch('color', 'oklab(0.5 0 0)', 'rgb(99, 99, 99)')).toBe(true);
    expect(cssValuesMatch('color', 'rgb(128, 0, 128)', 'rgb(125, 0, 128)')).toBe(false);
    expect(cssValuesMatch('background-color', 'rgba(0, 0, 0, 0)', 'rgba(255, 255, 255, 0)')).toBe(true);
    expect(cssValuesMatch('padding-left', '16.02px', '16px')).toBe(true);
    expect(cssValuesMatch('padding-left', '16.2px', '16px')).toBe(false);
    expect(cssValuesMatch('display', 'flex', 'block')).toBe(false);
  });

  test('renderDomTreeToHtml serializes attributes, kebab inline styles, and children', () => {
    const html = renderDomTreeToHtml({
      tag: 'div',
      id: 'root-box',
      classes: ['a', 'b'],
      attrs: { dir: 'rtl' },
      style: { paddingTop: '12px', '--gap': '4px' },
      key: 'target',
      children: [{ tag: 'span', classes: ['dot'] }],
    });
    expect(html).toBe(
      '<div id="root-box" class="a b" data-bake-key="target" dir="rtl" style="padding-top: 12px; --gap: 4px"><span class="dot"></span></div>',
    );
  });

  test('compareCase flags property mismatches and fail-closed lint violations', () => {
    const outcome = compareCase(
      {
        id: 't1',
        category: 'cascade',
        css: '.a { color: red; }',
        tree: { tag: 'div', classes: ['a'], key: 'target' },
        properties: ['color', 'display'],
        expectInProfile: true,
      },
      { color: 'rgb(255, 0, 0)', display: 'block' },
      {
        id: 't1',
        lintDiagnostics: [{ id: 'css-value', kind: 'value', message: 'bad' }],
        computed: { color: 'rgb(0, 0, 0)', display: 'block' },
      },
    );
    expect(outcome.passed).toBe(false);
    expect(outcome.diffs).toEqual([{ property: 'color', chromium: 'rgb(255, 0, 0)', bakeCss: 'rgb(0, 0, 0)' }]);
    expect(outcome.profileError).toContain('css-value');
  });

  test('auditChromiumDiff enforces zero unexpected failures, zero stale xfails, and zero missing xfails', () => {
    const xfails = parseChromiumXfailManifest({
      format: 1,
      entries: [
        { id: 'known-fail', phase: 'phase-2', reason: 'expected' },
        { id: 'now-passing', phase: 'phase-2', reason: 'stale' },
        { id: 'never-ran', phase: 'phase-2', reason: 'missing' },
      ],
    });
    const audit = auditChromiumDiff(
      [
        { id: 'ok', category: 'c', passed: true, lintDiagnostics: [], diffs: [] },
        {
          id: 'known-fail',
          category: 'c',
          passed: false,
          lintDiagnostics: [],
          diffs: [{ property: 'color', chromium: 'rgb(1, 2, 3)', bakeCss: 'rgb(0, 0, 0)' }],
        },
        { id: 'now-passing', category: 'c', passed: true, lintDiagnostics: [], diffs: [] },
        {
          id: 'unexpected',
          category: 'c',
          passed: false,
          lintDiagnostics: [],
          diffs: [{ property: 'display', chromium: 'flex', bakeCss: 'block' }],
        },
      ],
      xfails,
    );
    expect(audit.ok).toBe(false);
    expect(audit.unexpectedFailures.map((f) => f.id)).toEqual(['unexpected']);
    expect(audit.staleXfails.map((x) => x.id)).toEqual(['now-passing']);
    expect(audit.missingXfails.map((x) => x.id)).toEqual(['never-ran']);
  });

  test('allCssDiffCases is deterministic and assigns unique IDs', () => {
    const a = allCssDiffCases(15, 42);
    const b = allCssDiffCases(15, 42);
    expect(a).toEqual(b);
    const ids = new Set(a.map((c) => c.id));
    expect(ids.size).toBe(a.length);
  });

  test('every differential case requires clean native lint and fuzzes only native display values', () => {
    const cases = allCssDiffCases(100, 42);
    expect(cases.filter((c) => !c.expectInProfile).map((c) => c.id)).toEqual([]);
    const fuzz = cases.filter((c) => c.category === 'fuzz');
    expect(fuzz).toHaveLength(100);
    expect(new Set(fuzz.map((c) => /display:\s*([^;]+)/.exec(c.css)?.[1]))).toEqual(new Set(['flex', 'none']));
    for (const c of fuzz) {
      expect(c.properties).toContain('flex-direction');
      expect(c.properties).not.toContain('direction');
    }
  });

  test('layout fixtures can override all three View defaults at zero specificity', () => {
    const css = '* { flex-direction: row; box-sizing: content-box; display: none; }';
    const defaults = 'display: flex; flex-direction: column; box-sizing: border-box;';
    expect(layoutStylesheet('chromium', css)).toBe(
      `html, body { margin: 0; padding: 0; }\n:where(div) { ${defaults} }\n${css}`,
    );
    expect(layoutStylesheet('bake-core', css)).toBe(
      `html, body { margin: 0; padding: 0; }\n:where(bake-container) { ${defaults} }\n${css}`,
    );
  });

  test('layoutRectsMatch and auditLayoutDiff enforce tolerance, hidden null, and zero-stale xfails', () => {
    expect(layoutRectsMatch(null, null)).toBe(true);
    expect(layoutRectsMatch([0, 0, 100, 40], null)).toBe(false);
    expect(layoutRectsMatch([10.4, 20, 99.6, 40], [10, 20, 100, 40], 1)).toBe(true);
    expect(layoutRectsMatch([11.5, 20, 100, 40], [10, 20, 100, 40], 1)).toBe(false);

    const outcome = compareLayoutCase(
      {
        id: 'layout/sample',
        css: '',
        viewport: [400, 300],
        tree: { tag: 'div', key: 'a' },
        expect: { a: [0, 0, 50, 20], gone: null },
      },
      { a: [0, 0, 50, 20], gone: null },
      { a: [0, 0, 50.5, 20], gone: null },
    );
    expect(outcome.passed).toBe(true);

    const audit = auditLayoutDiff(
      [
        outcome,
        { id: 'layout/broken', passed: false, diffs: [{ key: 'a', chromium: [0, 0, 50, 20], bakeCore: [0, 0, 10, 20] }] },
      ],
      [{ id: 'layout/sample', phase: '4', reason: 'stale' }],
    );
    expect(audit.ok).toBe(false);
    expect(audit.staleXfails.map((x) => x.id)).toEqual(['layout/sample']);
    expect(audit.unexpectedFailures.map((f) => f.id)).toEqual(['layout/broken']);
  });
});
