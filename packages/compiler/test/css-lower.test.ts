import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import * as bakeCliInternal from '../../cli/dist/internal.js';
import { lowerCss } from '../src/css/lower.ts';
import { settleBaselineLayer, usesCascadeLayers } from '../src/css/layers.ts';
import { evaluateCondition, parseCondition } from '../src/css/supports.ts';
import { BASELINE_LAYER, WEB_ONLY, gate, markSource, mayNeedLowering, withoutSourceMarks } from '../src/css/utils.ts';

const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const { nativeTool } = bakeCliInternal as { nativeTool: (name: string) => string };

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
      baseline: 'baseline.css',
      supports: (decls) => decls.map((d) => d.includes('flex')),
    });
    assert.equal(res.lowered, true);
    assert.equal(res.layers, true);
    // Native engine features stay standard CSS (no :not(#_...) or --bake-mix-N hacks).
    assert.match(res.css, /^@layer bake-controls;/);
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
    assert.doesNotMatch(settleBaselineLayer(p, onlyBaseline), /@layer/);

    const withAuthorLayer = `@layer ${BASELINE_LAYER} { button { margin: 0; } }\n@layer theme { button { color: red; } }`;
    assert.equal(usesCascadeLayers(p, withAuthorLayer), true);
    assert.equal(settleBaselineLayer(p, withAuthorLayer), withAuthorLayer);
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

  // Issue #410: CSS accepted natively by `bake-css-lint` must not be hidden inside
  // `@supports not (-bake-native: true)` in example, template, or non-fixture test stylesheets.
  describe('example, template, and test stylesheets do not hide native-supported CSS in @supports not (-bake-native: true)', () => {
    const collectDecls = (relPath: string) => {
      const source = readFileSync(resolve(repoRoot, relPath), 'utf8');
      const { css } = lowerCss(postcss, markSource(relPath, source));
      const root = postcss().parse(css);
      const decls: Array<{ prop: string; selector: string; value: string; media: string | null; webOnly: boolean }> =
        [];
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
        decls.push({
          prop: decl.prop,
          selector,
          value: decl.value.trim(),
          media: enclosingMedia(decl),
          webOnly: isWebOnly(decl),
        });
      });
      return decls;
    };

    test.each([
      'examples/navigation/src/styles.css',
      'examples/tabs/src/styles.css',
      'examples/fetch/src/styles.css',
      'examples/inspect/src/styles.css',
      'examples/ui/src/styles.css',
      'packages/create-bake-app/templates/octane-blank/src/styles.css',
      'packages/create-bake-app/templates/react-blank/src/styles.css',
    ])('%s emits unguarded :root { color-scheme: light dark }', (relPath) => {
      const schemes = collectDecls(relPath).filter((d) => d.prop === 'color-scheme');
      assert.deepEqual(schemes, [
        { prop: 'color-scheme', selector: ':root', value: 'light dark', media: null, webOnly: false },
      ]);
    });

    test('examples/app/src/styles.css emits unguarded dark/light color-scheme and cursor declarations', () => {
      const all = collectDecls('examples/app/src/styles.css');
      assert.deepEqual(
        all.filter((d) => d.prop === 'color-scheme'),
        [
          { prop: 'color-scheme', selector: ':root', value: 'dark', media: null, webOnly: false },
          {
            prop: 'color-scheme',
            selector: ':root',
            value: 'light',
            media: '(prefers-color-scheme: light)',
            webOnly: false,
          },
        ],
      );
      const cursors = all.filter((d) => d.prop === 'cursor');
      assert.ok(cursors.length > 0, 'cursor declarations should remain');
      assert.ok(
        cursors.every((c) => !c.webOnly),
        'supported cursor declarations must not be hidden inside @supports not (-bake-native: true)',
      );
    });

    test('examples/stress-views/src/styles.css emits unguarded color-scheme and touch-action while keeping user-select web-only', () => {
      const all = collectDecls('examples/stress-views/src/styles.css');
      assert.deepEqual(
        all.filter((d) => d.prop === 'color-scheme'),
        [{ prop: 'color-scheme', selector: ':root', value: 'dark', media: null, webOnly: false }],
      );
      assert.deepEqual(
        all.filter((d) => d.prop === 'touch-action'),
        [{ prop: 'touch-action', selector: '.stage', value: 'none', media: null, webOnly: false }],
      );
      assert.deepEqual(
        all.filter((d) => d.prop === 'user-select'),
        [{ prop: 'user-select', selector: '.stage', value: 'none', media: null, webOnly: true }],
      );
    });

    test.each([
      ['examples/drag-card/src/styles.css', '.card', 'none'],
      ['examples/pretext/src/styles.css', '.ed-stage', 'none'],
      ['examples/pretext/src/styles.css', '.slider', 'pan-y'],
      ['examples/product-detail/src/styles.css', '.hero', 'none'],
      ['examples/webgpu/src/style.css', '.game, .world, .arena, .stick, .control, .fire', 'none'],
    ])('%s emits unguarded touch-action for %s', (relPath, selector, value) => {
      const matches = collectDecls(relPath).filter((d) => d.prop === 'touch-action' && d.selector === selector);
      assert.deepEqual(matches, [{ prop: 'touch-action', selector, value, media: null, webOnly: false }]);
    });

    test('tests/layout-events/react/src/styles.css emits unguarded :focus-within rule', () => {
      const matches = collectDecls('tests/layout-events/react/src/styles.css').filter((d) =>
        d.selector.includes(':focus-within'),
      );
      assert.deepEqual(matches, [
        {
          prop: 'height',
          selector: '#parent.move-on-focus:focus-within #spacer',
          value: '16px',
          media: null,
          webOnly: false,
        },
      ]);
    });

    test('no @supports not (-bake-native: true) block in examples/, tests/, or templates hides CSS accepted by bake-css-lint', () => {
      // Rules that `bake-css-lint` accepts on native targets, but that are intentionally web-only
      // due to browser-vs-native DOM/harness differences. Every entry must match at least one
      // guarded declaration (stale entries fail the test).
      const INTENTIONAL_WEB_ONLY_ALLOWLIST: Record<string, string> = {
        'examples/app/src/starter.css | .link:hover':
          'Intentional web-only hover feedback (native hosts provide pressed/hover feedback; paired with web-only transition: background).',
        'examples/navigation/src/styles.css | header[style*="sticky"]':
          'Dark-mode override for web <Header> inline sticky DOM fallback (native uses OS navigation bar).',
        'examples/navigation/src/styles.css | header[style*="sticky"] button':
          'Dark-mode button tint for web <Header> sticky DOM fallback (native uses OS navigation bar).',
        'examples/swift-ui/src/styles.css | .css-title, .css-sub':
          'Web <BakeView> renders <span> tags requiring display: block for Chromium parity5 alignment (native uses Text primitives).',
        'examples/swift-ui/src/styles.css | .css-btn':
          'Web <BakeView> renders <button> tags requiring display: inline-block and typography reset for Chromium parity5 alignment.',
        'examples/ui/src/styles.css | [role="dialog"]':
          'Styles web <Modal role="dialog"> fallback for <BottomSheet> (native uses OS bottom sheet / ui.css).',
        'examples/ui/src/styles.css | [role="dialog"] .bake-ui-button':
          'Aligns button inside web <Modal role="dialog"> fallback for <BottomSheet>.',
        'tests/e2e/parity5/screens/Overlay.tsrx | .ov-center':
          'Web parity5 overlay backdrop via 100vmax box-shadow (native <Overlay> draws backdropColor natively).',
        'tests/library-css/src/App.tsrx | .nest':
          'Dedicated CSS nesting parity fixture verifying nested @supports not (-bake-native: true).',
        'tests/view-defaults/app/src/styles.css | .mask-icon':
          'Browser mask reference (border-radius: 0 paired with web-only mask: url(...); native uses rounded views).',
        'tests/view-defaults/app/src/styles.css | .grad-box':
          'Browser tiled gradient reference (native renders child stripes at the same positions).',
        'tests/view-defaults/app/src/styles.css | .grad-box.bottom':
          'Browser tiled gradient bottom-position reference (native renders child stripes).',
        'tests/view-defaults/app/src/styles.css | .grad-box.center':
          'Browser tiled gradient center reference (native renders child stripes).',
        'tests/view-defaults/app/src/styles.css | .grad-box > *':
          'Hides native fallback child stripes on web so Chromium paints the CSS gradient tiles.',
      };

      const skip = new Set(['node_modules', 'dist', '.bake', '.out', '.e2e', '.cache', 'build', 'target']);
      const styleSources: Array<{ relPath: string; css: string }> = [];
      const walkSources = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            if (skip.has(entry.name)) continue;
            const full = join(dir, entry.name);
            const rel = relative(repoRoot, full).replaceAll('\\', '/');
            if (rel === 'tests/fail-closed') continue;
            walkSources(full);
          } else if (entry.isFile() && (entry.name.endsWith('.css') || entry.name.endsWith('.tsrx'))) {
            const full = join(dir, entry.name);
            const raw = readFileSync(full, 'utf8');
            if (!raw.includes('-bake-native')) continue;
            const relPath = relative(repoRoot, full).replaceAll('\\', '/');
            if (entry.name.endsWith('.css')) {
              styleSources.push({ relPath, css: raw });
            } else {
              for (const m of raw.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
                if (m[1].includes('-bake-native')) styleSources.push({ relPath, css: m[1] });
              }
            }
          }
        }
      };
      for (const rootDir of ['examples', 'tests', 'packages/create-bake-app/templates']) {
        walkSources(resolve(repoRoot, rootDir));
      }

      const nearestSelector = (node: any): string => {
        for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
          if (p.type === 'rule') return p.selector.replace(/\s+/g, ' ').trim();
        }
        return `@${node.parent?.name ?? 'unknown'}`;
      };

      const wrapContext = (node: any, snippet: string): string => {
        let out = snippet;
        for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
          if (p.type === 'atrule' && p.name === 'supports' && gate(p.params) === WEB_ONLY) continue;
          if (p.type === 'atrule') out = `@${p.name} ${p.params} { ${out} }`;
          else if (p.type === 'rule') out = `${p.selector} { ${out} }`;
        }
        return out;
      };

      const violations: string[] = [];
      const probes: Array<{ relPath: string; selector: string; line: number | string; label: string; css: string }> =
        [];
      const p = postcss();

      for (const { relPath, css } of styleSources) {
        const root = p.parse(css);
        const customProps: string[] = [];
        root.walkDecls((d: any) => {
          if (d.prop.startsWith('--')) customProps.push(`${d.prop}: ${d.value};`);
        });
        const varsCss = customProps.length ? `:root { ${customProps.join(' ')} }\n` : '';
        root.walkAtRules('supports', (sup: any) => {
          if (gate(sup.params) !== WEB_ONLY) return;
          if (!sup.nodes || sup.nodes.length === 0) {
            violations.push(`${relPath}:${sup.source?.start?.line ?? '?'}: empty @supports not (-bake-native: true)`);
            return;
          }
          sup.walkDecls((decl: any) => {
            const selector = nearestSelector(decl);
            const snippet = wrapContext(decl, `${decl.prop}: ${decl.value}${decl.important ? ' !important' : ''};`);
            probes.push({
              relPath,
              selector,
              line: decl.source?.start?.line ?? '?',
              label: `${selector} { ${decl.prop}: ${decl.value.replace(/\s+/g, ' ').trim()} }`,
              css: varsCss + snippet,
            });
          });
        });
      }

      const lintBin = nativeTool('bake-css-lint');
      const rejected = new Set<number>();
      for (const target of ['ios', 'android', 'mac', 'windows']) {
        const payload = { sources: probes.map((probe, i) => ({ file: String(i), line: 1, css: probe.css })), target };
        const findings = JSON.parse(execFileSync(lintBin, { input: JSON.stringify(payload), encoding: 'utf8' }));
        for (const f of findings) {
          const idx = Number(f.file);
          if (!Number.isNaN(idx)) rejected.add(idx);
        }
      }

      const matchedAllowlist = new Set<string>();
      for (let i = 0; i < probes.length; i++) {
        if (rejected.has(i)) continue;
        const probe = probes[i];
        const key = `${probe.relPath} | ${probe.selector}`;
        if (key in INTENTIONAL_WEB_ONLY_ALLOWLIST) {
          matchedAllowlist.add(key);
        } else {
          violations.push(
            `${probe.relPath}:${probe.line}: ${probe.label} is accepted by bake-css-lint on all native targets — unguard it or justify in INTENTIONAL_WEB_ONLY_ALLOWLIST`,
          );
        }
      }

      const staleAllowlist = Object.keys(INTENTIONAL_WEB_ONLY_ALLOWLIST).filter((k) => !matchedAllowlist.has(k));
      assert.deepEqual(
        staleAllowlist,
        [],
        `Stale INTENTIONAL_WEB_ONLY_ALLOWLIST entries: ${staleAllowlist.join(', ')}`,
      );
      assert.deepEqual(violations, [], `Unnecessarily guarded native CSS found:\n${violations.join('\n')}`);
    });
  });
});
