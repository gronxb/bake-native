import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'vitest';
import { lowerCss } from '../src/css/lower.ts';
import { settleBaselineLayer, usesCascadeLayers } from '../src/css/layers.ts';
import { evaluateCondition, parseCondition } from '../src/css/supports.ts';
import { BASELINE_LAYER, markSource, mayNeedLowering, withoutSourceMarks } from '../src/css/utils.ts';

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');

describe('css/supports', () => {
  test('parses and evaluates not/and/or/nested/unknown conditions', () => {
    const cond = parseCondition('(display: flex) and (not (display: subgrid))');
    assert.equal(
      evaluateCondition(
        cond,
        new Map([
          ['display: flex', true],
          ['display: subgrid', false],
        ]),
      ),
      true,
    );
    assert.equal(
      evaluateCondition(
        cond,
        new Map([
          ['display: flex', true],
          ['display: subgrid', true],
        ]),
      ),
      false,
    );
    const fnCond = parseCondition('selector(:has(> a)) or (color: red)');
    assert.equal(evaluateCondition(fnCond, new Map([['color: red', true]])), true);
    assert.equal(evaluateCondition(fnCond, new Map([['color: red', false]])), false);
    assert.throws(() => parseCondition('(a: 1) and (b: 2) or (c: 3)'));
  });
});

describe('css/lower', () => {
  test('fast-paths plain CSS without markers or lowering syntax', () => {
    const css = markSource('app.css', '.box { color: red; }');
    assert.equal(mayNeedLowering(css), false);
    const out = lowerCss(postcss, css);
    assert.equal(out.lowered, false);
    assert.equal(out.css, '.box { color: red; }');
    assert.equal(withoutSourceMarks(css), '.box { color: red; }');
  });

  test('lowers oklch colors, @supports, @property, color-mix tokens, @layer, and escaped quotes', () => {
    const css = [
      markSource('baseline.css', '.ctrl { color: black; }'),
      markSource(
        'app.css',
        `
@layer base, utilities;
@property --tw-ring { syntax: "*"; inherits: false; initial-value: oklch(1 0 0); }
@property --theme-bg { syntax: "*"; inherits: true; initial-value: #ffffff; }
:root { --primary: oklch(0.6 0.2 250); }
@layer base { .a { color: color-mix(in oklab, var(--primary) 50%, transparent); } }
@layer utilities { .b\\'c { color: oklch(0 0 0); padding: 4px !important; } }
@supports (display: flex) { .flex-ok { display: flex; } }
@supports (display: nope) { .flex-no { display: grid; } }
@supports not (-bake-native: true) { .web-only { backdrop-filter: blur(4px); } }
`,
      ),
    ].join('\n');

    const res = lowerCss(postcss, css, {
      baseline: 'baseline.css',
      supports: (decls) => decls.map((d) => d.includes('flex')),
    });
    assert.equal(res.lowered, true);
    assert.equal(res.layers, true);
    assert.doesNotMatch(res.css, /@layer\b|@property\b|oklch\(|color-mix\(/);
    assert.match(res.css, /--bake-mix-1:/);
    assert.match(res.css, /--tw-ring:\s*rgb\(255, 255, 255\)/);
    assert.match(res.css, /\.flex-ok/);
    assert.doesNotMatch(res.css, /\.flex-no/);
    assert.match(res.css, /@supports not \(-bake-native: true\)/);
    assert.match(res.css, /\\27 /);
  });

  test('drops webOnly selectors, declarations, and at-rules guided by lint probe', () => {
    const css = markSource(
      'app.css',
      `@layer base { .a:hover, .b { color: red; cursor: pointer; } @container (min-width: 10px) { .c { color: blue; } } }`,
    );
    const lint = (text: string) => {
      const findings: any[] = [];
      text.split('\n').forEach((line, idx) => {
        if (line.includes(':hover'))
          findings.push({ line: idx + 1, column: line.indexOf(':hover') + 1, id: 'p', kind: 's', message: 'hover' });
        if (line.includes('cursor:'))
          findings.push({ line: idx + 1, column: line.indexOf('cursor:') + 1, id: 'd', kind: 'd', message: 'cursor' });
        if (line.includes('@container'))
          findings.push({
            line: idx + 1,
            column: line.indexOf('@container') + 1,
            id: 'a',
            kind: 'a',
            message: 'container',
          });
      });
      return findings;
    };
    const res = lowerCss(postcss, css, {
      lint,
      webOnly: [':hover', 'cursor', '@container'],
    });
    assert.equal(res.lowered, true);
    assert.equal(res.findings?.length, 0);
    assert.ok(res.dropped && res.dropped.length >= 3);
    assert.doesNotMatch(res.css, /:hover|cursor:|@container/);
    assert.match(res.css, /\.b/);
  });

  test('settleBaselineLayer and usesCascadeLayers handle baseline vs author layers', () => {
    const p = postcss();
    const onlyBaseline = `@layer ${BASELINE_LAYER} { button { margin: 0; } }`;
    assert.equal(usesCascadeLayers(p, onlyBaseline), false);
    assert.doesNotMatch(settleBaselineLayer(p, onlyBaseline), /@layer/);

    const withAuthorLayer = `@layer ${BASELINE_LAYER} { button { margin: 0; } }\n@layer theme { button { color: red; } }`;
    assert.equal(usesCascadeLayers(p, withAuthorLayer), true);
    assert.equal(settleBaselineLayer(p, withAuthorLayer), withAuthorLayer);
  });

  test('handles wildcard webOnly, property:value entries, nested :is/:not stripping, token cycles, and source locations', () => {
    const css = [
      markSource(
        'theme.css',
        `
:root { --a: var(--b); --b: var(--a); --ok: #ff0000; --alias: var(--ok); }
.dark { --ok: #0000ff; }
@layer { .anon { color: color-mix(in srgb, var(--alias) 50%, white); background-color: color-mix(in srgb, var(--ok) 50%, white); } }
@layer outer.inner {
  .item { color: red; font-size: 12px !important; }
  .bad-mix { color: color-mix(in srgb, var(--a) 50%, white); }
  :is(.group:hover-custom) > .child { display: flex; cursor: grab; opacity: 1; }
}
`,
      ),
    ].join('\n');

    const lint = (text: string) => {
      const findings: any[] = [];
      text.split('\n').forEach((line, idx) => {
        if (line.includes(':hover-custom'))
          findings.push({
            line: idx + 1,
            column: line.indexOf(':hover-custom') + 1,
            id: 'p',
            kind: 's',
            message: 'pseudo',
          });
        if (line.includes('cursor: grab'))
          findings.push({
            line: idx + 1,
            column: line.indexOf('cursor: grab') + 1,
            id: 'd',
            kind: 'd',
            message: 'cursor',
          });
        if (line.includes('color-mix('))
          findings.push({
            line: idx + 1,
            column: line.indexOf('color-mix(') + 1,
            id: 'c',
            kind: 'v',
            message: 'cyclic mix',
          });
      });
      return findings;
    };

    const res = lowerCss(postcss, css, {
      lint,
      webOnly: [':hover*', 'cursor: grab'],
    });
    assert.equal(res.lowered, true);
    assert.equal(res.layers, true);
    // Alias token --alias derives --bake-mix-1 in :root; multi-rule token --ok derives --bake-mix-2 in both :root and .dark.
    assert.equal(res.css.match(/--bake-mix-1:/g)?.length, 1);
    assert.equal(res.css.match(/--bake-mix-2:/g)?.length, 2);
    // Split rule for !important gets reversed layer rank specificity.
    assert.match(res.css, /font-size:\s*12px !important/);
    // Wildcard pseudo inside :is(...) dropped cleanly.
    assert.doesNotMatch(res.css, /:hover-custom/);
    // Cyclic color-mix could not be derived and retains accurate file/selector source location.
    assert.equal(res.findings?.length, 1);
    assert.equal(res.findings?.[0].file, 'theme.css');
    assert.equal(res.findings?.[0].selector, '.bad-mix');
    assert.ok((res.findings?.[0].line ?? 0) > 1);
  });
});
