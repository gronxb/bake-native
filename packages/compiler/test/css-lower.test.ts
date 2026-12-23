import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { lowerCss } from '../src/css/lower.ts';
import { inOwnLayer, settleBaselineLayer, usesCascadeLayers } from '../src/css/layers.ts';
import { evaluateCondition, parseCondition } from '../src/css/supports.ts';
import { BASELINE_LAYER, WEB_ONLY, gate, markSource, mayNeedLowering, withoutSourceMarks } from '../src/css/utils.ts';

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('css.webOnly', () => {
  function lint(css: string) {
    return css.split('\n').flatMap((line, index) => {
      const at = line.search(/:invalid|will-change|\(\s*,|,\s*\)/);
      return at < 0 ? [] : [{ line: index + 1, column: at + 1, id: 'css', kind: 'unsupported', message: line }];
    });
  }

  test.each([
    ['.box:is(:invalid, .bad)', '.box:is(.bad)'],
    ['.box:is(:not(:invalid), .bad)', '.box:is(.bad)'],
    ['.box:where(.bad, :invalid)', '.box:where(.bad)'],
    ['.box:not(:invalid, .bad)', '.box:not(.bad)', null],
    ['.box:not(:is(:invalid, .bad))', '.box:not(:is(.bad))', null],
    ['.box:is(:invalid)', '.box', null],
    ['.box:invalid', '.box', null],
    ['.box:is(#id:invalid, .bad)', '.box:is(#id, .bad)', '.box:is(.bad)'],
    ['.box:where(:invalid, .bad)', '.box:where(.bad)'],
    ['.box:is(:where(:invalid, .bad), .ok)', '.box:is(:where(.bad), .ok)'],
    ['.box:is(:invalid, .bad):invalid', '.box:is(.bad)', null],
    ['.box:is(:invalid, [title="a,b"], [data-x=one\\,two])', '.box:is([title="a,b"], [data-x=one\\,two])'],
    ['.box:where(:invalid, :invalid)', '.box', null],
  ])('filters %s without widening matches', (selector, expected, emitted = expected) => {
    const probes: string[] = [];
    const result = lowerCss(postcss, `@layer a;\n${selector}, .keep { color: red; }`, {
      webOnly: [':invalid'],
      lint,
      probe(lines) {
        probes.push(...lines);
        return lines.map((line) => !lint(line).length);
      },
    });
    assert.equal(probes.at(-1), `${expected}{}`);
    assert.equal(result.css, `@layer a;\n${emitted ? emitted + ',' : ''} .keep { color: red; }`);
    assert.deepEqual(result.dropped, [{ entry: ':invalid', text: selector }]);
    assert.deepEqual(result.findings, []);
  });

  test('rewrites multiple lists without changing sibling selectors or quoted commas', () => {
    const css = '.first,  .box:is(:invalid, .bad):where([title="x,y"], :invalid),.last { color: red; }';
    const result = lowerCss(postcss, css, { lint, webOnly: [':invalid'] });
    assert.equal(result.css, '.first,  .box:is(.bad):where([title="x,y"]),.last { color: red; }');
    assert.deepEqual(result.findings, []);
  });

  test('filters a plain declaration without modern syntax', () => {
    const result = lowerCss(postcss, '.box {\n  will-change: transform;\n}', { lint, webOnly: ['will-change'] });
    assert.equal(result.css, '');
    assert.deepEqual(result.dropped, [{ entry: 'will-change', text: 'will-change: transform' }]);
  });

  test('unmatched entries preserve supported CSS and unrelated diagnostics', () => {
    const css = '.box { color: red; will-change: transform; }';
    const result = lowerCss(postcss, css, { lint, webOnly: ['color', ':invalid'] });
    assert.equal(result.css, css);
    assert.deepEqual(result.dropped, []);
    assert.equal(result.findings?.length, 1);
  });

  test('plain CSS without entries never calls PostCSS', () => {
    const css = '.box { color: red; }';
    for (const webOnly of [undefined, [], ['  ']]) {
      assert.deepEqual(
        lowerCss(() => assert.fail('parsed'), css, { lint, webOnly }),
        { css, lowered: false },
      );
    }
  });
});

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

  test('preserves native @layer, @property, oklch, and color-mix while wrapping baseline, folding @supports, and normalizing escaped quotes', () => {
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
      baseline: ['baseline.css'],
      supports: (decls) => decls.map((d) => d.includes('flex')),
    });
    assert.equal(res.lowered, true);
    assert.equal(res.layers, true);
    // Native engine features stay standard CSS (no :not(#_...) or --bake-mix-N hacks).
    assert.match(res.css, /^@layer bake-controls, bake-ui;/);
    assert.match(res.css, /@layer bake-controls \{\s*\.ctrl \{ color: black; \}\s*\}/);
    assert.match(res.css, /@layer base, utilities;/);
    assert.match(res.css, /@property --tw-ring/);
    assert.match(res.css, /oklch\(0\.6 0\.2 250\)/);
    assert.match(res.css, /color-mix\(in oklab, var\(--primary\) 50%, transparent\)/);
    assert.doesNotMatch(res.css, /:not\(#_/);
    assert.doesNotMatch(res.css, /--bake-mix-/);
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
    assert.doesNotMatch(settleBaselineLayer(p, [onlyBaseline])[0], /@layer/);

    const withAuthorLayer = `@layer ${BASELINE_LAYER} { button { margin: 0; } }\n@layer theme { button { color: red; } }`;
    assert.equal(usesCascadeLayers(p, withAuthorLayer), true);
    assert.deepEqual(settleBaselineLayer(p, [onlyBaseline, withAuthorLayer]), [
      `@layer ${BASELINE_LAYER}, bake-ui;${onlyBaseline}`,
      `@layer ${BASELINE_LAYER}, bake-ui;${withAuthorLayer}`,
    ]);
  });

  test('the ready-made parts are where the app names their layer, whichever stylesheet loads first', () => {
    const p = postcss();
    const parts = inOwnLayer('.part { color: red; }', true);
    const line = (...sheets: string[]) =>
      /^(?:@charset "utf-8";)?@layer ([^;]*);/.exec(settleBaselineLayer(p, sheets).at(-1)!)?.[1];
    const names = (css: string) => line(css, parts);
    assert.equal(names('@layer theme, base, bake-ui, components;'), 'bake-controls, theme, base, bake-ui');
    // Its name in a block or an import counts, and so does the layer under a condition the web meets.
    assert.equal(
      names('@layer base { a { color: red; } } @layer bake-ui { .part { margin: 0; } }'),
      'bake-controls, base, bake-ui',
    );
    assert.equal(names('@import "reset.css" layer(reset); @layer bake-ui.own;'), 'bake-controls, reset, bake-ui');
    assert.equal(
      names('@supports not (-bake-native: true) { @layer preflight { a { color: red; } } } @layer base, bake-ui;'),
      'bake-controls, preflight, base, bake-ui',
    );
    assert.equal(
      names('@supports (-bake-native: true) { @layer own { a { color: red; } } } @layer base, bake-ui;'),
      'bake-controls, base, bake-ui',
    );
    // Across stylesheets, in the order they load.
    assert.equal(line('@layer first;', '@layer base, bake-ui;', parts), 'bake-controls, first, base, bake-ui');
    // Not named: right above the defaults, below every layer of the app.
    assert.equal(names('@layer theme, base;'), 'bake-controls, bake-ui');
    assert.equal(line('@charset "utf-8";@layer base, bake-ui;'), 'bake-controls, base, bake-ui');
    // No layer of the app: the parts have none either.
    assert.deepEqual(settleBaselineLayer(p, ['.app { color: red; }', parts]).join('').includes('@layer'), false);
    assert.equal(settleBaselineLayer(p, ['@layer base, bake-ui;', parts])[1].match(/bake-ui \{/g)?.length, 1);
  });

  test('native: the parts are in their layer, in front of the app if it does not name it', () => {
    const lower = (app: string) =>
      lowerCss(postcss, [markSource('ui.css', '.part { color: red; }'), markSource('app.css', app)].join('\n'), {
        parts: ['ui.css'],
        supports: (list) => list.map(() => true),
      }).css;
    assert.match(
      lower('@layer theme, base, bake-ui, utilities;'),
      /^@layer bake-controls, theme, base, bake-ui;\s*@layer bake-ui \{\s*\.part/,
    );
    assert.match(lower('@layer theme, base;'), /^@layer bake-controls, bake-ui;\s*@layer bake-ui \{/);
    assert.doesNotMatch(lower('.app { color: red; }'), /@layer/);
  });

  test('handles wildcard webOnly, property:value entries, nested :is/:not stripping, and source locations inside @layer', () => {
    const css = [
      markSource(
        'theme.css',
        `
:root { --ok: #ff0000; --alias: var(--ok); }
.dark { --ok: #0000ff; }
@layer { .anon { color: color-mix(in srgb, var(--alias) 50%, white); background-color: color-mix(in srgb, var(--ok) 50%, white); } }
@layer outer.inner {
  .item { color: red; font-size: 12px !important; }
  .bad-mix { color: color-mix(in bogus, var(--ok) 50%, white); }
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
        if (line.includes('color-mix(in bogus'))
          findings.push({
            line: idx + 1,
            column: line.indexOf('color-mix(in bogus') + 1,
            id: 'c',
            kind: 'v',
            message: 'invalid mix',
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
    // Native @layer blocks and valid color-mix() stay untouched without synthetic --bake-mix-N vars.
    assert.match(res.css, /@layer outer\.inner/);
    assert.doesNotMatch(res.css, /:not\(#_/);
    assert.doesNotMatch(res.css, /--bake-mix-/);
    assert.match(res.css, /font-size:\s*12px !important/);
    // Wildcard pseudo inside :is(...) dropped cleanly.
    assert.doesNotMatch(res.css, /:hover-custom/);
    // Unresolved lint finding retains accurate file/selector source location.
    assert.equal(res.findings?.length, 1);
    assert.equal(res.findings?.[0].file, 'theme.css');
    assert.equal(res.findings?.[0].selector, '.bad-mix');
    assert.ok((res.findings?.[0].line ?? 0) > 1);
  });

  // Tailwind v4 writes `rounded-full` as `calc(infinity * 1px)`. Its production pass folds that to
  // 2147483647px; `bake dev` runs Tailwind for development, so the lowering folds it the same way.
  describe('calc() of an infinite length', () => {
    const lowered = (value: string) =>
      lowerCss(postcss, markSource('app.css', `.a { border-radius: ${value}; }`))
        .css.replace(/\s+/g, ' ')
        .trim();

    test.each([
      ['calc(infinity * 1px)', '2147483647px'],
      ['calc(1px * infinity)', '2147483647px'],
      ['calc(infinity*1px)', '2147483647px'],
      ['calc( INFINITY  *  1PX )', '2147483647px'],
      ['calc(-infinity * 1px)', '-2147483648px'],
      ['calc(1px * -infinity)', '-2147483648px'],
      ['calc(infinity * -1px)', '-2147483648px'],
      ['calc(-infinity * -1px)', '2147483647px'],
      ['calc(infinity * 2px)', '2147483647px'],
      ['calc(infinity * 1.5em)', '2147483647em'],
      ['calc(infinity * 1rem)', '2147483647rem'],
      ['calc(infinity * 1vw)', '2147483647vw'],
      ['calc(infinity * 1%)', '2147483647%'],
      ['calc(infinity * 1px) / 2px', '2147483647px / 2px'],
      ['calc(infinity * 1px) calc(infinity * 1rem)', '2147483647px 2147483647rem'],
      ['var(--r, calc(infinity * 1px))', 'var(--r, 2147483647px)'],
    ])('%s -> %s', (value, expected) => {
      assert.equal(lowered(value), `.a { border-radius: ${expected}; }`);
    });

    // Deliberately unmatched (Tailwind never writes these): they stay as written, so the CSS check
    // still rejects them in dev and build alike.
    test.each([
      'calc(infinity * 0px)',
      'calc(infinity)',
      'calc(infinity * 1deg)',
      'calc(infinity * 1s)',
      'calc(infinity / 1px)',
      'calc(infinity * 1px + 2px)',
      'calc(infinity * 1px * 1px)',
      'calc(NaN * 1px)',
    ])('%s stays as written', (value) => {
      assert.equal(lowered(value), `.a { border-radius: ${value}; }`);
    });

    test('a sheet with no other lowering still gets it, and a layered (Tailwind) sheet too', () => {
      const bare = markSource('app.css', '.pill { border-radius: calc(infinity * 1px); }');
      assert.equal(mayNeedLowering(bare), true);
      const plain = lowerCss(postcss, bare);
      assert.equal(plain.lowered, true);
      assert.match(plain.css, /\.pill \{ border-radius: 2147483647px; \}/);

      const layered = lowerCss(
        postcss,
        markSource('app.css', '@layer utilities { .rounded-full { border-radius: calc(infinity * 1px); } }'),
      );
      assert.equal(layered.lowered, true);
      assert.match(layered.css, /\.rounded-full[^{]* \{ border-radius: 2147483647px; \}/);
      assert.doesNotMatch(layered.css, /infinity/);
    });
  });

  // Issue #410: `color-scheme` is supported natively by `bake-css` and must not be hidden inside
  // `@supports not (-bake-native: true)` in example stylesheets.
  describe('example stylesheets emit unguarded color-scheme into native CSS', () => {
    const collectColorSchemes = (relPath: string) => {
      const source = readFileSync(resolve(repoRoot, relPath), 'utf8');
      const { css } = lowerCss(postcss, markSource(relPath, source));
      const root = postcss().parse(css);
      const decls: Array<{ selector: string; value: string; media: string | null; webOnly: boolean }> = [];
      const cursors: Array<{ selector: string; value: string; webOnly: boolean }> = [];
      const isWebOnly = (node: any): boolean => {
        for (let p = node.parent; p; p = p.parent) {
          if (p.type === 'atrule' && p.name === 'supports' && gate(p.params) === WEB_ONLY) return true;
        }
        return false;
      };
      const enclosingMedia = (node: any): string | null => {
        for (let p = node.parent; p; p = p.parent) {
          if (p.type === 'atrule' && p.name === 'media') return p.params.trim();
        }
        return null;
      };
      root.walkDecls((decl: any) => {
        const selector = decl.parent?.type === 'rule' ? decl.parent.selector.trim() : '';
        if (decl.prop === 'color-scheme') {
          decls.push({
            selector,
            value: decl.value.trim(),
            media: enclosingMedia(decl),
            webOnly: isWebOnly(decl),
          });
        } else if (decl.prop === 'cursor') {
          cursors.push({ selector, value: decl.value.trim(), webOnly: isWebOnly(decl) });
        }
      });
      return { decls, cursors };
    };

    test.each([
      'examples/navigation/src/styles.css',
      'examples/tabs/src/styles.css',
      'examples/fetch/src/styles.css',
      'examples/inspect/src/styles.css',
    ])('%s emits unguarded :root { color-scheme: light dark }', (relPath) => {
      const { decls } = collectColorSchemes(relPath);
      assert.deepEqual(decls, [{ selector: ':root', value: 'light dark', media: null, webOnly: false }]);
    });

    test('examples/app/src/styles.css emits unguarded dark/light color-scheme while keeping cursor web-only', () => {
      const { decls, cursors } = collectColorSchemes('examples/app/src/styles.css');
      assert.deepEqual(decls, [
        { selector: ':root', value: 'dark', media: null, webOnly: false },
        { selector: ':root', value: 'light', media: '(prefers-color-scheme: light)', webOnly: false },
      ]);
      assert.ok(cursors.length > 0, 'web-only cursor declarations should remain');
      assert.ok(
        cursors.every((c) => c.webOnly),
        'cursor declarations should remain inside @supports not (-bake-native: true)',
      );
    });
  });
});
