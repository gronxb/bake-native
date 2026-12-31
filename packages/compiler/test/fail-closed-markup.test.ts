import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { styleCss } from '../src/fail-closed/ast-utils.ts';
import { HEADER_ICONS, headerIconIssues } from '../src/fail-closed/header-icons.ts';
import { constNumber, listIssues } from '../src/fail-closed/list.ts';
import { markupIssues, rootPropParams } from '../src/fail-closed/markup.ts';
import { checkImageSourceSyntax, checkSafeAreaEdgesSyntax } from '../src/fail-closed/octane-primitives.ts';

describe('fail-closed/markup, list, primitives, and header-icons', () => {
  test('discovers the Canvas subtype in live custom views and host plans', () => {
    for (const code of [
      'jsx(vendor.CustomView, { customTypeId: 6 })',
      'jsx("bake-custom", { customTypeId: CUSTOM_TYPE.Canvas })',
      'component("native", CustomView, props([["set", "customTypeId", CUSTOM_TYPE.Canvas]]))',
      'component("native", "bake-custom", {customTypeId: 6})',
      'const p = plan("native", {kind:"host", type:"bake-custom", props:{customTypeId:6}}); use(p, [])',
      'const p = plan("native", {kind:"host", type:"bake-custom", bindings:[["customTypeId",0]]}); use(p, [6])',
      'const p = plan("native", {kind:"host", type:"bake-custom", propsSlot:0}); use(p, [props([["set","customTypeId",CUSTOM_TYPE.Canvas]])])',
    ]) {
      assert.ok(markupIssues(parseAst(code), 'windows').views.has('canvas'), code);
      if (code.startsWith('jsx(')) {
        assert.ok(markupIssues(parseAst(code), 'android', { renderer: 'react', code }).views.has('canvas'), code);
      }
    }
    for (const code of [
      'jsx(CustomView, {customTypeId: 12})',
      'jsx("div", {customTypeId: 6})',
      'const p = plan("native", {kind:"host", type:"bake-custom", props:{customTypeId:6}})',
    ]) {
      assert.equal(markupIssues(parseAst(code), 'windows').views.has('canvas'), false, code);
    }
  });

  test('refuses points on an app-registered custom view and names customPayload', () => {
    const found = (code: string, options = {}) =>
      markupIssues(parseAst(code), 'ios', options).issues.filter((i) => i.id === 'custom-view-points');
    for (const code of [
      'jsx(CustomView, { customTypeId: 100, points: data })',
      'jsx("bake-custom", { customTypeId: customViewTypeId("spark"), points: data })',
      'component("native", CustomView, props([["set", "customTypeId", 201], ["set", "points", data]]))',
      'const p = plan("native", {kind:"host", type:"bake-custom", props:{customTypeId:100}, bindings:[["points",0]]}); use(p, [data])',
      'const p = plan("native", {kind:"host", type:"bake-custom", bindings:[["customTypeId",0],["points",1]]}); use(p, [100, data])',
      'const p = plan("native", {kind:"host", type:"bake-custom", propsSlot:0}); use(p, [props([["set","customTypeId",100],["set","points",data]])])',
    ]) {
      assert.equal(found(code).length, 1, code);
      assert.match(found(code)[0].message, /customPayload/);
      if (code.startsWith('jsx(')) assert.equal(found(code, { renderer: 'react', code }).length, 1, code);
    }
    for (const code of [
      'jsx(Chart, { points: data })',
      'jsx(CustomView, { customTypeId: 1, points: data })',
      'jsx(CustomView, { customTypeId: 100, customPayload: { points: data } })',
      'jsx(Other, { customTypeId: 100, points: data })',
    ]) {
      assert.deepEqual(found(code), [], code);
      assert.deepEqual(found(code, { renderer: 'react', code }), [], code);
    }
  });

  test('checks scoped SVG and nested text rules only where their classes match', () => {
    const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');
    const code = `
      registerUniversalStyles('/src/App.tsrx', [{css: '.tag.s {padding: 0 5%} .dot.s {transform: rotate(5deg)}'}]);
      const p = plan('native', {kind: 'range', children: [
        {kind:'host', type:'bake-text', props:{class:'tag s', dir:'ltr'}, children:[
          {kind:'host', type:'bake-text', props:{class:'tag s', dir:'rtl'}},
          {kind:'host', type:'bake-text', props:{class:'tag other'}}
        ]},
        {kind:'host', type:'svg', children:[
          {kind:'host', type:'circle', props:{class:'dot s'}},
          {kind:'host', type:'circle', props:{class:'dot other'}}
        ]}
      ]});
      use(p, []);`;
    const result = markupIssues(parseAst(code), 'windows', { postcss });
    assert.deepEqual(result.issues.map((item) => item.id).sort(), [
      'css-inline-isolate',
      'css-inline-percent-edge',
      'svg-css',
    ]);
  });

  test('checks a block by the elements around its slot', () => {
    const postcss = () => createRequire(import.meta.resolve('vite'))('postcss');
    const found = (root: string, block: string) => {
      const code = `
        registerUniversalStyles('/src/App.tsrx', [{css: '.tag {padding: 0 5%} .dot {transform: rotate(5deg)}'}]);
        const text = universalPlan('native', {kind:'host', type:'bake-text', props:{class:'tag', dir:'rtl'}});
        const shape = universalPlan('native', {kind:'host', type:'circle', props:{class:'dot'}});
        const range = universalPlan('native', {kind:'range', children:[{kind:'slot', slot:0}]});
        const root = universalPlan('native', ${root});
        universalValue(root, ['a value of a prop', ${block}]);`;
      const { issues } = markupIssues(parseAst(code), 'windows', { postcss });
      return issues.map((i) => i.id).sort();
    };
    const box = (type: string, child = "{kind:'slot', slot:1}") => `{kind:'host', type:'${type}', children:[${child}]}`;
    const text = 'universalIf(on, () => universalValue(text, []))';
    const shape = 'universalIf(on, () => universalValue(shape, []))';
    const nested = (block: string) => `universalFor(rows, key, (row) => universalValue(range, [${block}]))`;
    const passed = (block: string) =>
      `universalComponent('native', Wrap, universalProps([], universalChildren('native', () => ${block})))`;
    const inline = ['css-inline-isolate', 'css-inline-percent-edge'];

    for (const wrap of [(block: string) => block, nested]) {
      assert.deepEqual(found(box('bake-text'), wrap(text)), inline);
      assert.deepEqual(found(box('bake-container'), wrap(text)), []);
      assert.deepEqual(found(box('bake-text', box('bake-container')), wrap(text)), []);
      assert.deepEqual(found(box('svg'), wrap(shape)), ['svg-css']);
      assert.deepEqual(found(box('svg', box('g')), wrap(shape)), ['svg-css']);
      assert.deepEqual(found(box('bake-container'), wrap(shape)), ['element-svg-context']);
    }
    // A component may render its children in a box, but a shape still needs the <svg> around it.
    assert.deepEqual(found(box('bake-text'), passed(text)), []);
    assert.deepEqual(found(box('svg'), passed(shape)), ['svg-css']);
    assert.deepEqual(found(box('bake-container'), passed(shape)), ['element-svg-context']);
  });

  test('rejects standalone SVG descendants and HTML without registering a Canvas view', () => {
    const program = parseAst(`
      const p = universalPlan('native', { kind: 'host', type: 'bake-container', children: [
        { kind: 'host', type: 'path' },
        { kind: 'host', type: 'svg', children: [{ kind: 'host', type: 'g', children: [{kind:'host', type:'path'}] }] },
        { kind: 'host', type: 'div' },
        { kind: 'host', type: 'canvas' },
        { kind: 'host', type: 'bake-view-video' }
      ] });
      universalValue(p, []);
      universalComponent('native', 'circle', {});
    `);
    const { issues, views } = markupIssues(program, 'ios');
    assert.deepEqual(
      issues.map((i) => [i.id, i.subject]),
      [
        ['element-svg-context', 'circle'],
        ['element-svg-context', 'path'],
        ['element-div', 'div'],
        ['element-canvas', 'canvas'],
      ],
    );
    assert.deepEqual([...views], ['bake-view-video']);
  });

  test('converts inline style ASTs to CSS declarations including static custom properties', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    assert.equal(
      styleCss(expr('{ paddingTop: 12, opacity: 0.5, "--gap": 8, "--offset": -4, "--bg": "#111" }')),
      'x { padding-top: 12px; opacity: 0.5; --gap: 8; --offset: -4; --bg: #111 }',
    );
    assert.equal(
      styleCss(expr('{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" }')),
      'x { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }',
    );
    assert.equal(styleCss(expr('"color: red"')), 'x { color: red }');
    assert.equal(styleCss(expr('{}')), null);
    // Null, undefined, and empty-string custom property values are omitted.
    assert.equal(styleCss(expr('{ "--a": null, "--b": undefined, "--c": "" }')), null);
    // A value only known at run time is passed on as unknown, each value it is known to have as it is.
    for (const [value, expected] of [
      ['spacing', ['var(--bake-computed)']],
      ['String(n) + "px"', ['var(--bake-computed)']],
      ['`${n}px`', ['var(--bake-computed)']],
      ['-n', ['var(--bake-computed)']],
      ['on ? "3px" : "0px"', ['3px', '0px']],
      ['on ? "3px" : size', ['3px', 'var(--bake-computed)']],
      ['on && "3px"', ['3px']],
      ['size ?? "0px"', ['var(--bake-computed)', '0px']],
    ] as const) {
      const css = (name: string) => `x { ${expected.map((v) => `${name}: ${v}`).join('; ')} }`;
      assert.equal(styleCss(expr(`{ "--gap": ${value} }`)), css('--gap'), value);
      assert.equal(styleCss(expr(`{ width: ${value} }`)), css('width'), value);
    }
    assert.equal(styleCss(expr('{ "--gap": on ? "3px" : undefined }')), 'x { --gap: 3px }');
    // The bundler writes `undefined` as `void 0`. It sets nothing.
    assert.equal(styleCss(expr('{ "--gap": on ? "3px" : void 0 }')), 'x { --gap: 3px }');
    assert.equal(styleCss(expr('{ width: void 0 }')), null);
    // A value of another kind is no unknown value: the property is checked by name.
    assert.equal(styleCss(expr('{ width: undefined, transform: [{ scale: n }] }')), 'x { transform: initial }');
    // Static custom property values with unsupported CSS functions or data URIs with `;` inside url() are emitted directly.
    assert.equal(styleCss(expr('{ "--bg": "oklch(0.6 0.2 250)" }')), 'x { --bg: oklch(0.6 0.2 250) }');
    assert.equal(
      styleCss(expr('{ "--icon": "url(data:image/svg+xml;base64,PHN2Zz4=)" }')),
      'x { --icon: url(data:image/svg+xml;base64,PHN2Zz4=) }',
    );
    // TS type assertions / parenthesized literals are unwrapped even without a scope resolver.
    assert.equal(
      styleCss({
        type: 'ObjectExpression',
        properties: [
          {
            type: 'Property',
            computed: false,
            key: { type: 'Literal', value: '--bg' },
            value: { type: 'TSAsExpression', expression: { type: 'Literal', value: 'oklch(0.6 0.2 250)' } },
          },
        ],
      }),
      'x { --bg: oklch(0.6 0.2 250) }',
    );
    // Unreadable JS values (blank, semicolon/brace injection, unclosed quotes/comments/parens, trailing backslash, non-primitives)
    // are encoded as invalid declarations so they cannot smuggle past sibling declarations.
    for (const code of [
      '{ "--x": "   " }',
      '{ "--x": "12px; color: red" }',
      '{ "--x": "{bad}" }',
      '{ "--x": "a } b" }',
      '{ "--x": "\\"unclosed" }',
      '{ "--x": "calc(10px" }',
      '{ "--x": "10px /* unclosed" }',
      '{ "--x": "10px \\\\" }',
      '{ "--x": true }',
      '{ "--x": { a: 1 } }',
      '{ "--x": [1, 2] }',
      '{ "--x": NaN }',
      '{ "--x": Infinity }',
    ]) {
      const css = styleCss(expr(code));
      assert.ok(
        css && css.includes('--x: __bake_invalid_var__('),
        `expected invalid custom property marker for ${code}, got ${css}`,
      );
      assert.ok(!css.includes('; color: red'), `must not split injected declaration in ${css}`);
    }
  });

  test('emits static invalid lineHeight values verbatim so bake-css lint fails closed', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    // Valid unitless, normal, and explicit length values
    assert.equal(styleCss(expr('{ lineHeight: 1.5 }')), 'x { line-height: 1.5 }');
    assert.equal(styleCss(expr('{ lineHeight: "1.5" }')), 'x { line-height: 1.5 }');
    assert.equal(styleCss(expr('{ lineHeight: "normal" }')), 'x { line-height: normal }');
    assert.equal(styleCss(expr('{ lineHeight: "24px" }')), 'x { line-height: 24px }');
    // Invalid static values must never degrade to `initial`
    for (const [code, expected] of [
      ['{ lineHeight: -1 }', 'x { line-height: -1 }'],
      ['{ lineHeight: (-1) }', 'x { line-height: -1 }'],
      ['{ lineHeight: "-1.5" }', 'x { line-height: -1.5 }'],
      ['{ lineHeight: "-10px" }', 'x { line-height: -10px }'],
      ['{ lineHeight: "1.5foo" }', 'x { line-height: 1.5foo }'],
      ['{ lineHeight: "auto" }', 'x { line-height: auto }'],
      ['{ lineHeight: "1.5px 2px" }', 'x { line-height: 1.5px 2px }'],
      ['{ lineHeight: NaN }', 'x { line-height: NaN }'],
      ['{ lineHeight: Infinity }', 'x { line-height: Infinity }'],
      ['{ lineHeight: -Infinity }', 'x { line-height: -Infinity }'],
      ['{ lineHeight: +Infinity }', 'x { line-height: +Infinity }'],
    ] as const) {
      assert.equal(styleCss(expr(code)), expected, `unexpected styleCss for ${code}`);
    }
    // TS type assertions around invalid values are also unwrapped
    assert.equal(
      styleCss({
        type: 'ObjectExpression',
        properties: [
          {
            type: 'Property',
            computed: false,
            key: { type: 'Identifier', name: 'lineHeight' },
            value: {
              type: 'TSAsExpression',
              expression: { type: 'UnaryExpression', operator: '-', argument: { type: 'Literal', value: 1 } },
            },
          },
        ],
      }),
      'x { line-height: -1 }',
    );
  });

  test('converts camelCase CSS logical properties with numeric px and multi-value strings while preserving invalid values', () => {
    const expr = (code: string) => (parseAst(`(${code})`).body[0] as any).expression;
    assert.equal(
      styleCss(
        expr(
          '{ paddingInline: 16, marginBlock: 8, insetInlineStart: 12, borderStartStartRadius: 10, inlineSize: 200 }',
        ),
      ),
      'x { padding-inline: 16px; margin-block: 8px; inset-inline-start: 12px; border-start-start-radius: 10px; inline-size: 200px }',
    );
    assert.equal(
      styleCss(expr('{ paddingInline: "8px 24px", marginBlock: "4px 12px", marginInline: "0 auto" }')),
      'x { padding-inline: 8px 24px; margin-block: 4px 12px; margin-inline: 0 auto }',
    );
    assert.equal(
      styleCss(expr('{ paddingInline: 0, insetInlineEnd: -8, borderInlineStart: "2px solid #2563eb" }')),
      'x { padding-inline: 0; inset-inline-end: -8px; border-inline-start: 2px solid #2563eb }',
    );
    // Invalid static logical property values stay verbatim so bake-css lint fails closed
    assert.equal(styleCss(expr('{ paddingInline: -8 }')), 'x { padding-inline: -8px }');
    assert.equal(styleCss(expr('{ paddingInline: "10ch" }')), 'x { padding-inline: 10ch }');
    assert.equal(styleCss(expr('{ paddingInline: "8px 12px 16px" }')), 'x { padding-inline: 8px 12px 16px }');
    assert.equal(
      styleCss(expr('{ borderInlineStart: "2px dashed red" }')),
      'x { border-inline-start: 2px dashed red }',
    );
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
        type: 'bake-container',
        bindings: [['onClick', 0], ['ref', 1], ['style', 2]],
        children: [{ kind: 'host', type: 'bake-view-video', props: {} }],
      });
      universalValue(plan, [count$, ref, { width: 100 }]);
      ref.current.scrollTop = 10;
    `);
    const res = markupIssues(ast, 'ios');
    assert.ok(res.events.has('click'));
    assert.ok(res.views.has('bake-view-video'));
    assert.equal(res.styles.length, 1);
    assert.equal(res.styles[0].css, 'x { width: 100px }');
    const ids = new Set(res.issues.map((i) => i.id));
    assert.ok(ids.has('event-signal-handle'));
    assert.ok(ids.has('element-scroll-write'));
  });

  test('rejects ViewRef writers on intrinsic plan refs and event targets', () => {
    const ast = parseAst(`
      const box = {current: null};
      const plan = universalPlan('native', {kind:'host', type:'bake-container', bindings:[['ref', 0], ['onClick', 1]]});
      universalValue(plan, [box, e => e.currentTarget.setOpacity(0.5)]);
      box.current?.setTransform(1, 2);
    `);
    assert.deepEqual(
      markupIssues(ast, 'ios').issues.map((i) => [i.id, i.subject]),
      [
        ['element-ref-member', 'setOpacity'],
        ['element-ref-member', 'setTransform'],
      ],
    );
  });

  test('checks callback refs in host bindings and spread props', () => {
    const ast = parseAst(`
      const bySlot = universalPlan('native', {kind:'host', type:'bake-container', bindings:[['ref', 0]]});
      const byProps = universalPlan('native', {kind:'host', type:'bake-container', propsSlot:0});
      function bind(el) { el?.setOpacity(0.5); }
      universalValue(bySlot, [bind]);
      universalValue(byProps, [props([['spread', null, {ref: n => n?.setTransform(3, 5)}]])]);
      universalValue(byProps, [props([['set', 'ref', n => n?.setOpacity(0.5)]])]);
    `);
    assert.deepEqual(
      markupIssues(ast, 'ios').issues.map((i) => i.subject),
      ['setOpacity', 'setTransform', 'setOpacity'],
    );
  });

  test('checks event target and document aliases from host plans with no ref', () => {
    const ast = parseAst(`
      const plan = universalPlan('native', {kind:'host', type:'bake-container', bindings:[['onClick', 0]]});
      universalValue(plan, [e => {
        e.target.matches('.danger');
        e.currentTarget.ownerDocument.addEventListener('keydown', fn);
      }]);
      universalValue(plan, [handle]);
      function handle({target: button, currentTarget}) {
        const {ownerDocument: doc} = currentTarget;
        doc.activeElement?.closest('dialog');
        button.addEventListener('madeup', fn);
        button.getBoundingClientRect();
      }
    `);
    assert.deepEqual(
      markupIssues(ast, 'ios').issues.map((i) => [i.id, i.subject]),
      [
        ['element-ref-member', 'matches'],
        ['element-ref-member', 'addEventListener'],
        ['element-ref-member', 'closest'],
        ['element-ref-event', 'element:madeup'],
      ],
    );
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
        type: 'bake-container',
        propsSlot: 0,
      });
      const pRow = universalPlan('native', {
        kind: 'host',
        type: 'bake-container',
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

  test('checks native primitive implementations after target selection', () => {
    const program = parseAst(`
      const impl = defineUniversalComponent('native', function BakeNativeImageNative() {});
      const Image = impl;
      const SafeAreaView = defineUniversalComponent('native', function BakeNativeSafeAreaViewImpl() {});
      universalComponent('native', Image, universalProps([['set', 'source', []]]));
      universalComponent('native', SafeAreaView, universalProps([['set', 'edges', ['bad']]]));
    `);
    assert.deepEqual(
      markupIssues(program, 'ios').issues.map((i) => i.id),
      ['image-prop-value', 'safe-area-edges'],
    );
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

    // isFullWidth: allowed on masonry with style, rejected on list or when non-function
    const validMasonry = parseAst(`
      const List = defineUniversalComponent('native', function BakeList(p) { return p; });
      universalComponent('native', List, props([
        ['set', 'data', rows],
        ['set', 'renderItem', renderRow],
        ['set', 'layout', 'masonry'],
        ['set', 'estimatedItemHeight', 150],
        ['set', 'isFullWidth', (item) => item.type !== 'card'],
        ['set', 'style', { flex: 1 }],
      ]));
    `);
    assert.deepEqual(listIssues(validMasonry), []);

    const listOnly = parseAst(`
      const List = defineUniversalComponent('native', function BakeList(p) { return p; });
      universalComponent('native', List, props([
        ['set', 'data', rows],
        ['set', 'renderItem', renderRow],
        ['set', 'itemHeight', 48],
        ['set', 'isFullWidth', (item) => item.type !== 'card'],
        ['set', 'style', { flex: 1 }],
      ]));
    `);
    assert.deepEqual(
      listIssues(listOnly).map((i) => [i.id, i.subject]),
      [['list-grid', 'isFullWidth']],
    );

    const nonFn = parseAst(`
      const List = defineUniversalComponent('native', function BakeList(p) { return p; });
      universalComponent('native', List, props([
        ['set', 'data', rows],
        ['set', 'renderItem', renderRow],
        ['set', 'layout', 'masonry'],
        ['set', 'estimatedItemHeight', 150],
        ['set', 'isFullWidth', true],
        ['set', 'style', { flex: 1 }],
      ]));
    `);
    assert.deepEqual(
      listIssues(nonFn).map((i) => [i.id, i.subject]),
      [['list-prop-unknown', 'isFullWidth']],
    );

    const undefinedFw = parseAst(`
      const List = defineUniversalComponent('native', function BakeList(p) { return p; });
      universalComponent('native', List, props([
        ['set', 'data', rows],
        ['set', 'renderItem', renderRow],
        ['set', 'itemHeight', 48],
        ['set', 'isFullWidth', undefined],
      ]));
    `);
    assert.deepEqual(listIssues(undefinedFw), []);
  });

  test('checks Header icons on every target but iOS', () => {
    const validIcon = Object.keys(HEADER_ICONS)[0];
    const ast = parseAst(`
      const items = [{ systemImage: ${JSON.stringify(validIcon)} }, { systemImage: "nonexistent.symbol.xyz" }];
      const p = { rightItems: items };
    `);
    assert.deepEqual(headerIconIssues(ast, 'ios'), []);
    for (const target of ['android', 'mac', 'windows', 'web']) {
      const issues = headerIconIssues(ast, target);
      assert.equal(issues.length, 1, target);
      assert.equal(issues[0].id, 'header-icon');
      assert.equal(issues[0].subject, 'nonexistent.symbol.xyz');
      assert.ok(issues[0].message.includes(`not supported on ${target}`));
    }
  });
});
