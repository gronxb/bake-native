import assert from 'node:assert/strict';
import { test } from 'vitest';
import { reactChecks } from './compiler.ts';
import { checkInlineStyle } from './check-inline-style.ts';
import * as checked from '../src/checked-host.js';
import { encodeExtraInlineCss, encodePropsStyles, STYLE_KEY } from '../../core/src/signal/style-keys.js';

function transform(source: string) {
  const checks = reactChecks(process.cwd(), 'android');
  return checks.plugin.transform.handler(source, process.cwd() + '/src/App.tsx')?.code;
}

test('forwarded CSS goes through the real native style encoders', () => {
  const style = {
    flex: 1,
    padding: '10px 16px',
    border: 0,
    appearance: 'none',
    touchAction: 'none',
    transition: 'opacity 150ms ease, transform 0.2s linear',
    width: 'calc(100% - 32px)',
    height: 'var(--size, 40px)',
  };
  const props = { style };
  assert.equal(checked.host('App', 'android', 'button', props), props);
  assert.equal(
    checked.clone('App', 'ios', (_, p) => p, { type: 'button' }, props),
    props,
  );
  const numeric = encodePropsStyles(props);
  assert.equal(numeric.get(STYLE_KEY.flex)?.value, 1);
  assert.equal(numeric.get(STYLE_KEY.paddingTop)?.value, 10);
  assert.equal(numeric.get(STYLE_KEY.paddingLeft)?.value, 16);
  assert.equal(
    encodeExtraInlineCss(style),
    'border:0;appearance:none;touch-action:none;transition:opacity 150ms ease, transform 0.2s linear;width:calc(100% - 32px);height:var(--size, 40px);',
  );
  assert.equal(encodeExtraInlineCss({ borderColor: 'red', border: 0 }), 'border-color:red;border:0;');
  assert.equal(encodeExtraInlineCss({ border: 0, borderColor: 'red' }), 'border:0;border-color:red;');
});

test('forwarded CSS still rejects unsupported declaration values and injection', () => {
  for (const style of [
    { flex: -1 },
    { flex: Infinity },
    { border: '2px dotted red' },
    { appearance: 'textfield' },
    { touchAction: 'bogus' },
    { transition: 'width 100ms' },
    { transition: 'opacity -2s' },
    { transition: 'opacity 1s,' },
    { transition: 'opacity 1s;float:left' },
    { width: 'calc(100% - bogus)' },
    { width: 'calc(100% - 2ch)' },
    { width: 'calc(25px + )' },
    { width: 'var(bad)' },
    { width: 'var(--gap, red)' },
    { width: 'var(--gap, -10px)' },
    { width: 'var(--a); float: left' },
    { width: 'var(--gap) !important' },
    { width: 'calc(10px / 0)' },
    { width: 'calc(1px+ 4px)' },
    { width: 'calc(2px * 3px)' },
    { constructor: 'hidden' },
  ])
    assert.throws(() => checked.host('App', 'android', 'button', { style }), /inline style/, JSON.stringify(style));
  assert.throws(() => checked.host('App', 'android', 'select', { style: { appearance: 'none' } }), /appearance/);
});

test('inline style checks preserve static CSS and guard only the unknown spread', () => {
  const unknown = { type: 'Identifier', name: 'incoming' };
  const spread = { type: 'SpreadElement', argument: unknown };
  const width = { type: 'Property', key: { type: 'Identifier', name: 'width' }, value: { type: 'Literal', value: 64 } };
  const object = { type: 'ObjectExpression', properties: [spread, width] };
  const css: string[] = [],
    guarded: unknown[] = [];
  checkInlineStyle(object, null, object, {
    scope: {},
    alternatives: (node) => [node],
    reference: () => null,
    literal: (node) => node.value,
    propName: (p) => p.key.name,
    report: () => assert.fail('unexpected static style error'),
    addCss: (_, text) => css.push(text),
    onDynamic: (node) => guarded.push(node),
  });
  assert.deepEqual(guarded, [unknown]);
  assert.match(css.join(''), /width:\s*64px/);
});

test('only unresolved intrinsic style objects need checked-host instrumentation', () => {
  assert.match(transform('export function Item({style}) {return <div style={style}/>;}'), /CheckedHost\.style/);
  assert.match(
    transform('export function Item(p) {return <div style={{...p.style, color:"red"}}/>;}'),
    /CheckedHost\.style/,
  );
  assert.equal(transform('export function Item(){ const style={flex:1}; return <div style={style}/>;}'), undefined);
  assert.equal(transform('export function Item({style}) {return <MyButton style={style}/>;}'), undefined);
});

test('createElement shorthand style expressions are checked once without evaluating user code twice', () => {
  const code = transform(
    "import { createElement } from 'react'; export function Item(style){return createElement('button',{style});}",
  );
  assert.match(code, /style:\s*__bakeCheckedHost\.style/);
  const render = Function(
    '__bakeCheckedHost',
    'createElement',
    code.slice(code.indexOf('function Item')) + ';return Item;',
  )(checked, (_type, props) => props);
  const style = { flex: 1 };
  assert.equal(render(style).style, style);
  assert.throws(() => render({ float: 'left' }), /inline style/);
  assert.equal(render(undefined).style, undefined);
});
