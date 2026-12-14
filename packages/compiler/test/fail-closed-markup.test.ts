import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { styleCss } from '../src/fail-closed/ast-utils.ts';
import { HEADER_ICONS, headerIconIssues } from '../src/fail-closed/header-icons.ts';
import { constNumber, listIssues } from '../src/fail-closed/list.ts';
import { markupIssues, rootPropParams } from '../src/fail-closed/markup.ts';
import { checkImageSourceSyntax, checkSafeAreaEdgesSyntax } from '../src/fail-closed/octane-primitives.ts';

describe('fail-closed/markup, list, primitives, and header-icons', () => {
  test('converts inline style ASTs to CSS declarations', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    assert.equal(
      styleCss(expr('{ paddingTop: 12, opacity: 0.5, "--skip": 1 }')),
      'x { padding-top: 12px; opacity: 0.5 }',
    );
    assert.equal(styleCss(expr('"color: red"')), 'x { color: red }');
    assert.equal(styleCss(expr('{}')), null);
  });

  test('extracts rootPropParams from App function declarations', () => {
    const ast = parseAst('function App({ title, count = 0, ...rest }) { return null; }');
    const params = rootPropParams(ast, () => true);
    assert.equal(params?.whole, true);
    assert.deepEqual(
      params?.keys.map((k) => [k.name, k.hasDefault]),
      [
        ['title', false],
        ['count', true],
      ],
    );
    assert.equal(
      rootPropParams(parseAst('function Other() {}'), () => true),
      null,
    );
  });

  test('checks markup plans, scroll writes, signal handlers, and native views', () => {
    const ast = parseAst(`
      const count$ = __signalAt(0);
      const ref = { current: null };
      const plan = universalPlan('native', {
        kind: 'host',
        type: 'div',
        bindings: [['onClick', 0], ['ref', 1], ['style', 2]],
        children: [{ kind: 'host', type: 'video', props: {} }],
      });
      universalValue(plan, [count$, ref, { width: 100 }]);
      ref.current.scrollTop = 10;
    `);
    const res = markupIssues(ast, 'ios');
    assert.ok(res.events.has('click'));
    assert.ok(res.views.has('video'));
    assert.equal(res.styles.length, 1);
    assert.equal(res.styles[0].css, 'x { width: 100px }');
    const ids = new Set(res.issues.map((i) => i.id));
    assert.ok(ids.has('event-signal-handle'));
    assert.ok(ids.has('element-scroll-write'));
  });

  test('checks markup-spread, inline SVG unsupported CSS, and universalFor rowRecordStyles', () => {
    const ast = parseAst(`
      const pSvg = universalPlan('native', {
        kind: 'host',
        type: 'svg',
        children: [{ kind: 'host', type: 'rect', bindings: [['style', 0]] }],
      });
      const pSpread = universalPlan('native', {
        kind: 'host',
        type: 'div',
        propsSlot: 0,
      });
      const pRow = universalPlan('native', {
        kind: 'host',
        type: 'div',
        bindings: [['style', 0]],
      });
      const Comp = defineUniversalComponent('native', function Comp() {
        const rows = [];
        rows.push({ style: { paddingTop: 8 } });
        universalValue(pSvg, [{ filter: 'blur(4px)' }]);
        universalValue(pSpread, [props([['spread', null, dynamicObj]])]);
        return universalFor(rows, (r) => r.id, (row) => universalValue(pRow, [row.style]));
      });
      Comp();
    `);
    const res = markupIssues(ast, 'ios');
    const ids = new Set(res.issues.map((i) => i.id));
    assert.ok(ids.has('svg-css'));
    assert.ok(ids.has('markup-spread'));
    assert.ok(res.styles.some((s) => s.css === 'x { padding-top: 8px }'));
  });

  test('validates Image source and SafeAreaView edges syntax', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    assert.doesNotThrow(() => checkImageSourceSyntax(expr('{ uri: "https://example.com/a.png" }')));
    assert.throws(() => checkImageSourceSyntax(expr('[]')));
    assert.throws(() => checkImageSourceSyntax(expr('{ src: "x" }')));

    assert.doesNotThrow(() => checkSafeAreaEdgesSyntax(expr('["top", "bottom"]')));
    assert.throws(() => checkSafeAreaEdgesSyntax(expr('["invalid"]')));
    assert.throws(() => checkSafeAreaEdgesSyntax(expr('{}')));
  });

  test('evaluates constNumber and checks Octane List constraints', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    assert.equal(
      constNumber(expr('24 * 2 + 4'), () => undefined),
      52,
    );
    assert.equal(
      constNumber(expr('-10'), () => undefined),
      -10,
    );

    const ast = parseAst(`
      const List = defineUniversalComponent('native', function BakeList(p) { return p; });
      universalComponent('native', List, props([['set', 'numColumns', 2]]));
    `);
    const ids = listIssues(ast).map((i) => i.id);
    assert.ok(ids.includes('list-grid'));
    assert.ok(ids.includes('list-variable-height'));
  });

  test('checks Header SF Symbol icons on non-Apple targets', () => {
    const validIcon = Object.keys(HEADER_ICONS)[0];
    const ast = parseAst(`
      const items = [{ systemImage: ${JSON.stringify(validIcon)} }, { systemImage: "nonexistent.symbol.xyz" }];
      const p = { rightItems: items };
    `);
    assert.deepEqual(headerIconIssues(ast, 'ios'), []);
    assert.deepEqual(headerIconIssues(ast, 'mac'), []);
    const androidIssues = headerIconIssues(ast, 'android');
    assert.equal(androidIssues.length, 1);
    assert.equal(androidIssues[0].id, 'header-icon');
    assert.equal(androidIssues[0].subject, 'nonexistent.symbol.xyz');
  });
});
