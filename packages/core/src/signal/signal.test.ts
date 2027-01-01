import { onTestFinished, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createHostDispatch } from './event-phases.js';
import {
  HANDLER_ANIMATION,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_LAYOUT,
  HANDLER_LOAD,
  HANDLER_PARENT_LAYOUT,
  HANDLER_SUBMIT,
  HANDLER_TRANSITION,
  HANDLER_PRESS_STATE,
  HANDLER_WHEEL,
  HANDLER_BLUR,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_BUTTON,
  HANDLER_LIST_BIND_ONLY,
  HANDLER_SCROLL,
  HANDLER_POINTER,
  HANDLER_PRESS,
  STYLE_KEY,
  STYLE_KEY_NAMES,
  TAG_ID,
  TAG_NAMES,
  UNIT_AUTO,
  UNIT_DEG,
  UNIT_EM,
  UNIT_FR,
  UNIT_PERCENT,
  UNIT_POINT,
  UNIT_REM,
  UNIT_VH,
  UNIT_VW,
  encodeExtraInlineCss,
  encodePropsStyles,
  flattenStyle,
  parseColor,
} from './style-keys.js';
import { BackHandler } from '../platform.js';
import {
  BAKED_MAGIC,
  BAKED_VERSION,
  HEADER_SIZE,
  NODE_ROW_SIZE,
  computeHbcIdentity,
  encodeBaked,
} from './baked-format.js';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { installVisibility } from '../visibility.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../..');

test('recreating a node keeps its position and listeners but retires its native event key', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const calls: (number | string)[] = [];
  const root = { dispatchEvent: (id: number) => calls.push(id) };
  const element = (id: number) => ({ id });
  const click = (key: number) => session.dispatchFromNative(root, element, null, key, 'click', 0, '');
  const ref = () => calls.push('ref');
  session.registerRefListener(2, 'click', ref);
  try {
    session.applyBatch(
      {
        commands: [
          ...[1, 2, 3].flatMap((id) => [
            { op: 'create', id, type: id === 2 ? 'TextInput' : 'View' },
            { op: 'insert', id, parent: null },
          ]),
          { op: 'event', id: 2, type: 'click', listener: { id: 52 } },
        ],
      },
      root,
      element,
    );
    const oldKey = bn.root().children[1]._key;
    session.applyBatch(
      { commands: [{ op: 'recreate', id: 2, type: 'View', props: { role: 'button' } }] },
      root,
      element,
    );
    const nextKey = bn.root().children[1]._key;
    assert.equal(bn.root().children[1].handlers & (HANDLER_FOCUS | HANDLER_BLUR), 0);
    assert.equal(click(oldKey), 0);
    assert.equal(click(nextKey), 1);
    session.unregisterRefListener(2, 'click', ref);
    assert.equal(click(nextKey), 1);
    session.applyBatch({ commands: [{ op: 'destroy', id: 2 }] }, root, element);
    assert.equal(click(nextKey), 0);
    assert.deepEqual(calls, [52, 'ref', 52]);
    assert.equal(session.nodes.has(2), false);
    assert.equal(session.byKey.has(oldKey), false);
    assert.equal(session.byKey.has(nextKey), false);
  } finally {
    session.dispose();
  }
});

test('removing a separator joins adjacent text after an element-only list update', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const insert = (id: number, type: string, value = '') => [
    { op: 'create', id, type, props: { value } },
    { op: 'insert', id, parent: id === 1 ? null : 1 },
  ];
  const remove = (id: number) => ({ op: 'remove', id, parent: 1 });
  session.applyBatch({ commands: [...insert(1, 'View'), ...insert(2, 'View'), ...insert(3, 'View')] }, null, null);
  const children = bn.root().children[0].children;
  const retained = children[1];
  session.applyBatch(
    { commands: [remove(2), ...insert(4, '#text', 'a'), ...insert(5, 'View'), ...insert(6, '#text', 'b')] },
    null,
    null,
  );
  assert.deepEqual(
    children.map((child) => child.text),
    ['', 'a', '', 'b'],
  );
  session.applyBatch({ commands: [remove(5)] }, null, null);
  assert.equal(children[0], retained);
  assert.deepEqual(
    children.map((child) => child.text),
    ['', 'ab'],
  );
});

test('bold text keeps its Text kind and updates in place between paragraph runs', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'Text' },
        { op: 'create', id: 2, type: '#text', props: { value: 'The ' } },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'create', id: 3, type: 'Text', props: { style: { fontWeight: 'bold' } } },
        { op: 'insert', id: 3, parent: 1 },
        { op: 'create', id: 4, type: '#text', props: { value: 'spring' } },
        { op: 'insert', id: 4, parent: 3 },
        { op: 'create', id: 5, type: '#text', props: { value: ' update ' } },
        { op: 'insert', id: 5, parent: 1 },
        { op: 'create', id: 6, type: 'Text' },
        { op: 'insert', id: 6, parent: 1 },
        { op: 'create', id: 7, type: '#text', props: { value: 'badge' } },
        { op: 'insert', id: 7, parent: 6 },
        { op: 'create', id: 8, type: '#text', props: { value: '!' } },
        { op: 'insert', id: 8, parent: 1 },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    null,
    null,
  );
  const runs = bn.root().children[0].children;
  const bold = runs[1];
  assert.equal(TAG_NAMES[bold.kind], 'Text');
  assert.deepEqual(
    runs.map((run) => run.text),
    ['The ', 'spring', ' update ', 'badge', '!'],
  );
  session.applyBatch({ commands: [{ op: 'update', id: 4, props: { value: 'summer' } }] }, null, null);
  assert.equal(runs[1], bold);
  assert.equal(bold.text, 'summer');
});

test('style-keys.js matches Rust bake-core style_keys.rs and tags.rs index-for-index', () => {
  const rustStyleSrc = readFileSync(join(repoRoot, 'native/rust/crates/bake-core/src/style_keys.rs'), 'utf8');
  const rustKeyNames = [...rustStyleSrc.matchAll(/c"([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(STYLE_KEY_NAMES, rustKeyNames, 'STYLE_KEY_NAMES must match Rust STYLE_KEY_NAMES_C 1:1');

  const rustTagSrc = readFileSync(join(repoRoot, 'native/rust/crates/bake-core/src/tags.rs'), 'utf8');
  const rustTagNames = [...rustTagSrc.matchAll(/c"([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(TAG_NAMES, rustTagNames, 'TAG_NAMES must match Rust TAG_NAMES_C 1:1');
});

test('RN style arrays, nested arrays, falsy entries, shorthands, shadows, and transforms encode directly', () => {
  const base = {
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginHorizontal: 8,
    flex: 1,
    borderCurve: 'continuous',
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 2, height: 4 },
    shadowRadius: 8,
    shadowOpacity: 0.25,
    elevation: 4,
    transform: [{ translateX: 10 }, { rotate: '45deg' }, { scale: 1.5 }],
  };
  const override = { paddingLeft: 24, opacity: 0.7 };
  const map = encodePropsStyles({
    style: [base, false, null, undefined, [override, { width: '50%' }]],
  });

  assert.deepEqual(map.get(STYLE_KEY.paddingLeft), { value: 24, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.paddingRight), { value: 16, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.paddingTop), { value: 10, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.paddingBottom), { value: 10, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.marginLeft), { value: 8, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.marginRight), { value: 8, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.borderCurve), { value: 1, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.borderRadius), { value: 12, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.shadowOffsetX), { value: 2, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.shadowOffsetY), { value: 4, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.shadowRadius), { value: 8, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.shadowOpacity), { value: 0.25, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.elevation), { value: 4, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.translateX), { value: 10, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.scaleX), { value: 1.5, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.scaleY), { value: 1.5, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.rotate), { value: 45, unit: UNIT_DEG });
  assert.deepEqual(map.get(STYLE_KEY.width), { value: 50, unit: UNIT_PERCENT });
  assert.deepEqual(map.get(STYLE_KEY.opacity), { value: 0.7, unit: UNIT_POINT });

  // CSS string transform also supported
  const cssT = encodePropsStyles({ style: { transform: 'translate(12px, -6px) rotate(90deg)' } });
  assert.deepEqual(cssT.get(STYLE_KEY.translateX), { value: 12, unit: UNIT_POINT });
  assert.deepEqual(cssT.get(STYLE_KEY.translateY), { value: -6, unit: UNIT_POINT });
  assert.deepEqual(cssT.get(STYLE_KEY.rotate), { value: 90, unit: UNIT_DEG });

  // CSS string flex shorthands (e.g. Universal <Spacer size={24} /> -> '0 0 24px')
  const fixedFlex = encodePropsStyles({ style: { flex: '0 0 24px' } });
  assert.deepEqual(fixedFlex.get(STYLE_KEY.flexGrow), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(fixedFlex.get(STYLE_KEY.flexShrink), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(fixedFlex.get(STYLE_KEY.flexBasis), { value: 24, unit: UNIT_POINT });
  const growFlex = encodePropsStyles({ style: { flex: '1 1 0px' } });
  assert.deepEqual(growFlex.get(STYLE_KEY.flexGrow), { value: 1, unit: UNIT_POINT });
  assert.deepEqual(growFlex.get(STYLE_KEY.flexShrink), { value: 1, unit: UNIT_POINT });
  assert.deepEqual(growFlex.get(STYLE_KEY.flexBasis), { value: 0, unit: UNIT_POINT });
  const noneFlex = encodePropsStyles({ style: { flex: 'none' } });
  assert.deepEqual(noneFlex.get(STYLE_KEY.flexGrow), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(noneFlex.get(STYLE_KEY.flexShrink), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(noneFlex.get(STYLE_KEY.flexBasis), { value: 0, unit: UNIT_AUTO });
  assert.deepEqual(map.get(STYLE_KEY.flex), { value: 1, unit: UNIT_POINT });

  assert.equal(parseColor('#ff0000'), 0xffff0000);
  assert.equal(parseColor('rgba(0, 128, 255, 0.5)'), 0x800080ff);
  assert.deepEqual(flattenStyle([{ a: 1 }, false, [{ b: 2 }, { a: 3 }]]), { a: 3, b: 2 });
});

test('binary .baked encoder produces valid header, nodes, styles, floats, strings, and embedded CSS', () => {
  const bn = createMockHost();
  const box = bn.create(TAG_ID.View);
  bn.className(box, 'card');
  bn.style(box, STYLE_KEY.width, 320, UNIT_POINT);
  const txt = bn.create(TAG_ID.Text);
  bn.text(txt, 'Baked direct');
  bn.insert(box, txt, null);
  bn.insert(bn.root(), box, null);

  const hbcId = computeHbcIdentity(new Uint8Array(64).fill(0xab));
  const bytes = encodeBaked(bn.root(), { cssSource: '.card { padding: 8px; }', hbcIdentity: hbcId });
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint32(0, true), BAKED_MAGIC);
  assert.equal(dv.getUint16(4, true), BAKED_VERSION);
  assert.equal(dv.getUint32(8, true), 2);
  assert.equal(dv.getBigUint64(16, true), hbcId);
  assert.ok(dv.getUint32(64, true) > 0, 'embedded CSS length recorded');
});

test('a baked first screen uses 48-byte rows with the custom subtype at offset 14', () => {
  const bn = createMockHost();
  for (const id of [1, 8, 9, 101]) bn.insert(bn.root(), bn.createCustom(id), null);
  const bytes = encodeBaked(bn.root());
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(dv.getUint16(14, true), 4);
  assert.equal(NODE_ROW_SIZE, 48);
  for (const [i, id] of [1, 8, 9, 101].entries()) {
    assert.equal(dv.getUint8(HEADER_SIZE + i * 48), 12);
    assert.equal(dv.getUint16(HEADER_SIZE + i * 48 + 14, true), id);
  }
});

test('a baked first screen encodes node attributes (data-bake-text, data-slot, id) in the header attrs table', () => {
  const bn = createMockHost();
  const card = bn.create(TAG_ID.View);
  bn.attr(card, 'data-slot', 'card');
  bn.attr(card, 'id', 'hero');
  const run = bn.create(TAG_ID.Text);
  bn.attr(run, 'data-bake-text', '1');
  bn.text(run, 'Hello');
  bn.insert(card, run, null);
  bn.insert(bn.root(), card, null);

  const bytes = encodeBaked(bn.root());
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const strings = dv.getUint32(48, true);
  const attrsOff = dv.getUint32(68, true);
  const attrCount = dv.getUint32(72, true);
  assert.equal(attrCount, 3);
  assert.ok(attrsOff >= HEADER_SIZE && (attrsOff & 3) === 0);

  const dec = new TextDecoder();
  const decoded = [];
  for (let i = 0; i < attrCount; i++) {
    const o = attrsOff + i * 20;
    const nodeIdx = dv.getUint32(o, true);
    const nOff = dv.getUint32(o + 4, true);
    const nLen = dv.getUint32(o + 8, true);
    const vOff = dv.getUint32(o + 12, true);
    const vLen = dv.getUint32(o + 16, true);
    decoded.push([
      nodeIdx,
      dec.decode(bytes.subarray(strings + nOff, strings + nOff + nLen)),
      dec.decode(bytes.subarray(strings + vOff, strings + vOff + vLen)),
    ]);
  }
  assert.deepEqual(decoded, [
    [0, 'data-slot', 'card'],
    [0, 'id', 'hero'],
    [1, 'data-bake-text', '1'],
  ]);
});

test('signal-driver forwards inline CSS env()/calc()/max()/min()/clamp()/var() via bn.attr(h, "style", ...)', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });

  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'View',
          props: {
            style: {
              flex: 1,
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'max(env(safe-area-inset-bottom), 12px)',
              width: 'clamp(280px, 80vw, 600px)',
              backgroundColor: 'var(--surface)',
            },
          },
        },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    elementFn,
  );

  const handle = session.getHandle(1);
  assert.ok(handle);
  assert.equal(handle.styles.get(STYLE_KEY.flex).value, 1);
  assert.equal(handle.styles.has(STYLE_KEY.paddingTop), false);
  assert.equal(handle.styles.has(STYLE_KEY.backgroundColor), false);
  const styleAttr = handle.attrs.get('style') || '';
  assert.ok(styleAttr.includes('padding-top:env(safe-area-inset-top);'), `got: ${styleAttr}`);
  assert.ok(styleAttr.includes('padding-bottom:max(env(safe-area-inset-bottom), 12px);'), `got: ${styleAttr}`);
  assert.ok(styleAttr.includes('width:clamp(280px, 80vw, 600px);'), `got: ${styleAttr}`);
  assert.ok(styleAttr.includes('background-color:var(--surface);'), `got: ${styleAttr}`);

  // Updating back to plain numeric style clears style attr
  session.applyBatch(
    {
      commands: [{ op: 'update', id: 1, props: { style: { flex: 1, paddingTop: 20 } } }],
    },
    root,
    elementFn,
  );
  assert.equal(handle.attrs.has('style'), false);
  assert.equal(handle.styles.get(STYLE_KEY.paddingTop).value, 20);
});

test('signal-driver routes inline CSS logical properties via style attr in declaration order and clears on update', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });

  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'View',
          props: {
            dir: 'rtl',
            style: {
              paddingLeft: 4,
              paddingInlineStart: 24,
              marginBlock: '6px 14px',
              insetInlineStart: 12,
              opacity: 0.9,
            },
          },
        },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    elementFn,
  );

  const handle = session.getHandle(1);
  assert.ok(handle);
  assert.equal(handle.attrs.get('dir'), 'rtl');
  assert.equal(handle.styles.get(STYLE_KEY.opacity).value, 0.9);
  // Conflicting physical padding/inset keys are delegated to the style attr, not numeric styles
  assert.equal(handle.styles.has(STYLE_KEY.paddingLeft), false);
  assert.equal(handle.styles.has(STYLE_KEY.left), false);
  assert.equal(
    handle.attrs.get('style'),
    'padding-left:4px;padding-inline-start:24px;margin-block:6px 14px;inset-inline-start:12px;',
  );

  // Updating logical value updates the style attribute cleanly
  session.applyBatch(
    {
      commands: [
        {
          op: 'update',
          id: 1,
          props: {
            dir: 'rtl',
            style: { paddingInline: '8px 24px', opacity: 0.9 },
          },
        },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(handle.attrs.get('style'), 'padding-inline:8px 24px;');

  // Removing logical props clears the style attribute and restores numeric fast path
  session.applyBatch(
    {
      commands: [
        {
          op: 'update',
          id: 1,
          props: {
            dir: 'ltr',
            style: { paddingLeft: 10, opacity: 0.9 },
          },
        },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(handle.attrs.get('dir'), 'ltr');
  assert.equal(handle.attrs.has('style'), false);
  assert.equal(handle.styles.get(STYLE_KEY.paddingLeft).value, 10);

  // Transitioning from physical back to logical unsets numeric STYLE_KEY.paddingLeft and sets style attr
  session.applyBatch(
    {
      commands: [
        {
          op: 'update',
          id: 1,
          props: {
            dir: 'rtl',
            style: { paddingInlineStart: 24, opacity: 0.9 },
          },
        },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(handle.attrs.get('dir'), 'rtl');
  assert.equal(handle.styles.has(STYLE_KEY.paddingLeft), false);
  assert.equal(handle.attrs.get('style'), 'padding-inline-start:24px;');
});

test('multiline TextInput and rows are forwarded on mount and reset when omitted', () => {
  const session = createSignalSession(createMockHost());
  const apply = (...commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  apply(
    { op: 'create', id: 1, type: 'TextInput', props: { multiline: true, rows: 3 } },
    { op: 'insert', id: 1, parent: null },
  );
  const attrs = session.getHandle(1).attrs;
  assert.equal(attrs.get('multiline'), 'true');
  assert.equal(attrs.get('rows'), '3');
  apply({ op: 'update', id: 1, props: {} });
  assert.equal(attrs.has('rows'), false);
  assert.equal(attrs.has('multiline'), false);
});

test('size is an attribute of a TextInput only: set on mount, updated, and removed when omitted', () => {
  const session = createSignalSession(createMockHost());
  const apply = (...commands) => session.applyBatch({ commands }, { dispatchEvent() {} }, (id) => ({ id }));
  apply(
    { op: 'create', id: 1, type: 'bake-textinput', props: { size: 10 } },
    { op: 'insert', id: 1, parent: null },
    { op: 'create', id: 2, type: 'bake-spinner', props: { size: 36 } },
    { op: 'insert', id: 2, parent: null },
    { op: 'create', id: 3, type: 'bake-custom', props: { customTypeId: 201, size: 5, customPayload: { size: 5 } } },
    { op: 'insert', id: 3, parent: null },
    { op: 'create', id: 4, type: 'bake-container', props: { size: 5 } },
    { op: 'insert', id: 4, parent: null },
  );
  const attrs = session.getHandle(1).attrs;
  assert.equal(attrs.get('size'), '10');
  for (const id of [2, 3, 4]) assert.equal(session.getHandle(id).attrs.has('size'), false, `node ${id}`);
  assert.equal(session.getHandle(3).customPayload, '{"size":5}');
  apply({ op: 'update', id: 1, props: { size: 20, placeholder: 'Name' } });
  assert.equal(attrs.get('size'), '20');
  // Removing another attribute looks at every attribute again, and keeps this one.
  apply({ op: 'update', id: 1, props: { size: 20 } });
  assert.deepEqual([...attrs], [['size', '20']]);
  apply({ op: 'update', id: 1, props: {} });
  assert.equal(attrs.has('size'), false);
});

test('signal-driver forwards the hidden attribute ([hidden] is display: none) and removes it when false', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: { hidden: true, 'data-state': 'closed' } },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    elementFn,
  );
  const handle = session.getHandle(1);
  assert.equal(handle.attrs.get('hidden'), 'true');
  session.applyBatch(
    { commands: [{ op: 'update', id: 1, props: { hidden: false, 'data-state': 'open' } }] },
    root,
    elementFn,
  );
  assert.equal(handle.attrs.has('hidden'), false);
  assert.equal(handle.attrs.get('data-state'), 'open', 'calibration: a passthrough attribute next to it changes too');
});

test('a label activates its nested button once, including a press on the caption, unless canceled or disabled', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const calls: number[] = [];
  const root = {
    dispatchEvent(id, event) {
      calls.push(id);
      if (id === 9) event.preventDefault();
    },
  };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  const press = (id) => session.dispatchFromNative(root, element, null, session.getHandle(id)._key, 'press', 0, '');
  apply(
    { op: 'create', id: 1, type: 'View', props: { 'data-bake-label': true } },
    { op: 'create', id: 2, type: 'View', props: { role: 'button' } },
    { op: 'create', id: 3, type: 'Text' },
    { op: 'create', id: 4, type: 'Text', props: { role: 'link', href: '/terms' } },
    { op: 'insert', id: 1, parent: null },
    ...[2, 3, 4].map((id) => ({ op: 'insert', id, parent: 1 })),
    { op: 'event', id: 2, type: 'click', listener: { id: 7 } },
  );
  assert.ok(session.getHandle(1).handlers & HANDLER_PRESS);
  press(1);
  press(3);
  press(2);
  press(4);
  assert.deepEqual(calls, [7, 7, 7]);
  apply({ op: 'update', id: 2, props: { role: 'button', disabled: true } });
  press(1);
  assert.deepEqual(calls, [7, 7, 7]);
  apply({ op: 'update', id: 2, props: { role: 'button' } }, { op: 'event', id: 1, type: 'click', listener: { id: 9 } });
  press(3);
  assert.deepEqual(calls, [7, 7, 7, 9]);
});

test('explicit label association follows the current id and takes precedence over a nested button', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const calls: number[] = [];
  const root = { dispatchEvent: (id) => calls.push(id) };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  const press = () => session.dispatchFromNative(root, element, null, session.getHandle(1)._key, 'click', 0, '');
  apply(
    { op: 'create', id: 1, type: 'View', props: { 'data-bake-label': true, htmlFor: 'terms' } },
    { op: 'create', id: 2, type: 'View', props: { role: 'button' } },
    { op: 'create', id: 3, type: 'View', props: { role: 'button', id: 'terms' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 3, parent: null },
    ...[2, 3].map((id) => ({ op: 'event', id, type: 'click', listener: { id } })),
  );
  press();
  apply({ op: 'update', id: 1, props: { for: 'missing' } });
  press();
  apply({ op: 'update', id: 1, props: { 'data-bake-label': true } });
  press();
  assert.deepEqual(calls, [3, 2]);
});

test('a label focuses a text field and toggles a native checkbox without overwriting its form value', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const root = { dispatchEvent: (_, e) => events.push([e.type, e.target.checked, e.target.value]) };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  const activate = () => session.dispatchFromNative(root, element, null, session.getHandle(1)._key, 'press', 0, '');
  apply(
    { op: 'create', id: 1, type: 'View', props: { 'data-bake-label': true, htmlFor: 'name' } },
    { op: 'create', id: 2, type: 'TextInput', props: { id: 'name' } },
    { op: 'create', id: 3, type: 'Custom', props: { customTypeId: 10, id: 'updates', value: 'weekly' } },
    ...[1, 2, 3].map((id) => ({ op: 'insert', id, parent: null })),
    { op: 'event', id: 3, type: 'input', listener: { id: 4 } },
    { op: 'event', id: 3, type: 'change', listener: { id: 5 } },
  );
  activate();
  assert.ok(session.getHandle(2).focused);
  apply({ op: 'update', id: 1, props: { htmlFor: 'updates' } });
  activate();
  assert.equal(session.getHandle(3).attrs.get('checked'), 'true');
  activate();
  assert.deepEqual(events, [
    ['input', true, 'weekly'],
    ['change', true, 'weekly'],
    ['input', false, 'weekly'],
    ['change', false, 'weekly'],
  ]);
});

// A text field whose value no `value` prop sets (its `defaultValue` does) keeps what the user put in it
// when its owner renders again, as a browser does.
test("an input event does not leave a value the next render's attribute diff removes", () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent: () => {} };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  const input = (id, text) =>
    session.dispatchFromNative(root, element, null, session.getHandle(id)._key, 'input', 0, text);
  apply(
    { op: 'create', id: 2, type: 'TextInput', props: { defaultValue: '', placeholder: 'Notes' } },
    { op: 'insert', id: 2, parent: null },
    { op: 'event', id: 2, type: 'input', listener: { id: 4 } },
  );
  // The host holds what was typed into an uncontrolled input: the render must not clear it.
  const cleared = [];
  const attr = bn.attr;
  bn.attr = (h, name, value) => {
    if (name === 'value' && value == null) cleared.push(h);
    return attr.call(bn, h, name, value);
  };
  input(2, 'hi');
  apply({ op: 'update', id: 2, props: { defaultValue: '', placeholder: 'Notes!' } });
  assert.deepEqual(cleared, [], 'the uncontrolled input keeps what was typed');
});

// A <label> names its control through `for` (React: htmlFor); bake-core reads either spelling.
test("signal-driver forwards a label's htmlFor / for, so the core can name the control it points at", () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'View',
          props: { 'data-bake-label': true, htmlFor: 'form-username', 'data-slot': 'label' },
        },
        { op: 'create', id: 2, type: 'View', props: { 'data-bake-label': true, for: 'form-bio' } },
        { op: 'create', id: 3, type: 'TextInput', props: { id: 'form-username' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: null },
        { op: 'insert', id: 3, parent: null },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(session.getHandle(1).attrs.get('htmlFor'), 'form-username');
  assert.equal(session.getHandle(2).attrs.get('for'), 'form-bio');
  assert.equal(session.getHandle(3).attrs.get('id'), 'form-username', 'calibration: the id it points at is forwarded');
  assert.equal(session.getHandle(1).attrs.get('data-slot'), 'label', 'calibration: a data- attribute next to it');
  session.applyBatch({ commands: [{ op: 'update', id: 1, props: {} }] }, root, elementFn);
  assert.equal(session.getHandle(1).attrs.has('htmlFor'), false, 'removing htmlFor removes the association');
});

test('grouping Text and a control in a View adds no implicit row styles', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View' },
        { op: 'create', id: 2, type: 'Text' },
        { op: 'create', id: 3, type: 'TextInput' },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 3, parent: 1 },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    null,
    null,
  );
  assert.equal(session.getHandle(1).styles.size, 0);
  assert.deepEqual(bn._stats.stylesheets, []);
  session.dispose();
});

test('signal-driver forwards inline animation and transition longhands as CSS text', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'View',
          props: { style: { animationName: 'none', transitionDuration: '0s', '--size': '40px' } },
        },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    elementFn,
  );
  const handle = session.getHandle(1);
  const css = handle.attrs.get('style') || '';
  assert.ok(css.includes('animation-name:none;'), `got: ${css}`);
  assert.ok(css.includes('transition-duration:0s;'), `got: ${css}`);
  assert.ok(css.includes('--size:40px;'), `got: ${css}`);
  session.applyBatch({ commands: [{ op: 'update', id: 1, props: { style: { '--size': '40px' } } }] }, root, elementFn);
  assert.equal(handle.attrs.get('style'), '--size:40px;');
});

test('a renderer batch absorbs pending direct writes and measures layout after the single commit', async () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const measuredAt: number[] = [];
  bn.rect = () => ({ x: 0, y: 0, width: 10, height: 10 });
  try {
    session.scheduleDirectCommit();
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'layout', listener: { id: 1 } },
        ],
      },
      { dispatchEvent: () => measuredAt.push(bn._stats.commits) },
      (id: number) => ({ id }),
    );
    session.hostMutations.resetAfterCommit();
    assert.equal(bn._stats.commits, 1);
    assert.deepEqual(measuredAt, []);
    await Promise.resolve();
    assert.equal(bn._stats.commits, 1);
    assert.deepEqual(measuredAt, [1]);
  } finally {
    session.dispose();
  }
});

test('a failed batch releases the scheduler for subsequent direct writes', async () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const commit = bn.commit;
  try {
    bn.commit = () => {
      throw new Error('commit failed');
    };
    assert.throws(() => session.applyBatch({ commands: [] }, {}, assert.fail), /commit failed/);
    bn.commit = commit;
    session.scheduleDirectCommit();
    session.scheduleDirectCommit();
    assert.equal(bn._stats.commits, 0);
    await Promise.resolve();
    assert.equal(bn._stats.commits, 1);
  } finally {
    session.dispose();
  }
});

test('disposing a Signal session detaches only its own host, even with a pending layout', async () => {
  const previous = globalThis.__bnOnViewportChange;
  const otherRenderer = () => {};
  globalThis.__bnOnViewportChange = otherRenderer;
  const doc = installVisibility({}, new Map());
  const press = () => {};
  const layouts: string[] = [];
  function mount(name: string) {
    const bn = createMockHost();
    bn.rect = () => ({ x: 0, y: 0, width: 10, height: 10 });
    const session = createSignalSession(bn);
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'layout', listener: { id: 1 } },
        ],
      },
      { dispatchEvent: () => layouts.push(name) },
      (id) => ({ id }),
    );
    return session;
  }
  const first = mount('first');
  const second = mount('second');
  try {
    const measure = first.bn.rect;
    first.bn.rect = () => {
      throw new Error('host unavailable');
    };
    assert.throws(() => globalThis.__bnOnViewportChange(390, 844), /host unavailable/);
    assert.deepEqual(layouts, ['second']);
    layouts.length = 0;
    first.bn.rect = measure;
    second.bn.rect = () => ({ x: 0, y: 0, width: 20, height: 10 });
    first.scheduleDirectCommit();
    const commits = first.bn._stats.commits;
    first.dispose();
    first.dispose();
    assert.equal(first.dispatchFromNative({ dispatchEvent: assert.fail }, assert.fail, null, 0, 'resize'), 0);
    assert.throws(() => doc.addEventListener('pointerdown', press), TypeError);
    assert.equal(first.bn.root().handlers & HANDLER_POINTER, 0);
    assert.equal(second.bn.root().handlers & HANDLER_POINTER, 0);
    globalThis.__bnOnViewportChange(390, 844);
    assert.deepEqual(layouts, ['second']);
    await Promise.resolve();
    assert.deepEqual(layouts, ['second']);
    assert.equal(first.bn._stats.commits, commits);
    second.dispose();
    assert.equal(globalThis.__bnOnViewportChange, otherRenderer);
  } finally {
    first.dispose();
    second.dispose();
    globalThis.__bnOnViewportChange = previous;
  }
});

test('retiring a host during onLayout stops the current measurement pass', async () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  let measurements = 0;
  bn.rect = () => ({ x: 0, y: 0, width: ++measurements, height: 10 });
  const calls: number[] = [];
  session.applyBatch(
    {
      commands: [1, 2].flatMap((id) => [
        { op: 'create', id, type: 'View', props: {} },
        { op: 'insert', id, parent: null },
        { op: 'event', id, type: 'layout', listener: { id } },
      ]),
    },
    {
      dispatchEvent(id: number) {
        calls.push(id);
        session.dispose();
        measurements = 0;
      },
    },
    (id) => ({ id }),
  );
  await Promise.resolve();
  assert.deepEqual(calls, [1]);
  assert.equal(measurements, 0, 'nothing is read after the end');
});

test('signal-driver chains __bnOnViewportChange for onLayout', () => {
  const prevHook = globalThis.__bnOnViewportChange;
  let prevCalls = 0;
  globalThis.__bnOnViewportChange = () => {
    prevCalls++;
  };

  try {
    const bn = createMockHost();
    let stageRect = { x: 0, y: 0, width: 0, height: 0 };
    bn.rect = () => stageRect;

    const session = createSignalSession(bn);
    const elements = new Map();
    const elementFn = (id) => {
      if (!elements.has(id)) elements.set(id, { id });
      return elements.get(id);
    };

    const layoutEvents = [];
    const root = {
      dispatchEvent(lid, ev) {
        if (lid === 101) layoutEvents.push({ x: ev.x, y: ev.y, width: ev.width, height: ev.height });
      },
    };

    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'layout', listener: { id: 101 } },
        ],
      },
      root,
      elementFn,
    );

    // Initial 0x0 viewport skips layout firing
    assert.equal(layoutEvents.length, 0);

    // Native viewport update fires chained hook and delivers layout rect
    stageRect = { x: 0, y: 56, width: 390, height: 788 };
    globalThis.__bnOnViewportChange(390, 844);
    assert.equal(prevCalls, 1, 'previous __bnOnViewportChange must be preserved');
    assert.deepEqual(layoutEvents, [{ x: 0, y: 56, width: 390, height: 788 }]);
  } finally {
    globalThis.__bnOnViewportChange = prevHook;
  }
});

test('a view that stands for a <button> says so in its handler mask, whatever its role, at no extra call', () => {
  const attrs = [];
  const masks = [];
  const host = createMockHost();
  const bn = {
    ...host,
    attr: (h, name, value) => (attrs.push(name), host.attr(h, name, value)),
    handlers: (h, mask) => (masks.push(mask), host.handlers(h, mask)),
  };
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const mask = (props, ...events) => {
    attrs.length = masks.length = 0;
    const commands = [
      { op: 'create', id: 1, type: 'bake-container', props },
      ...events.map((type, i) => ({ op: 'event', id: 1, type, listener: { id: i + 1 } })),
      { op: 'insert', id: 1, parent: null },
    ];
    session.applyBatch({ commands }, root, (id) => ({ id }));
    session.applyBatch({ commands: [{ op: 'remove', id: 1, parent: null }] }, root, (id) => ({ id }));
    assert.ok(!attrs.includes('data-bake-button'));
    assert.ok(masks.length <= 1);
    return masks[0] ?? 0;
  };
  assert.equal(mask({ 'data-bake-button': true, role: 'button' }, 'press'), HANDLER_BUTTON | HANDLER_PRESS);
  assert.equal(mask({ 'data-bake-button': true, role: 'tab' }, 'press'), HANDLER_BUTTON | HANDLER_PRESS);
  assert.equal(mask({ 'data-bake-button': true, role: 'button', 'aria-disabled': 'true' }), HANDLER_BUTTON);
  assert.equal(mask({ role: 'button' }, 'press'), HANDLER_PRESS);
  assert.equal(mask({}, 'press'), HANDLER_PRESS);
  assert.equal(mask({ role: 'button' }), 0);
});

test('dialog autofocus leaves :focus-visible to the core across reopens', async () => {
  const focused = [];
  const bn = { ...createMockHost(), focus: (h, ...rest) => focused.push([h._key, ...rest]) };
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  const modal = (open) => ({ role: 'dialog', 'aria-modal': open });
  apply(
    { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'create', id: 2, type: 'View', props: modal(true) },
    { op: 'insert', id: 2, parent: null },
    { op: 'create', id: 3, type: 'View', props: { role: 'button', tabindex: 0 } },
    { op: 'insert', id: 3, parent: 2 },
  );
  await Promise.resolve();
  const closeKey = session.getHandle(3)._key;
  assert.deepEqual(focused, [[closeKey]]);
  for (const type of ['pointerdown', 'keydown']) {
    apply({ op: 'update', id: 2, props: modal(false) });
    await Promise.resolve();
    const trigger = session.getHandle(1)._key;
    session.dispatchFromNative(root, element, null, trigger, type, 0, '');
    session.dispatchFromNative(root, element, null, trigger, 'press', 0, type === 'keydown' ? { detail: 0 } : '');
    apply({ op: 'update', id: 2, props: modal(true) });
    await Promise.resolve();
    assert.deepEqual(focused.at(-1), [closeKey]);
  }
});

test('signal-driver defers onLayout and aria-modal focus to microtask without re-entrancy', async () => {
  let nextKey = 1;
  const rootHandle = { __root: true, key: nextKey++ };
  const focused = [];
  const bn = {
    root: () => rootHandle,
    create: (kind) => ({ kind, key: nextKey++ }),
    insert: () => {},
    remove: () => {},
    clear: () => {},
    key: (h) => h.key,
    style: () => {},
    attr: () => {},
    text: () => {},
    handlers: () => {},
    commit: () => {},
    focus: (h) => focused.push(h.key),
    hideOverlay: () => {},
    rect: () => ({ x: 0, y: 0, width: 390, height: 740 }),
  };

  const session = createSignalSession(bn);
  const events = [];
  let listenersActive = false;
  const root = {
    dispatchEvent(lid, ev) {
      if (!listenersActive) {
        throw new Error(`Unknown or inactive universal event listener ${lid}.`);
      }
      events.push({ lid, type: ev.type || 'layout', ev });
    },
    eventScope(_prio, fn) {
      fn();
    },
  };
  const elementFn = (id) => ({ id });

  // Simulate Octane applyBatch running BEFORE listeners are activated
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'layout', listener: { id: 101 } },
        { op: 'create', id: 2, type: 'View', props: { role: 'dialog', 'aria-modal': 'true' } },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'create', id: 3, type: 'View', props: { role: 'button' } },
        { op: 'insert', id: 3, parent: 2 },
        { op: 'event', id: 3, type: 'focus', listener: { id: 102 } },
      ],
    },
    root,
    elementFn,
  );

  // Synchronously right after applyBatch, nothing should have dispatched yet
  assert.equal(events.length, 0);
  // Now Octane finishes commit and activates listeners
  listenersActive = true;
  await Promise.resolve();

  // Microtask flush delivered BOTH layout (101) and aria-modal auto-focus (102) cleanly!
  assert.equal(events.filter((e) => e.lid === 101).length, 1);
  assert.equal(events.filter((e) => e.lid === 102).length, 1);
  assert.equal(focused.length, 1);
});

test('a list requests only bind events until an unbind listener is installed', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const root = { dispatchEvent: (id, event) => events.push([id, event.type, event.slot]) };
  const element = (id) => ({ id });
  const listener = (type, id) => ({ op: 'event', id: 1, type, listener: id == null ? null : { id } });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  apply(
    { op: 'create', id: 1, type: 'bake-list', props: {} },
    { op: 'insert', id: 1, parent: null },
    listener('bind', 7),
  );
  const list = bn.root().children[0];
  const key = bn.key(list);
  assert.equal(list.handlers, HANDLER_SCROLL | HANDLER_LIST_BIND_ONLY);
  // Legacy hosts can still send unbind. A missing listener needs no element wrapper.
  assert.equal(session.dispatchFromNative(root, assert.fail, null, key, 'unbind', 3, ''), 0);
  apply(listener('unbind', 8));
  assert.equal(list.handlers, HANDLER_SCROLL);
  assert.equal(session.dispatchFromNative(root, element, null, key, 'unbind', 3, ''), 1);
  assert.deepEqual(events, [[8, 'unbind', 3]]);
  apply(listener('unbind', null));
  assert.equal(list.handlers, HANDLER_SCROLL | HANDLER_LIST_BIND_ONLY);
  apply(listener('bind', null));
  assert.equal(list.handlers, 0);
});

test('signal-driver wires bake-list bind/unbind fast paths and bake-chart zero-alloc dedup', () => {
  let nextKey = 1;
  const rootHandle = { __root: true, key: nextKey++ };
  const created = [];
  const styleCalls = [];
  const chartCalls = [];
  const bn = {
    root: () => rootHandle,
    create: (kind) => {
      const h = { kind, key: nextKey++ };
      created.push(h);
      return h;
    },
    insert: () => {},
    remove: () => {},
    clear: () => {},
    key: (h) => h.key,
    style: (h, k, v, u) => styleCalls.push({ key: h.key, k, v, u }),
    attr: () => {},
    text: () => {},
    handlers: () => {},
    createCustom: (customTypeId) => Object.assign(bn.create(TAG_ID.Custom), { customTypeId }),
    chart: (h, pts) => chartCalls.push({ key: h.key, pts }),
    commit: () => {},
  };

  const session = createSignalSession(bn);
  const events = [];
  let scopeCalls = 0;
  const root = {
    dispatchEvent(lid, ev) {
      events.push({ lid, ev });
    },
    eventScope(prio, fn) {
      assert.equal(prio, 'discrete');
      scopeCalls++;
      fn();
    },
  };
  const elementFn = (id) => ({ id });

  const pts1 = new Float32Array([0, 10, 48, 20, 96, 5]);
  const pts2 = new Float32Array([0, 5, 48, 15, 96, 25]);
  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'bake-list',
          props: { listItemCount: 5000, listItemHeight: 64, style: { flex: 1 } },
        },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'bind', listener: { id: 201 } },
        { op: 'event', id: 1, type: 'unbind', listener: { id: 202 } },
        {
          op: 'create',
          id: 2,
          type: 'bake-chart',
          props: { points: pts1, lineColor: '#16a34a', style: { width: 96, height: 32 } },
        },
        { op: 'insert', id: 2, parent: 1 },
      ],
    },
    root,
    elementFn,
  );

  assert.equal(created[0].kind, TAG_ID.List);
  assert.equal(created[1].kind, TAG_ID.Custom);
  assert.equal(created[1].customTypeId, 1);
  assert.ok(styleCalls.some((s) => s.key === created[0].key && s.k === STYLE_KEY.listItemCount && s.v === 5000));
  assert.ok(styleCalls.some((s) => s.key === created[0].key && s.k === STYLE_KEY.listItemHeight && s.v === 64));
  assert.ok(styleCalls.some((s) => s.key === created[1].key && s.k === STYLE_KEY.lineColor && s.v === 0xff16a34a));
  assert.equal(chartCalls.length, 1);
  assert.equal(chartCalls[0].pts, pts1);

  // Same Float32Array ref skips redundant bn.chart call; new ref updates it
  session.applyBatch(
    {
      commands: [
        { op: 'update', id: 2, props: { points: pts1, lineColor: '#16a34a', style: { width: 96, height: 32 } } },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(chartCalls.length, 1);
  session.applyBatch(
    {
      commands: [
        { op: 'update', id: 2, props: { points: pts2, lineColor: '#dc2626', style: { width: 96, height: 32 } } },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(chartCalls.length, 2);
  assert.equal(chartCalls[1].pts, pts2);

  // Dispatch packed bind(slot=7, position=4321) and unbind(slot=7)
  const packed = 7 * 16777216 + 4321;
  assert.equal(session.dispatchFromNative(root, elementFn, null, created[0].key, 'bind', packed, ''), 1);
  assert.equal(session.dispatchFromNative(root, elementFn, null, created[0].key, 'unbind', 7, ''), 1);
  assert.equal(scopeCalls, 2);
  assert.equal(events.length, 2);
  assert.deepEqual(
    { lid: events[0].lid, type: events[0].ev.type, slot: events[0].ev.slot, position: events[0].ev.position },
    { lid: 201, type: 'bind', slot: 7, position: 4321 },
  );
  assert.deepEqual(
    { lid: events[1].lid, type: events[1].ev.type, slot: events[1].ev.slot },
    { lid: 202, type: 'unbind', slot: 7 },
  );
});

test('signal-driver hosts native SwiftUI on iOS with SUINode JSON serialization and event routing', () => {
  const bn = createMockHost();
  bn.platform = 'ios';
  const session = createSignalSession(bn);
  const events = [];
  const root = {
    dispatchEvent(lid, ev) {
      events.push({ lid, ev });
    },
  };
  const elementFn = (id) => ({ id });

  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'swiftui-host',
          props: {
            className: 'connect-host',
            style: { width: '100%', height: '100%' },
            matchContents: false,
            colorScheme: 'dark',
          },
        },
        { op: 'create', id: 2, type: 'swiftui-navigationstack', props: {} },
        {
          op: 'create',
          id: 3,
          type: 'swiftui-form',
          props: { modifiers: [{ $type: 'navigationTitle', title: 'Connect' }] },
        },
        { op: 'create', id: 4, type: 'swiftui-section', props: { title: 'Hosts' } },
        { op: 'create', id: 5, type: 'swiftui-text', props: { modifiers: [{ $type: 'bold' }] } },
        { op: 'create', id: 6, type: '#text', props: { value: 'Studio ' } },
        { op: 'create', id: 7, type: '#text', props: { value: 'Mac' } },
        { op: 'create', id: 8, type: 'swiftui-button', props: { label: 'Connect', systemImage: 'bolt.fill' } },
        { op: 'create', id: 9, type: 'swiftui-toggle', props: { label: 'Auto-reconnect', isOn: true } },
        { op: 'create', id: 10, type: 'swiftui-toolbaritem', props: { placement: 'topBarTrailing' } },
        { op: 'create', id: 11, type: 'swiftui-button', props: { systemImage: 'gear' } },
        { op: 'insert', id: 6, parent: 5 },
        { op: 'insert', id: 7, parent: 5 },
        { op: 'insert', id: 5, parent: 4 },
        { op: 'insert', id: 8, parent: 4 },
        { op: 'insert', id: 9, parent: 4 },
        { op: 'insert', id: 4, parent: 3 },
        { op: 'insert', id: 3, parent: 2 },
        { op: 'insert', id: 11, parent: 10 },
        { op: 'insert', id: 10, parent: 2 },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 8, type: 'press', listener: { id: 301 } },
        { op: 'event', id: 9, type: 'isonchange', listener: { id: 302 } },
      ],
    },
    root,
    elementFn,
  );

  // Only the single swiftui-host node is materialized in native core (zero child native views)
  assert.equal(bn._stats.nodesCreated, 1);
  assert.equal(bn._root.children.length, 1);
  const hostNode = bn._root.children[0];
  assert.equal(hostNode.kind, TAG_ID.Custom);
  assert.equal(hostNode.customTypeId, 5);
  assert.equal(hostNode.className, 'connect-host');
  assert.deepEqual(hostNode.styles.get(STYLE_KEY.width), { value: 100, unit: UNIT_PERCENT });
  assert.deepEqual(hostNode.styles.get(STYLE_KEY.height), { value: 100, unit: UNIT_PERCENT });

  const tree = JSON.parse(hostNode.customPayload);
  assert.equal(tree.id, 1);
  assert.equal(tree.kind, 'host');
  assert.deepEqual(tree.props, { matchContents: false, colorScheme: 'dark' });
  assert.equal(tree.text, '');
  assert.equal(tree.children.length, 1);
  const nav = tree.children[0];
  assert.equal(nav.kind, 'navigationstack');
  assert.equal(nav.children.length, 2);
  const section = nav.children[0].children[0];
  assert.equal(section.kind, 'section');
  assert.equal(section.props.title, 'Hosts');
  assert.equal(section.children[0].kind, 'text');
  assert.equal(section.children[0].text, 'Studio Mac');
  assert.deepEqual(section.children[0].children, []);
  assert.equal(section.children[1].kind, 'button');
  assert.equal(section.children[1].props.label, 'Connect');
  assert.equal(section.children[2].kind, 'toggle');
  assert.equal(section.children[2].props.isOn, true);

  // Live updates to #text and props re-serialize and update customPayload
  session.applyBatch(
    {
      commands: [
        { op: 'update', id: 7, props: { value: 'Mini' } },
        { op: 'update', id: 9, props: { label: 'Auto-reconnect', isOn: false } },
      ],
    },
    root,
    elementFn,
  );
  const updated = JSON.parse(hostNode.customPayload);
  assert.equal(updated.children[0].children[0].children[0].children[0].text, 'Studio Mini');
  assert.equal(updated.children[0].children[0].children[0].children[2].props.isOn, false);

  // Native SwiftUI events route by renderer node id (`numPayload`) and support click/press aliases
  assert.equal(
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      hostNode._key,
      'swiftui',
      8,
      JSON.stringify({ event: 'click', payload: {} }),
    ),
    1,
  );
  assert.equal(
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      hostNode._key,
      'swiftui',
      9,
      JSON.stringify({ event: 'isonchange', payload: { isOn: false } }),
    ),
    1,
  );
  assert.equal(events.length, 2);
  assert.equal(events[0].lid, 301);
  assert.equal(events[0].ev.type, 'click');
  assert.equal(events[1].lid, 302);
  assert.equal(events[1].ev.isOn, false);
});

test('nested SVG payloads follow text edits, reordering and moves between roots', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const apply = (...commands: object[]) => session.applyBatch({ commands }, {}, () => {});
  const insert = (id: number, parent: number | null = null, before: number | null = null) => ({
    op: 'insert',
    id,
    parent,
    before,
  });
  apply(
    ...['svg', 'svg', 'g', 'title', '#text', 'path'].map((type, i) => ({ op: 'create', id: i + 1, type })),
    insert(5, 4),
    insert(4, 3),
    insert(6, 3, 4),
    insert(3, 1),
    insert(1),
    insert(2),
  );
  const [first, second] = bn.root().children;
  apply({ op: 'update', id: 5, props: { value: 'A&B' } });
  assert.equal(first.customPayload, '<svg><g><path/><title>A&amp;B</title></g></svg>');
  apply({ op: 'update', id: 6, props: { className: 'lane' } });
  assert.equal(first.customPayload, '<svg><g><path class="lane"/><title>A&amp;B</title></g></svg>');
  apply({ op: 'update', id: 6, props: { class: 'road' } });
  apply(insert(4, 2));
  assert.equal(first.customPayload, '<svg><g><path class="road"/></g></svg>');
  assert.equal(second.customPayload, '<svg><title>A&amp;B</title></svg>');
  apply({ op: 'destroy', id: 6 });
  assert.equal(first.customPayload, '<svg><g/></svg>');
  session.dispose();
});

test('an SVG promoted back to its own native view replays cached presentation props', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const apply = (...commands: object[]) => session.applyBatch({ commands }, {}, () => {});
  apply(
    { op: 'create', id: 1, type: 'svg' },
    { op: 'create', id: 2, type: 'svg', props: { className: 'icon', style: { width: 99 }, 'aria-label': 'logo' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
  );
  const original = bn.root().children[1];
  apply({ op: 'move', id: 2, parent: 1 });
  apply({ op: 'move', id: 2, parent: null });
  const promoted = bn.root().children[1];
  assert.equal(promoted.className, 'icon');
  assert.equal(promoted.attrs.get('aria-label'), 'logo');
  assert.deepEqual(promoted.styles, original.styles);
  session.dispose();
});

test('moving a nested SwiftUI host updates both native payloads and subsequent descendant edits', () => {
  const bn = createMockHost();
  bn.platform = 'ios';
  const session = createSignalSession(bn);
  const apply = (...commands: object[]) => session.applyBatch({ commands }, {}, () => {});
  apply(
    ...['swiftui-host', 'swiftui-host', 'swiftui-host', 'swiftui-text'].map((type, i) => ({
      op: 'create',
      id: i + 1,
      type,
    })),
    { op: 'insert', id: 3, parent: 1 },
    { op: 'insert', id: 1, parent: null },
    { op: 'insert', id: 2, parent: null },
  );
  const [first, second] = bn.root().children;
  apply({ op: 'insert', id: 4, parent: 3 });
  assert.equal(JSON.parse(first.customPayload).children[0].children[0].id, 4);
  apply({ op: 'move', id: 3, parent: 2 });
  assert.deepEqual(JSON.parse(first.customPayload).children, []);
  apply({ op: 'update', id: 4, props: { text: 'after' } });
  assert.equal(JSON.parse(second.customPayload).children[0].children[0].props.text, 'after');
  apply({ op: 'move', id: 3, parent: null });
  apply({ op: 'update', id: 4, props: { text: 'standalone' } });
  assert.equal(JSON.parse(bn.root().children[2].customPayload).children[0].props.text, 'standalone');
  session.dispose();
});

test('SwiftUI ignores late events from a previous host or a detached subtree', () => {
  const bn = createMockHost();
  bn.platform = 'ios';
  const session = createSignalSession(bn);
  const calls: number[] = [];
  const root = { dispatchEvent: (id: number) => calls.push(id) };
  const element = (id: number) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'swiftui-host' },
        { op: 'create', id: 2, type: 'swiftui-host' },
        { op: 'create', id: 3, type: 'swiftui-vstack' },
        { op: 'create', id: 4, type: 'swiftui-button' },
        { op: 'insert', id: 4, parent: 3 },
        { op: 'insert', id: 3, parent: 1 },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: null },
        { op: 'event', id: 4, type: 'press', listener: { id: 301 } },
      ],
    },
    root,
    element,
  );
  const [first, second] = bn._root.children;
  const click = (key: number) => session.dispatchFromNative(root, element, null, key, 'swiftui', 4, { event: 'click' });
  assert.equal(click(first._key), 1);
  session.applyBatch({ commands: [{ op: 'insert', id: 3, parent: 2 }] }, root, element);
  assert.equal(click(first._key), 0);
  assert.equal(click(second._key), 1);
  session.applyBatch({ commands: [{ op: 'remove', id: 3, parent: 2 }] }, root, element);
  assert.equal(click(second._key), 0);
  assert.deepEqual(calls, [301, 301]);
  session.dispose();
});

test('signal-driver serializes SwiftUI ContextMenu slots on iOS and refuses SwiftUI on every other host', () => {
  const iosHost = createMockHost({ platform: 'ios' });
  const iosSession = createSignalSession(iosHost);
  const calls: number[] = [];
  const root = { dispatchEvent: (id: number) => calls.push(id) };
  const element = (id: number) => ({ id });

  const commands = [
    { op: 'create', id: 1, type: 'swiftui-host' },
    { op: 'create', id: 2, type: 'swiftui-contextmenu' },
    { op: 'create', id: 3, type: 'swiftui-contextmenutrigger' },
    { op: 'create', id: 4, type: 'swiftui-text' },
    { op: 'create', id: 5, type: '#text', props: { value: 'Trigger' } },
    { op: 'create', id: 6, type: 'swiftui-contextmenuitems' },
    { op: 'create', id: 7, type: 'swiftui-button', props: { label: 'Copy' } },
    { op: 'create', id: 8, type: 'swiftui-contextmenupreview' },
    { op: 'create', id: 9, type: 'swiftui-text' },
    { op: 'create', id: 10, type: '#text', props: { value: 'Preview' } },
    { op: 'insert', id: 5, parent: 4 },
    { op: 'insert', id: 4, parent: 3 },
    { op: 'insert', id: 7, parent: 6 },
    { op: 'insert', id: 10, parent: 9 },
    { op: 'insert', id: 9, parent: 8 },
    { op: 'insert', id: 3, parent: 2 },
    { op: 'insert', id: 6, parent: 2 },
    { op: 'insert', id: 8, parent: 2 },
    { op: 'insert', id: 2, parent: 1 },
    { op: 'insert', id: 1, parent: null },
    { op: 'event', id: 7, type: 'press', listener: { id: 410 } },
  ];

  iosSession.applyBatch({ commands }, root, element);
  const hostNode = iosHost._root.children[0];
  const tree = JSON.parse(hostNode.customPayload);
  assert.deepEqual(
    tree.children[0].children.map((c: { kind: string }) => c.kind),
    ['contextmenutrigger', 'contextmenuitems', 'contextmenupreview'],
  );
  assert.equal(iosSession.dispatchFromNative(root, element, null, hostNode._key, 'swiftui', 7, { event: 'click' }), 1);
  assert.deepEqual(calls, [410]);
  iosSession.dispose();

  for (const platform of ['macos', 'windows', 'android', undefined]) {
    const session = createSignalSession(createMockHost({ platform }));
    for (const type of ['swiftui-host', 'swiftui-text', 'swiftui-bakeview']) {
      assert.throws(
        () => session.applyBatch({ commands: [{ op: 'create', id: 1, type }] }, root, element),
        new RegExp(`fail-closed: ${type} is drawn by SwiftUI, on iOS only`),
        `${platform}: ${type}`,
      );
    }
    session.dispose();
  }
});

test('signal-driver mounts BakeView portals on iOS SwiftUI Host with native handles, explicit portal IDs, events, re-attach, and cleanup', () => {
  const iosHost = createMockHost({ platform: 'ios' });
  const iosSession = createSignalSession(iosHost);
  const clicks: number[] = [];
  const root = { dispatchEvent: (id: number) => clicks.push(id) };
  const element = (id: number) => ({ id });

  iosSession.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'swiftui-host' },
        { op: 'create', id: 2, type: 'swiftui-contextmenu' },
        { op: 'create', id: 3, type: 'swiftui-contextmenutrigger' },
        { op: 'create', id: 4, type: 'swiftui-bakeview' },
        { op: 'create', id: 5, type: 'View', props: { className: 'html-trigger-card' } },
        { op: 'create', id: 6, type: 'View', props: { role: 'button' } },
        { op: 'create', id: 7, type: '#text', props: { value: 'HTML Trigger' } },
        { op: 'create', id: 8, type: 'swiftui-contextmenuitems' },
        { op: 'create', id: 9, type: 'swiftui-button', props: { label: 'Bookmark' } },
        { op: 'create', id: 10, type: 'swiftui-contextmenupreview' },
        { op: 'create', id: 11, type: 'swiftui-bakeview' },
        {
          op: 'create',
          id: 12,
          type: 'View',
          props: { className: 'html-preview-card', style: { width: '320px', padding: '18px' } },
        },
        { op: 'create', id: 13, type: '#text', props: { value: 'HTML Preview' } },
        { op: 'insert', id: 7, parent: 6 },
        { op: 'insert', id: 6, parent: 5 },
        { op: 'insert', id: 5, parent: 4 },
        { op: 'insert', id: 4, parent: 3 },
        { op: 'insert', id: 9, parent: 8 },
        { op: 'insert', id: 13, parent: 12 },
        { op: 'insert', id: 12, parent: 11 },
        { op: 'insert', id: 11, parent: 10 },
        { op: 'insert', id: 3, parent: 2 },
        { op: 'insert', id: 8, parent: 2 },
        { op: 'insert', id: 10, parent: 2 },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 6, type: 'click', listener: { id: 501 } },
      ],
    },
    root,
    element,
  );

  const hostNode = iosHost._root.children[0];
  assert.equal(hostNode.kind, TAG_ID.Custom);
  assert.equal(hostNode.customTypeId, 5);
  // swiftui-host stays a pure Taffy leaf (0 children) while portals live in the 0x0 hidden portalRoot.
  assert.equal(hostNode.children.length, 0);
  const portalRoot = iosHost._root.children[1];
  assert.equal(portalRoot.customPayload, 'bake-portal-root');
  assert.equal(portalRoot.children.length, 2);
  const [triggerPortal, previewPortal] = portalRoot.children;
  assert.equal(triggerPortal.customPayload, 'bake-portal:1:4');
  assert.equal(previewPortal.customPayload, 'bake-portal:1:11');
  assert.deepEqual(triggerPortal.styles.get(STYLE_KEY.position), { value: 1, unit: UNIT_POINT });
  assert.deepEqual(triggerPortal.styles.get(STYLE_KEY.width), { value: 100, unit: UNIT_PERCENT });
  assert.equal(triggerPortal.children[0].className, 'html-trigger-card');
  const htmlBtn = triggerPortal.children[0].children[0];
  assert.equal(htmlBtn.children[0].text, 'HTML Trigger');
  assert.equal(previewPortal.children[0].className, 'html-preview-card');
  assert.deepEqual(previewPortal.children[0].styles.get(STYLE_KEY.width), { value: 320, unit: UNIT_POINT });

  const tree = JSON.parse(hostNode.customPayload);
  assert.equal(tree.children[0].children[0].children[0].kind, 'bakeview');
  assert.equal(tree.children[0].children[0].children[0].props.hasExplicitWidth, undefined);
  assert.deepEqual(tree.children[0].children[0].children[0].children, []);
  // React/Octane BakeView puts author style on the single wrapper child <View>; serialized node detects fixed width.
  assert.equal(tree.children[0].children[2].children[0].kind, 'bakeview');
  assert.equal(tree.children[0].children[2].children[0].props.hasExplicitWidth, true);

  // Direct style fast paths (`tryUpdateDirect` / `commitPropUpdate`) bail out on portal wrappers so
  // host payload invalidation always runs, and `width: '100%'` / `'auto'` do not set `hasExplicitWidth`.
  const wrapperRec = iosSession.nodes.get(12);
  assert.equal(
    iosSession.tryUpdateDirect(
      wrapperRec,
      'View',
      wrapperRec.props,
      { style: { width: '100%' } },
      true,
      wrapperRec.props,
    ),
    false,
  );
  assert.equal(
    iosSession.hostMutations.commitPropUpdate(12, 'View', 'style', { width: '100%' }, { style: { width: '100%' } }, {}),
    0,
  );
  iosSession.applyBatch(
    {
      commands: [
        { op: 'update', id: 12, props: { className: 'html-preview-card', style: { width: '100%', padding: '18px' } } },
      ],
    },
    root,
    element,
  );
  assert.equal(
    JSON.parse(hostNode.customPayload).children[0].children[2].children[0].props.hasExplicitWidth,
    undefined,
  );

  // Visibility hide + restore preserves portal display: flex.
  iosSession.applyBatch({ commands: [{ op: 'visibility', id: 4, state: 'hidden' }] }, root, element);
  assert.deepEqual(triggerPortal.styles.get(STYLE_KEY.display), { value: 3, unit: UNIT_POINT });
  iosSession.applyBatch({ commands: [{ op: 'visibility', id: 4, state: 'visible' }] }, root, element);
  assert.deepEqual(triggerPortal.styles.get(STYLE_KEY.display), { value: 0, unit: UNIT_POINT });

  // Native click event inside BakeView routes through standard DOM dispatch.
  assert.equal(iosSession.dispatchFromNative(root, element, null, htmlBtn._key, 'click', 0, null), 1);
  assert.deepEqual(clicks, [501]);

  // Removing ContextMenuPreview detaches only previewPortal and clears its handles so re-attaching
  // creates fresh native views rather than reusing Rust's permanently-removed handle.
  iosSession.applyBatch({ commands: [{ op: 'remove', id: 10, parent: 2 }] }, root, element);
  assert.equal(portalRoot.children.length, 1);
  assert.equal(portalRoot.children[0], triggerPortal);
  assert.equal(iosSession.getHandle(11), null);
  assert.equal(iosSession.getHandle(12), null);

  iosSession.applyBatch({ commands: [{ op: 'insert', id: 10, parent: 2 }] }, root, element);
  assert.equal(portalRoot.children.length, 2);
  assert.notEqual(portalRoot.children[1], previewPortal, 're-attached portal gets a fresh native handle');
  assert.equal(portalRoot.children[1].customPayload, 'bake-portal:1:11');

  // Removing the enclosing swiftui-host unmounts its portals from portalRoot too.
  iosSession.applyBatch({ commands: [{ op: 'remove', id: 1, parent: null }] }, root, element);
  assert.equal(portalRoot.children.length, 0);

  // Nested <Host 2> + <BakeView 2> inside <BakeView 1> and ancestor destroy clean up all portals bottom-up.
  iosSession.applyBatch(
    {
      commands: [
        { op: 'create', id: 20, type: 'View' },
        { op: 'create', id: 21, type: 'swiftui-host' },
        { op: 'create', id: 22, type: 'swiftui-bakeview' },
        { op: 'create', id: 23, type: 'swiftui-host' },
        { op: 'create', id: 24, type: 'swiftui-bakeview' },
        { op: 'insert', id: 24, parent: 23 },
        { op: 'insert', id: 23, parent: 22 },
        { op: 'insert', id: 22, parent: 21 },
        { op: 'insert', id: 21, parent: 20 },
        { op: 'insert', id: 20, parent: null },
      ],
    },
    root,
    element,
  );
  assert.equal(portalRoot.children.length, 2);
  iosSession.applyBatch({ commands: [{ op: 'destroy', id: 20 }] }, root, element);
  assert.equal(portalRoot.children.length, 0, 'destroying ancestor View unmounts both outer and nested portals');
  iosSession.dispose();
});

test('signal-driver creates app custom native views (customTypeId >= 100), forwards customPayload, and routes events', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const root = {
    dispatchEvent(lid, ev) {
      events.push({ lid, ev });
    },
  };
  const elementFn = (id) => ({ id });

  session.applyBatch(
    {
      commands: [
        {
          op: 'create',
          id: 1,
          type: 'bake-custom',
          props: {
            'data-bake-custom-type': 101,
            style: { flex: 1 },
            customPayload: { cols: 80, rows: 24, fontSize: 13 },
          },
        },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'terminaldata', listener: { id: 401 } },
      ],
    },
    root,
    elementFn,
  );

  assert.equal(bn._root.children.length, 1);
  const customNode = bn._root.children[0];
  assert.equal(customNode.kind, TAG_ID.Custom);
  assert.equal(customNode.customTypeId, 101);
  assert.equal(customNode.customPayload, JSON.stringify({ cols: 80, rows: 24, fontSize: 13 }));
  assert.ok(
    customNode.handlers !== 0,
    'custom view registers a non-zero handler mask so native hosts map view -> node',
  );

  // Update customPayload
  session.applyBatch(
    {
      commands: [
        {
          op: 'update',
          id: 1,
          props: {
            'data-bake-custom-type': 101,
            style: { flex: 1 },
            customPayload: { cols: 100, rows: 32, fontSize: 14 },
          },
        },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(customNode.customPayload, JSON.stringify({ cols: 100, rows: 32, fontSize: 14 }));

  // Dispatch custom event back to JS listener
  assert.equal(
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      customNode._key,
      'terminalData',
      0,
      JSON.stringify({ data: 'ls\n' }),
    ),
    1,
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].lid, 401);
  assert.equal(events[0].ev.data, 'ls\n');
});

test('CSS names in style objects override earlier declarations without rewriting custom properties', () => {
  const style = Object.freeze({ 'border-top-color': 'transparent', 'font-size': '15px', '--user-accent': '#ff415a' });
  const map = encodePropsStyles({ style: [{ borderTopColor: '#dbdbdb' }, style] });
  assert.deepEqual(map.get(STYLE_KEY.borderTopColor), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(map.get(STYLE_KEY.fontSize), { value: 15, unit: UNIT_POINT });
  assert.equal(encodeExtraInlineCss(style), '--user-accent:#ff415a;');
});

test('inline accent colors reach native controls from React and CSS declarations', () => {
  for (const style of [{ accentColor: '#ff415a' }, { 'accent-color': '#ff415a' }, 'accent-color: #ff415a']) {
    assert.equal(encodeExtraInlineCss(style), 'accent-color:#ff415a;');
  }
});

test('inline fontFamily reaches native text views from React and CSS declarations', () => {
  for (const style of [{ fontFamily: 'monospace' }, { 'font-family': 'monospace' }, 'font-family: monospace']) {
    assert.equal(encodeExtraInlineCss(style), 'font-family:monospace;');
  }
  assert.equal(
    encodeExtraInlineCss({ fontFamily: 'JetBrainsMono, monospace' }),
    'font-family:JetBrainsMono, monospace;',
  );
});

test('style-keys expands multi-value CSS margin, padding, and inset shorthands (e.g. margin: "0 auto")', () => {
  const m = encodePropsStyles({
    style: {
      margin: '0 auto',
      padding: '8px 16px 12px',
      inset: '1px 2px 3px 4px',
    },
  });
  assert.deepEqual(m.get(STYLE_KEY.marginTop), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.marginRight), { value: 0, unit: UNIT_AUTO });
  assert.deepEqual(m.get(STYLE_KEY.marginBottom), { value: 0, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.marginLeft), { value: 0, unit: UNIT_AUTO });

  assert.deepEqual(m.get(STYLE_KEY.paddingTop), { value: 8, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.paddingRight), { value: 16, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.paddingBottom), { value: 12, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.paddingLeft), { value: 16, unit: UNIT_POINT });

  assert.deepEqual(m.get(STYLE_KEY.top), { value: 1, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.right), { value: 2, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.bottom), { value: 3, unit: UNIT_POINT });
  assert.deepEqual(m.get(STYLE_KEY.left), { value: 4, unit: UNIT_POINT });
});

test('style-keys maps dvh/svh/lvh to UNIT_VH and dvw/svw/lvw to UNIT_VW', () => {
  const m = encodePropsStyles({
    style: {
      height: '100dvh',
      minHeight: '50svh',
      maxHeight: '90lvh',
      width: '100dvw',
      minWidth: '40svw',
      maxWidth: '80lvw',
    },
  });
  assert.deepEqual(m.get(STYLE_KEY.height), { value: 100, unit: UNIT_VH });
  assert.deepEqual(m.get(STYLE_KEY.minHeight), { value: 50, unit: UNIT_VH });
  assert.deepEqual(m.get(STYLE_KEY.maxHeight), { value: 90, unit: UNIT_VH });
  assert.deepEqual(m.get(STYLE_KEY.width), { value: 100, unit: UNIT_VW });
  assert.deepEqual(m.get(STYLE_KEY.minWidth), { value: 40, unit: UNIT_VW });
  assert.deepEqual(m.get(STYLE_KEY.maxWidth), { value: 80, unit: UNIT_VW });
});

test('style-keys encodes inline justifySelf keywords matching bake-core codes', () => {
  const cases = [
    ['auto', 0],
    ['stretch', 1],
    ['start', 2],
    ['flex-start', 2],
    ['end', 3],
    ['flex-end', 3],
    ['center', 4],
    ['baseline', 5],
    ['first baseline', 5],
    ['normal', 6],
    ['last baseline', 7],
    ['last-baseline', 7],
    ['self-start', 8],
    ['self-end', 9],
    ['left', 10],
    ['right', 11],
  ];
  for (const [val, expected] of cases) {
    const m = encodePropsStyles({ style: { justifySelf: val } });
    assert.deepEqual(m.get(STYLE_KEY.justifySelf), { value: expected, unit: UNIT_POINT }, `justifySelf: ${val}`);
  }
  const fromCssString = encodePropsStyles({ style: 'justify-self: end' });
  assert.deepEqual(fromCssString.get(STYLE_KEY.justifySelf), { value: 3, unit: UNIT_POINT });
});

test('moving focus from JS tells the focus listener even when the host sends no focus event', () => {
  // macOS / Windows (GPUI) focus a field without echoing a focus event: KeyboardController's
  // next field is found from the field the listener last heard of.
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const heard = [];
  session.setFocusChangeListener((id) => heard.push(id));
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'TextInput', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'create', id: 2, type: 'TextInput', props: {} },
        { op: 'insert', id: 2, parent: null },
      ],
    },
    null,
    null,
  );
  session.focus(1);
  session.focus(2);
  session.focus(2);
  assert.deepEqual(heard, [1, 2]);
  assert.equal(session.activeElementId, 2);
});

test('a controlled Modal takes close requests until it is hidden', () => {
  // Back and Escape reach the newest visible Modal until the app hides it.
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const elementFn = (id) => ({ id });
  const root = { dispatchEvent: (lid, ev) => events.push(`${lid}:${ev.type}`) };
  const closeRequest = () => session.dispatchFromNative(root, elementFn, null, 0, 'closerequest', 0, '');

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-modal', props: { visible: true, open: true } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'requestclose', listener: { id: 301 } },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(closeRequest(), 1);
  assert.equal(closeRequest(), 1);
  assert.deepEqual(events, ['301:requestclose', '301:requestclose']);

  // Hidden by the app: back goes on to the host again.
  events.length = 0;
  session.applyBatch({ commands: [{ op: 'update', id: 1, props: { visible: false, open: false } }] }, root, elementFn);
  assert.equal(closeRequest(), 0);
  assert.deepEqual(events, []);

  // Shown again, then removed from the tree.
  session.applyBatch({ commands: [{ op: 'update', id: 1, props: { visible: true, open: true } }] }, root, elementFn);
  assert.equal(closeRequest(), 1);
  session.applyBatch({ commands: [{ op: 'remove', id: 1 }] }, root, elementFn);
  events.length = 0;
  assert.equal(closeRequest(), 0);
  assert.deepEqual(events, []);
});

test('an open <bake-modal> with only a close listener gets the close request as close', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const elementFn = (id) => ({ id });
  const root = { dispatchEvent: (lid, ev) => events.push(`${lid}:${ev.type}`) };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-modal', props: { visible: true, open: true } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'close', listener: { id: 302 } },
      ],
    },
    root,
    elementFn,
  );
  assert.equal(session.dispatchFromNative(root, elementFn, null, 0, 'closerequest', 0, ''), 1);
  assert.deepEqual(events, ['302:close']);
});

test('Android predictive back tracks BackHandler and visible Modal subscriptions', () => {
  const calls = [];
  const bn = createMockHost({ platform: 'android' });
  bn.invokeModule = (mod, method, args) => {
    calls.push([mod, method, ...args]);
    return null;
  };
  const session = createSignalSession(bn);
  const elementFn = (id) => ({ id });
  const root = { dispatchEvent() {} };

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 3, type: 'bake-modal', props: { visible: false, open: false } },
        { op: 'insert', id: 3, parent: null },
      ],
    },
    root,
    elementFn,
  );
  assert.deepEqual(calls, [], 'idle screen registers no back callback');

  const sub = BackHandler.addEventListener('hardwareBackPress', () => false);
  assert.equal(session.dispatchFromNative(root, elementFn, null, 0, 'closerequest', 0, ''), 0);
  assert.equal(calls.length, 1);
  sub.remove();
  assert.deepEqual(calls, [
    ['BakeCloseRequest', 'setHasTargets', true],
    ['BakeCloseRequest', 'setHasTargets', false],
  ]);

  // React Native <Modal> (<bake-modal>) toggles registration on visible true/false and node removal.
  calls.length = 0;
  session.applyBatch({ commands: [{ op: 'update', id: 3, props: { visible: true, open: true } }] }, root, elementFn);
  assert.deepEqual(calls, [['BakeCloseRequest', 'setHasTargets', true]]);
  session.applyBatch({ commands: [{ op: 'remove', id: 3 }] }, root, elementFn);
  assert.deepEqual(calls, [
    ['BakeCloseRequest', 'setHasTargets', true],
    ['BakeCloseRequest', 'setHasTargets', false],
  ]);

  // dispose() clears any active target.
  calls.length = 0;
  const active = BackHandler.addEventListener('hardwareBackPress', () => true);
  assert.deepEqual(calls, [['BakeCloseRequest', 'setHasTargets', true]]);
  session.dispose();
  active.remove();
  assert.deepEqual(calls, [
    ['BakeCloseRequest', 'setHasTargets', true],
    ['BakeCloseRequest', 'setHasTargets', false],
  ]);
});

test('BakeCloseRequest.setHasTargets is skipped off Android and tolerates older Android hosts', () => {
  const iosCalls = [];
  const iosBn = createMockHost({ platform: 'ios' });
  iosBn.invokeModule = (mod, method, args) => {
    iosCalls.push([mod, method, ...args]);
    return null;
  };
  const iosSession = createSignalSession(iosBn);
  BackHandler.addEventListener('hardwareBackPress', () => true).remove();
  iosSession.dispose();
  assert.deepEqual(iosCalls, []);

  // Older Android host that throws on unknown module must not break BackHandler.
  const oldBn = createMockHost({ platform: 'android' });
  oldBn.invokeModule = () => {
    throw new Error('unknown Android module call: BakeCloseRequest.setHasTargets');
  };
  const oldSession = createSignalSession(oldBn);
  let closed = false;
  const sub = BackHandler.addEventListener('hardwareBackPress', () => (closed = true));
  assert.equal(
    oldSession.dispatchFromNative({ dispatchEvent() {} }, (id) => ({ id }), null, 0, 'closerequest', 0, ''),
    1,
  );
  sub.remove();
  oldSession.dispose();
  assert.equal(closed, true);
});

test('signal-driver dispatches keydown/beforeinput/input(JSON)/keyup/composition*, capture JSX listeners, and preventDefault bitmask', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const trace = [];
  const keys = [];
  let preventMode = null;
  const elements = new Map();
  const elementFn = (id) => {
    if (!elements.has(id)) elements.set(id, { id, value: '' });
    return elements.get(id);
  };
  const root = {
    dispatchEvent(lid, ev) {
      if (lid === 3 || lid === 6) keys.push([ev.type, ev.repeat, ev.ctrlKey, ev.metaKey]);
      if (lid === 1) {
        trace.push(`cap:keydown:${ev.eventPhase}:${ev.key}`);
      } else if (lid === 2) {
        trace.push(`cap:beforeinput:${ev.eventPhase}:${ev.inputType}:${ev.data}`);
      } else if (lid === 3) {
        trace.push(
          `keydown:${ev.key}:${ev.code}:${ev.keyCode}:${ev.which}:${ev.isComposing}:${ev.nativeEvent.key}:${ev.cancelable}`,
        );
        if (preventMode === 'keydown') ev.preventDefault();
      } else if (lid === 4) {
        trace.push(
          `beforeinput:${ev.inputType}:${ev.data}:${ev.isComposing}:${ev.nativeEvent.inputType}:${ev.nativeEvent.data}:${ev.cancelable}`,
        );
        if (preventMode === 'beforeinput') ev.preventDefault();
      } else if (lid === 5) {
        trace.push(
          `input:${ev.target.value}:${ev.inputType}:${ev.data}:${ev.isComposing}:${ev.nativeEvent.text}:${ev.nativeEvent.inputType}:${ev.nativeEvent.data}`,
        );
        ev.preventDefault(); // input is not cancelable
      } else if (lid === 6) {
        trace.push(`keyup:${ev.key}:${ev.cancelable}`);
        if (preventMode === 'keyup') ev.preventDefault();
      } else if (lid === 7) {
        trace.push(`comp:${ev.type}:${ev.data}:${ev.nativeEvent.data}`);
      }
    },
  };

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'keydowncapture', listener: { id: 1 } },
        { op: 'event', id: 1, type: 'beforeinputcapture', listener: { id: 2 } },
        {
          op: 'create',
          id: 2,
          type: 'TextInput',
          props: {
            inputmode: 'numeric',
            enterkeyhint: 'done',
            autocapitalize: 'none',
            autocorrect: 'off',
            spellcheck: 'false',
            autocomplete: 'one-time-code',
          },
        },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'event', id: 2, type: 'keydown', listener: { id: 3 } },
        { op: 'event', id: 2, type: 'beforeinput', listener: { id: 4 } },
        { op: 'event', id: 2, type: 'input', listener: { id: 5 } },
        { op: 'event', id: 2, type: 'keyup', listener: { id: 6 } },
        { op: 'event', id: 2, type: 'compositionstart', listener: { id: 7 } },
        { op: 'event', id: 2, type: 'compositionupdate', listener: { id: 7 } },
        { op: 'event', id: 2, type: 'compositionend', listener: { id: 7 } },
      ],
    },
    root,
    elementFn,
  );

  // Verify capture-phase JSX listeners set HANDLER_KEY / HANDLER_INPUT on parent container
  const parentHandle = session.getHandle(1);
  assert.ok((parentHandle.handlers & HANDLER_KEY) !== 0);
  assert.ok((parentHandle.handlers & HANDLER_INPUT) !== 0);

  // Verify lowercase HTML keyboard trait attrs normalized into input JSON customPayload
  const inputHandle = session.getHandle(2);
  const inputPayload = JSON.parse(inputHandle.customPayload);
  assert.equal(inputPayload.inputMode, 'numeric');
  assert.equal(inputPayload.keyboardType, 'number-pad');
  assert.equal(inputPayload.enterKeyHint, 'done');
  assert.equal(inputPayload.returnKeyType, 'done');
  assert.equal(inputPayload.autoCapitalize, 'none');
  assert.equal(inputPayload.autoCorrect, 'off');
  assert.equal(inputPayload.spellCheck, false);
  assert.equal(inputPayload.autoComplete, 'one-time-code');

  const inputKey = session.keyForId(2);

  // 1. keydown without preventDefault -> bitmask 1, capture runs before target
  const kd1 = session.dispatchFromNative(
    root,
    elementFn,
    null,
    inputKey,
    'keydown',
    65,
    JSON.stringify({ key: 'a', code: 'KeyA', keyCode: 65, isComposing: false }),
  );
  assert.equal(kd1, 1);
  assert.deepEqual(trace, ['cap:keydown:1:a', 'keydown:a:KeyA:65:65:false:a:true']);

  // 2. keydown WITH preventDefault -> bitmask 3 (1 | 2)
  trace.length = 0;
  preventMode = 'keydown';
  const kd2 = session.dispatchFromNative(
    root,
    elementFn,
    null,
    inputKey,
    'keydown',
    65,
    JSON.stringify({ key: 'a', code: 'KeyA', keyCode: 65, repeat: true, ctrlKey: true }),
  );
  assert.equal(kd2, 3);

  // 3. beforeinput WITH preventDefault -> bitmask 3, capture runs first
  trace.length = 0;
  preventMode = 'beforeinput';
  const bi = session.dispatchFromNative(
    root,
    elementFn,
    null,
    inputKey,
    'beforeinput',
    0,
    JSON.stringify({ inputType: 'insertText', data: 'a', isComposing: false }),
  );
  assert.equal(bi, 3);
  assert.deepEqual(trace, ['cap:beforeinput:1:insertText:a', 'beforeinput:insertText:a:false:insertText:a:true']);

  // 4. input with JSON metadata -> updates target.value + rec.controlValue, not cancelable (returns 1)
  trace.length = 0;
  preventMode = null;
  const inp = session.dispatchFromNative(
    root,
    elementFn,
    null,
    inputKey,
    'input',
    0,
    JSON.stringify({ value: 'ab', inputType: 'insertText', data: 'b', isComposing: false }),
  );
  assert.equal(inp, 1);
  assert.equal(session.nodes.get(2).controlValue, 'ab');
  assert.equal(elementFn(2).value, 'ab');
  assert.deepEqual(trace, ['input:ab:insertText:b:false:ab:insertText:b']);

  // 5. keyup is cancelable, as in UI Events: 1 when the listener lets it be, 3 when it prevents it
  const keyUp = () =>
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      inputKey,
      'keyup',
      65,
      JSON.stringify({ key: 'a', code: 'KeyA', keyCode: 65, ctrlKey: true }),
    );
  trace.length = 0;
  assert.equal(keyUp(), 1);
  preventMode = 'keyup';
  assert.equal(keyUp(), 3);
  preventMode = null;
  assert.deepEqual(keys, [
    ['keydown', false, false, false],
    ['keydown', true, true, false],
    ['keyup', false, true, false],
    ['keyup', false, true, false],
  ]);
  assert.deepEqual(trace, ['keyup:a:true', 'keyup:a:true']);

  // 6. compositionstart / compositionupdate / compositionend
  trace.length = 0;
  assert.equal(
    session.dispatchFromNative(root, elementFn, null, inputKey, 'compositionstart', 0, JSON.stringify({ data: '' })),
    1,
  );
  assert.equal(
    session.dispatchFromNative(root, elementFn, null, inputKey, 'compositionupdate', 0, JSON.stringify({ data: 'ni' })),
    1,
  );
  assert.equal(
    session.dispatchFromNative(root, elementFn, null, inputKey, 'compositionend', 0, JSON.stringify({ data: '你' })),
    1,
  );
  assert.deepEqual(trace, ['comp:compositionstart::', 'comp:compositionupdate:ni:ni', 'comp:compositionend:你:你']);
});

test('signal-driver populates animationName/propertyName/elapsedTime on animationend and transitionend for Radix Presence', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elements = new Map();
  const elementFn = (id) => {
    let el = elements.get(id);
    if (!el) elements.set(id, (el = { id }));
    return el;
  };
  const refEvents = [];
  session.setRefListenerRunner((id, key, ev) => {
    if (key.endsWith('capture')) return;
    refEvents.push({
      id,
      key,
      type: ev.type,
      animationName: ev.animationName,
      propertyName: ev.propertyName,
      elapsedTime: ev.elapsedTime,
    });
  });

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
      ],
    },
    root,
    elementFn,
  );
  session.registerRefListener(1, 'animationend', null);
  session.registerRefListener(1, 'transitionend', null);

  const key = session.keyForId(1);
  session.dispatchFromNative(root, elementFn, null, key, 'animationend', 150, 'exit');
  session.dispatchFromNative(root, elementFn, null, key, 'transitionend', 200, 'opacity');

  assert.deepEqual(refEvents, [
    {
      id: 1,
      key: 'animationend',
      type: 'animationend',
      animationName: 'exit',
      propertyName: undefined,
      elapsedTime: 0.15,
    },
    {
      id: 1,
      key: 'transitionend',
      type: 'transitionend',
      animationName: undefined,
      propertyName: 'opacity',
      elapsedTime: 0.2,
    },
  ]);
});

test('radio change reports the option value and the native checked state separately', () => {
  const session = createSignalSession(createMockHost());
  const element = {};
  const changes = [];
  const root = {
    dispatchEvent(_, event) {
      changes.push([event.target.value, event.target.checked]);
    },
  };
  const elementFn = () => element;
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'Custom', props: { customTypeId: 11, name: 'size', value: 's' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'change', listener: { id: 1 } },
      ],
    },
    root,
    elementFn,
  );
  session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'change', 1, 'true');
  assert.deepEqual(changes, [['s', true]]);
});

test('controlled input snaps native value back when onChange rejects or truncates input', () => {
  const bn = createMockHost();
  const attrLog = [];
  const origAttr = bn.attr.bind(bn);
  bn.attr = (h, k, v) => {
    attrLog.push({ h, k, v });
    return origAttr(h, k, v);
  };
  const session = createSignalSession(bn);
  const elements = new Map();
  const elementFn = (id) => {
    let el = elements.get(id);
    if (!el) elements.set(id, (el = { id }));
    return el;
  };

  let state = '';
  const listeners = new Map();
  const root = {
    eventScope(_prio, fn) {
      fn();
    },
    dispatchEvent(lid, ev) {
      listeners.get(lid)?.(ev);
    },
  };
  listeners.set(1, (ev) => {
    const next = String(ev.target.value).replace(/\D/g, '').slice(0, 6);
    if (next !== state) {
      state = next;
      session.applyBatch(
        {
          commands: [{ op: 'update', id: 1, props: { value: state } }],
        },
        root,
        elementFn,
      );
    }
  });

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'TextInput', props: { value: '' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'input', listener: { id: 1 } },
      ],
    },
    root,
    elementFn,
  );

  const key = session.keyForId(1);
  attrLog.length = 0;

  // Typing non-digit 'a' when state is '' does not re-render; driver must snap native back to ''
  session.dispatchFromNative(root, elementFn, null, key, 'input', 0, 'a');
  assert.equal(elements.get(1).value, '');
  assert.ok(
    attrLog.some((entry) => entry.k === 'value' && entry.v === ''),
    'expected bn.attr(handle, "value", "") snap-back after rejected character',
  );

  // Typing valid digits updates state normally
  attrLog.length = 0;
  session.dispatchFromNative(root, elementFn, null, key, 'input', 0, '123456');
  assert.equal(state, '123456');
  assert.equal(elements.get(1).value, '123456');

  // Typing a 7th digit is truncated back to '123456' without changing state -> snaps native back
  attrLog.length = 0;
  session.dispatchFromNative(root, elementFn, null, key, 'input', 0, '1234567');
  assert.equal(state, '123456');
  assert.equal(elements.get(1).value, '123456');
  assert.ok(
    attrLog.some((entry) => entry.k === 'value' && entry.v === '123456'),
    'expected bn.attr(handle, "value", "123456") snap-back after overflow digit',
  );
});

test('element pointer capture and bubble stay local when document registration fails', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const doc = installVisibility({}, new Map());
  const trace = [];
  const elementFn = (id) => ({ id });
  let stopAt = null;
  const root = {
    dispatchEvent(lid, ev) {
      trace.push(`${lid === 1 ? 'outer-cap' : lid === 2 ? 'inner' : 'outer'}:${ev.eventPhase}:${ev.currentTarget.id}`);
      if (stopAt === lid) ev.stopPropagation();
    },
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'pointerdowncapture', listener: { id: 1 } },
        { op: 'event', id: 1, type: 'pointerdown', listener: { id: 3 } },
        { op: 'create', id: 2, type: 'View', props: {} },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'event', id: 2, type: 'pointerdown', listener: { id: 2 } },
      ],
    },
    root,
    elementFn,
  );
  const rootHandle = session.getHandle(0);
  assert.equal(rootHandle.handlers & HANDLER_POINTER, 0, 'no document listener: the root has no pointer handler');

  assert.throws(() => doc.addEventListener('pointerdown', () => {}, true), TypeError);
  assert.equal(rootHandle.handlers & HANDLER_POINTER, 0);
  const press = (id) =>
    session.dispatchFromNative(
      root,
      elementFn,
      null,
      session.keyForId(id),
      'pointerdown',
      0,
      JSON.stringify({ pointerId: 1, button: 0 }),
    );

  assert.equal(press(2), 1);
  assert.deepEqual(trace, ['outer-cap:1:1', 'inner:2:2', 'outer:3:1']);
  trace.length = 0;
  stopAt = 2;
  press(2);
  assert.deepEqual(trace, ['outer-cap:1:1', 'inner:2:2']);
  stopAt = null;

  // A touch host sends no `button`: the press is the primary button (0), as on the web.
  const buttons = [];
  const button = (e) => buttons.push(e.button);
  session.registerRefListener(2, 'pointerdown', button);
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(2),
    'pointerdown',
    0,
    JSON.stringify({ pointerId: 1, pointerType: 'touch' }),
  );
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(2),
    'pointerdown',
    0,
    JSON.stringify({ pointerId: 1, button: 2 }),
  );
  assert.deepEqual(buttons, [0, 2]);
  session.dispose();
});

for (const type of ['table', 'fieldset']) {
  test(type + ' fails closed before any native view is created', () => {
    const bn = createMockHost();
    const session = createSignalSession(bn);
    try {
      assert.throws(
        () => session.applyBatch({ commands: [{ op: 'create', id: 1, type }] }, null, null),
        /unsupported element tag/,
      );
      assert.equal(bn._stats.nodesCreated, 0);
      assert.equal(bn._stats.commits, 0);
    } finally {
      session.dispose();
    }
  });
}

test('signal-driver scrollIntoView honors scroll-margin and scroll-padding on scrollable ancestors', () => {
  const bn = createMockHost();
  const scrollCalls: Array<{ handle: any; x: number; y: number; animated: boolean }> = [];
  bn.scrollTo = (h: any, x: number, y: number, animated: boolean) => {
    scrollCalls.push({ handle: h, x, y, animated });
  };
  const rects = new Map<any, { x: number; y: number; width: number; height: number }>();
  const sizes = new Map<any, { width: number; height: number }>();
  const styles = new Map<any, Record<string, string>>();
  bn.rect = (h: any) => rects.get(h) || { x: 0, y: 0, width: 0, height: 0 };
  bn.scrollSize = (h: any) => sizes.get(h) || { width: 0, height: 0 };
  bn.computedStyle = (h: any, prop: string) => styles.get(h)?.[prop] ?? '';

  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id: number) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: { className: 'scroller' } },
        { op: 'create', id: 2, type: 'View', props: { className: 'item' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: 1 },
      ],
    },
    root,
    elementFn,
  );
  const scrollerHandle = session.nodes.get(1)!.handle;
  const itemHandle = session.nodes.get(2)!.handle;
  // Scroller viewport [0..200] height 200, content 1000, currently at scrollTop=100, scroll-padding-top=12px, bottom=10% (20px)
  rects.set(scrollerHandle, { x: 0, y: 50, width: 300, height: 200 });
  sizes.set(scrollerHandle, { width: 300, height: 1000 });
  styles.set(scrollerHandle, {
    'overflow-y': 'auto',
    'overflow-x': 'hidden',
    'scroll-padding-top': '12px',
    'scroll-padding-bottom': '10%',
    'scroll-padding-left': 'auto',
    'scroll-padding-right': 'auto',
  });
  session.nodes.get(1)!.scrollTop = 100;

  // Item currently at viewport y=300..340 (below scroller [50..250]), scroll-margin-top=8px, scroll-margin-bottom=6px
  rects.set(itemHandle, { x: 0, y: 300, width: 300, height: 40 });
  styles.set(itemHandle, {
    'scroll-margin-top': '8px',
    'scroll-margin-bottom': '6px',
    'scroll-margin-left': '0px',
    'scroll-margin-right': '0px',
  });

  // block: 'start' aligns (item.top - marginTop) = 292 with (scroller.top + paddingTop) = 62 -> delta = +230 -> scrollTop = 330
  (session as any).scrollIntoView(2, { block: 'start', inline: 'nearest', behavior: 'smooth' });
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].handle, scrollerHandle);
  assert.equal(scrollCalls[0].y, 330);
  assert.equal(scrollCalls[0].animated, true);

  // Reset scrollTop=100; block: 'nearest' aligns (item.bottom + marginBottom) = 346 with (scroller.bottom - paddingBottom) = 230 -> delta = +116 -> scrollTop = 216
  session.nodes.get(1)!.scrollTop = 100;
  scrollCalls.length = 0;
  (session as any).scrollIntoView(2, { block: 'nearest' });
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].y, 216);
  assert.equal(scrollCalls[0].animated, false);
});

test('text fields report focus and blur to JS without their own handlers, so an ancestor onFocus and activeElement follow them', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log = [];
  const elements = new Map();
  const elementFn = (id) => {
    if (!elements.has(id)) elements.set(id, { id });
    return elements.get(id);
  };
  const root = {
    dispatchEvent(lid, ev) {
      log.push({ lid, type: ev.type, target: ev.target?.id });
    },
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'focus', listener: { id: 201 } },
        { op: 'event', id: 1, type: 'blur', listener: { id: 202 } },
        { op: 'create', id: 2, type: 'TextInput', props: { type: 'email' } },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'create', id: 3, type: 'Custom', props: { customTypeId: 10 } },
        { op: 'insert', id: 3, parent: 1 },
        { op: 'create', id: 4, type: 'View', props: {} },
        { op: 'insert', id: 4, parent: 1 },
        { op: 'create', id: 5, type: 'TextInput', props: {} },
        { op: 'insert', id: 5, parent: 4 },
        { op: 'create', id: 6, type: 'TextInput', props: { disabled: true } },
        { op: 'insert', id: 6, parent: 1 },
        { op: 'create', id: 7, type: 'TextInput', props: {} },
        { op: 'insert', id: 7, parent: 1 },
      ],
    },
    root,
    elementFn,
  );
  const FOCUS_BLUR = (1 << 4) | (1 << 5);
  // Every text field asks its host for focus and blur, with no handler of its own.
  for (const id of [2, 5, 6, 7]) {
    assert.equal(session.getHandle(id).handlers & FOCUS_BLUR, FOCUS_BLUR, `text field ${id} reports focus/blur`);
  }
  assert.equal(session.getHandle(3).handlers & FOCUS_BLUR, 0, 'a checkbox is not a text field');
  // Tree order of the enabled text fields: what next / previous field navigation walks.
  assert.deepEqual(session.textFieldIds(), [2, 5, 7]);

  session.dispatchFromNative(root, elementFn, null, session.keyForId(5), 'focus', 0, null);
  assert.equal(session.activeElementId, 5);
  assert.equal(session.getHandle(5).focused, true, 'tapping the field also sets its :focus style');
  session.dispatchFromNative(root, elementFn, null, session.keyForId(5), 'blur', 0, null);
  assert.equal(session.activeElementId, null);
  assert.equal(session.getHandle(5).focused, false, 'dismissing the keyboard clears the focus ring');
  assert.deepEqual(
    log.map((e) => [e.lid, e.target]),
    [
      [201, 5],
      [202, 5],
    ],
  );
});

test('controlled input snaps back even during composing digits and supports imperative setControlValue', () => {
  const bn = createMockHost();
  const attrLog = [];
  const origAttr = bn.attr.bind(bn);
  bn.attr = (h, k, v) => {
    attrLog.push({ k, v });
    return origAttr(h, k, v);
  };
  const session = createSignalSession(bn);
  const proto = Object.defineProperties(Object.create(null), {
    value: {
      get() {
        return session.getControlValue(this.id);
      },
      set(v) {
        session.setControlValue(this.id, v);
      },
      enumerable: true,
      configurable: true,
    },
  });
  const elements = new Map();
  const elementFn = (id) => {
    if (!elements.has(id)) {
      const el = Object.create(proto);
      el.id = id;
      elements.set(id, el);
    }
    return elements.get(id);
  };
  let value = '100';
  const root = {
    dispatchEvent(lid, ev) {
      if (lid === 1) {
        const clamped = String(Math.min(100, Number(ev.target.value) || 0));
        if (clamped !== value) {
          value = clamped;
          session.applyBatch({ commands: [{ op: 'update', id: 1, props: { value } }] }, root, elementFn);
        }
      } else if (lid === 2) {
        // Imperative e.target.value override inside an uncontrolled input handler.
        if (Number(ev.target.value) > 50) {
          ev.target.value = '50';
        }
      }
    },
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'TextInput', props: { value: '100', inputMode: 'numeric' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'input', listener: { id: 1 } },
        { op: 'create', id: 2, type: 'TextInput', props: { defaultValue: '10' } },
        { op: 'insert', id: 2, parent: null },
        { op: 'event', id: 2, type: 'input', listener: { id: 2 } },
      ],
    },
    root,
    elementFn,
  );

  // Android Gboard often attaches a composing span to digits (`isComposing: true`).
  attrLog.length = 0;
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(1),
    'input',
    0,
    JSON.stringify({ value: '1009', inputType: 'insertCompositionText', data: '1009', isComposing: true }),
  );
  assert.equal(elements.get(1).value, '100');
  assert.ok(
    attrLog.some((entry) => entry.k === 'value' && entry.v === '100'),
    'expected clamped value snap-back even when Android IME sets isComposing=true',
  );

  // Imperative e.target.value write inside handler writes through to native control.
  attrLog.length = 0;
  session.dispatchFromNative(root, elementFn, null, session.keyForId(2), 'input', 0, '999');
  assert.equal(elements.get(2).value, '50');
  assert.ok(
    attrLog.some((entry) => entry.k === 'value' && entry.v === '50'),
    'expected imperative e.target.value = "50" to write through bn.attr',
  );
});

test('non-ASCII IME composition is preserved until compositionend, checkbox avoids value attr, beforeinput/keydown see fresh value, and View.value is undefined', () => {
  const bn = createMockHost();
  const attrLog = [];
  const origAttr = bn.attr.bind(bn);
  bn.attr = (h, k, v) => {
    attrLog.push({ k, v });
    return origAttr(h, k, v);
  };
  const session = createSignalSession(bn);
  const proto = Object.defineProperties(Object.create(null), {
    value: {
      get() {
        return session.getControlValue(this.id);
      },
      set(v) {
        session.setControlValue(this.id, v);
      },
      enumerable: true,
      configurable: true,
    },
  });
  const elements = new Map();
  const elementFn = (id) => {
    if (!elements.has(id)) {
      const el = Object.create(proto);
      el.id = id;
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const seenBeforeInput = [];
  const seenKeyDown = [];
  const root = {
    dispatchEvent(lid, ev) {
      if (lid === 10) seenBeforeInput.push(ev.target.value);
      if (lid === 11) seenKeyDown.push(ev.target.value);
    },
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'TextInput', props: { value: '100' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'beforeinput', listener: { id: 10 } },
        { op: 'event', id: 1, type: 'keydown', listener: { id: 11 } },
        { op: 'create', id: 2, type: 'Custom', props: { customTypeId: 10, value: 'yes' } },
        { op: 'insert', id: 2, parent: null },
        { op: 'create', id: 3, type: 'View', props: {} },
        { op: 'insert', id: 3, parent: null },
      ],
    },
    root,
    elementFn,
  );

  // Non-control elements return undefined and do not write bn.attr('value').
  attrLog.length = 0;
  assert.equal(session.getControlValue(3), undefined);
  assert.equal(session.setControlValue(3, 'ignored'), false);
  assert.equal(attrLog.length, 0);

  // Checkbox change does not spuriously call bn.attr('value').
  attrLog.length = 0;
  session.dispatchFromNative(root, elementFn, null, session.keyForId(2), 'change', 1, '');
  assert.equal(elements.get(2).value, 'yes');
  assert.equal(
    attrLog.some((e) => e.k === 'value'),
    false,
    'checkbox toggle must not invoke setControlValue',
  );

  // beforeinput and keydown expose fresh payload value through prototype getter.
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(1),
    'beforeinput',
    0,
    JSON.stringify({ value: '100', inputType: 'insertText', data: 'a', isComposing: false }),
  );
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(1),
    'keydown',
    0,
    JSON.stringify({ key: 'a', code: 'KeyA', keyCode: 65, value: '100a' }),
  );
  assert.deepEqual(seenBeforeInput, ['100']);
  assert.deepEqual(seenKeyDown, ['100a']);

  // Mid-syllable Hangul composition is NOT clobbered during `input`, then snaps back on `compositionend`.
  attrLog.length = 0;
  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(1),
    'input',
    0,
    JSON.stringify({ value: '100가', inputType: 'insertCompositionText', data: '가', isComposing: true }),
  );
  assert.equal(elements.get(1).value, '100가');
  assert.equal(
    attrLog.some((e) => e.k === 'value'),
    false,
    'mid-syllable CJK composition must not snap back before compositionend',
  );

  session.dispatchFromNative(
    root,
    elementFn,
    null,
    session.keyForId(1),
    'compositionend',
    0,
    JSON.stringify({ data: '가' }),
  );
  assert.equal(elements.get(1).value, '100');
  assert.ok(
    attrLog.some((e) => e.k === 'value' && e.v === '100'),
    'rejected CJK text should snap back once compositionend fires',
  );
});

test('encodePropsStyles encodes both textDecoration and textDecorationLine line-through', () => {
  const m1 = encodePropsStyles({ style: { textDecoration: 'line-through' } });
  const m2 = encodePropsStyles({ style: { textDecorationLine: 'underline line-through' } });
  assert.equal(m1.get(STYLE_KEY.textDecoration)?.value, 2);
  assert.equal(m2.get(STYLE_KEY.textDecoration)?.value, 3);
});

test('mobile programmatic focus() and blur() emit synthetic focus/blur for non-text elements without double-firing', () => {
  for (const platform of ['ios', 'android']) {
    const bn = Object.assign(createMockHost(), { platform });
    const session = createSignalSession(bn);
    const events = [];
    const elementFn = (id) => ({ id });
    const root = { dispatchEvent: (lid, ev) => events.push(`${lid}:${ev.type}`) };
    session.setHostContext(root, elementFn);
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'focus', listener: { id: 101 } },
          { op: 'event', id: 1, type: 'blur', listener: { id: 102 } },
          { op: 'create', id: 2, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 2, parent: null },
          { op: 'event', id: 2, type: 'focus', listener: { id: 201 } },
          { op: 'event', id: 2, type: 'blur', listener: { id: 202 } },
          { op: 'create', id: 3, type: 'View', props: { role: 'button', disabled: true } },
          { op: 'insert', id: 3, parent: null },
          { op: 'event', id: 3, type: 'focus', listener: { id: 301 } },
          { op: 'create', id: 4, type: 'TextInput', props: { type: 'text' } },
          { op: 'insert', id: 4, parent: null },
          { op: 'event', id: 4, type: 'focus', listener: { id: 401 } },
          { op: 'event', id: 4, type: 'blur', listener: { id: 402 } },
        ],
      },
      root,
      elementFn,
    );

    // Tapping button 1 updates activeElementId without sending a native focus event; programmatic
    // focus() must still fire focus once because JS handlers were never told button 1 had focus.
    session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, '');
    session.focus(1);
    session.focus(1); // deduplicated while already reported focused
    assert.deepEqual(events, ['101:focus'], `${platform}: focus fires once on non-text button`);

    session.focus(2);
    assert.deepEqual(
      events,
      ['101:focus', '102:blur', '201:focus'],
      `${platform}: moving focus blurs prev then focuses next`,
    );

    session.focus(3); // disabled button blurs prev but does not receive focus
    assert.deepEqual(events, ['101:focus', '102:blur', '201:focus', '202:blur']);

    // Focusing a text field does not emit synthetic focus (native host echoes focus/blur for inputs).
    session.focus(2);
    events.length = 0;
    session.focus(4);
    assert.deepEqual(
      events,
      ['202:blur'],
      `${platform}: text field focus blurs prior button without double-firing input focus`,
    );

    // Explicit blur() on a non-text button dispatches blur once.
    session.focus(1);
    events.length = 0;
    session.blur(1);
    session.blur(1);
    assert.deepEqual(events, ['102:blur'], `${platform}: blur() fires once on focused non-text button`);

    // Re-entrant focus/blur moves inside onBlur must not emit a stale focus for the superseded target.
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 5, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 5, parent: null },
          { op: 'event', id: 5, type: 'focus', listener: { id: 501 } },
          { op: 'event', id: 5, type: 'blur', listener: { id: 502 } },
        ],
      },
      root,
      elementFn,
    );
    let onBlurAction = null;
    const reentrantRoot = {
      dispatchEvent(lid, ev) {
        events.push(`${lid}:${ev.type}`);
        if (lid === 102 && ev.type === 'blur' && onBlurAction) {
          const fn = onBlurAction;
          onBlurAction = null;
          fn();
        }
      },
    };
    session.setHostContext(reentrantRoot, elementFn);

    // 1) onBlur redirects focus to button 5 -> outer focus(2) must not fire stale 201:focus.
    session.focus(1);
    events.length = 0;
    onBlurAction = () => session.focus(5);
    session.focus(2);
    assert.deepEqual(
      events,
      ['102:blur', '501:focus'],
      `${platform}: re-entrant focus(5) inside blur suppresses stale 2:focus`,
    );
    assert.equal(session.activeElementId, 5);

    // 2) onBlur blurs target 2 -> outer focus(2) must not fire stale 201:focus.
    session.focus(1);
    events.length = 0;
    onBlurAction = () => session.blur(2);
    session.focus(2);
    assert.deepEqual(events, ['102:blur'], `${platform}: re-entrant blur(2) inside blur suppresses stale 2:focus`);
    assert.equal(session.activeElementId, null);

    // 3) onBlur re-focuses target 2 -> 201:focus fires exactly once.
    session.focus(1);
    events.length = 0;
    onBlurAction = () => session.focus(2);
    session.focus(2);
    assert.deepEqual(
      events,
      ['102:blur', '201:focus'],
      `${platform}: re-entrant focus(2) inside blur does not double-fire`,
    );
    assert.equal(session.activeElementId, 2);
  }

  // Desktop GPUI reports focus/blur from the host; JS focus()/blur() must not synthesize duplicates.
  for (const platform of ['macos', 'windows']) {
    const bn = Object.assign(createMockHost(), { platform });
    const session = createSignalSession(bn);
    const events = [];
    const elementFn = (id) => ({ id });
    const root = { dispatchEvent: (lid, ev) => events.push(`${lid}:${ev.type}`) };
    session.setHostContext(root, elementFn);
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'focus', listener: { id: 101 } },
          { op: 'event', id: 1, type: 'blur', listener: { id: 102 } },
        ],
      },
      root,
      elementFn,
    );
    session.focus(1);
    session.blur(1);
    assert.deepEqual(events, [], `${platform}: desktop defers focus/blur dispatch to GPUI focus_report`);
  }
});

test('mobile focus() and blur() inside eventScope layout flush defer synthetic events until after commit', async () => {
  for (const platform of ['ios', 'android']) {
    const bn = Object.assign(createMockHost(), { platform });
    const session = createSignalSession(bn);
    const events = [];
    const elementFn = (id) => ({ id });
    let inCommitLayout = false;
    let layoutEffect = null;

    // Mirrors Octane's root.eventScope('discrete', fn): after fn finishes, Octane clears its own
    // eventScopeDepth and runs flushScheduledWork() -> commitLayout() -> useLayoutEffect(). Calling
    // root.eventScope or root.dispatchEvent synchronously during commitLayout aborts the committed
    // universal transaction.
    const root = {
      eventScope(_kind, fn) {
        if (inCommitLayout) {
          throw new Error('A universal transaction cannot be aborted after its host batch committed');
        }
        try {
          fn();
        } finally {
          if (layoutEffect) {
            const runEffect = layoutEffect;
            layoutEffect = null;
            inCommitLayout = true;
            try {
              runEffect();
            } finally {
              inCommitLayout = false;
            }
          }
        }
      },
      dispatchEvent(lid, ev) {
        if (inCommitLayout) {
          throw new Error('A universal transaction cannot be aborted after its host batch committed');
        }
        events.push(`${lid}:${ev.type}`);
      },
    };
    session.setHostContext(root, elementFn);
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 1, parent: null },
          { op: 'event', id: 1, type: 'click', listener: { id: 100 } },
          { op: 'event', id: 1, type: 'focus', listener: { id: 101 } },
          { op: 'event', id: 1, type: 'blur', listener: { id: 102 } },
          { op: 'create', id: 2, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 2, parent: null },
          { op: 'event', id: 2, type: 'focus', listener: { id: 201 } },
          { op: 'event', id: 2, type: 'blur', listener: { id: 202 } },
          { op: 'create', id: 3, type: 'View', props: { role: 'button' } },
          { op: 'insert', id: 3, parent: null },
          { op: 'event', id: 3, type: 'focus', listener: { id: 301 } },
          { op: 'event', id: 3, type: 'blur', listener: { id: 302 } },
        ],
      },
      root,
      elementFn,
    );

    // Focus button 1 outside an eventScope: synchronous dispatch still works.
    session.focus(1);
    assert.deepEqual(events, ['101:focus'], `${platform}: focus outside eventScope stays synchronous`);
    events.length = 0;

    // 1) Click button 1 triggers a layout effect that calls session.focus(2) during commitLayout.
    layoutEffect = () => session.focus(2);
    session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, '');
    assert.deepEqual(events, ['100:click'], `${platform}: focus/blur deferred while inside eventScope flush`);
    assert.equal(session.activeElementId, 2);

    await Promise.resolve();
    assert.deepEqual(
      events,
      ['100:click', '102:blur', '201:focus'],
      `${platform}: deferred blur/focus fires once after commit completes`,
    );

    // 2) Superseded focus inside layout flush (focus(3) then focus(1)) never emits stale 301:focus.
    events.length = 0;
    layoutEffect = () => {
      session.focus(3);
      session.focus(1);
    };
    session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, '');
    await Promise.resolve();
    assert.deepEqual(
      events,
      ['100:click', '202:blur', '101:focus'],
      `${platform}: superseded deferred focus skips stale intermediate target`,
    );

    // 3) Deferred blur inside layout flush fires blur once after commit completes.
    events.length = 0;
    layoutEffect = () => session.blur(1);
    session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, '');
    assert.deepEqual(events, ['100:click']);
    await Promise.resolve();
    assert.deepEqual(events, ['100:click', '102:blur'], `${platform}: deferred blur fires once after commit`);

    // 4) Unmounted target before microtask runs does not emit focus.
    events.length = 0;
    layoutEffect = () => {
      session.focus(3);
      session.applyBatch({ commands: [{ op: 'remove', id: 3 }] }, root, elementFn);
    };
    session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, '');
    await Promise.resolve();
    assert.deepEqual(events, ['100:click'], `${platform}: unmounted target before deferred microtask emits no focus`);
  }
});

test('checkbox and radio register HANDLER_PRESS by default, expose post-toggle checked during click, and revert on preventDefault', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const log = [];
  let preventClick = false;
  const elements = new Map();
  const elementFn = (id) => {
    let el = elements.get(id);
    if (!el) elements.set(id, (el = { id }));
    return el;
  };
  const root = {
    dispatchEvent(lid, ev) {
      log.push([lid, ev.type, ev.target.checked, ev.target.value, ev.checked]);
      if (preventClick && ev.type === 'click') ev.preventDefault();
    },
  };
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'create', id: 2, type: 'Custom', props: { customTypeId: 10, value: 'agree' } },
        { op: 'create', id: 3, type: 'Custom', props: { customTypeId: 11, name: 'plan', value: 'pro' } },
        { op: 'create', id: 4, type: 'View', props: { 'data-bake-label': true, htmlFor: 'terms' } },
        { op: 'create', id: 5, type: 'Custom', props: { customTypeId: 10, id: 'terms', value: 'yes' } },
        { op: 'insert', id: 1, parent: null },
        { op: 'insert', id: 2, parent: 1 },
        { op: 'insert', id: 3, parent: 1 },
        { op: 'insert', id: 4, parent: null },
        { op: 'insert', id: 5, parent: null },
        // Checkbox with ONLY onClick (no onChange), Radio with ONLY onClick, and Label target with click+input+change.
        { op: 'event', id: 2, type: 'click', listener: { id: 10 } },
        { op: 'event', id: 3, type: 'click', listener: { id: 20 } },
        { op: 'event', id: 5, type: 'click', listener: { id: 30 } },
        { op: 'event', id: 5, type: 'input', listener: { id: 31 } },
        { op: 'event', id: 5, type: 'change', listener: { id: 32 } },
      ],
    },
    root,
    elementFn,
  );

  // Even a checkbox with no click listener of its own (or before any event) gets HANDLER_PRESS so hosts route clicks.
  assert.notEqual(session.getHandle(2).handlers & HANDLER_PRESS, 0);
  assert.notEqual(session.getHandle(3).handlers & HANDLER_PRESS, 0);
  assert.notEqual(session.getHandle(5).handlers & HANDLER_PRESS, 0);

  // 1) Checkbox with ONLY onClick: sees toggled checked=true on click.
  const rc1 = session.dispatchFromNative(root, elementFn, null, session.keyForId(2), 'press', 1, { checked: true });
  assert.equal(rc1, 1);
  assert.deepEqual(log, [[10, 'click', true, 'agree', true]]);

  // 2) Radio with ONLY onClick: sees checked=true and preserves its option value.
  log.length = 0;
  const rc2 = session.dispatchFromNative(root, elementFn, null, session.keyForId(3), 'press', 1, { checked: true });
  assert.equal(rc2, 1);
  assert.deepEqual(log, [[20, 'click', true, 'pro', true]]);

  // 3) preventDefault() on checkbox click reverts target.checked and sets defaultPrevented flag bit 2.
  log.length = 0;
  preventClick = true;
  const rc3 = session.dispatchFromNative(root, elementFn, null, session.keyForId(2), 'press', 0, { checked: false });
  assert.equal(rc3, 3, 'handled (1) | defaultPrevented (2)');
  assert.equal(elementFn(2).checked, true, 'preventDefault reverts target.checked to pre-click state');
  assert.deepEqual(log, [[10, 'click', false, 'agree', false]]);

  // 4) Label tap forwards click -> input -> change in order with post-toggle checked on click,
  //    and respects preventDefault() on click (no input/change).
  log.length = 0;
  preventClick = true;
  session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'press', 0, '');
  assert.deepEqual(log, [[30, 'click', true, 'yes', true]]);
  assert.equal(elementFn(5).checked, false, 'prevented label-click keeps checkbox unchecked');

  log.length = 0;
  preventClick = false;
  session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'press', 0, '');
  assert.deepEqual(log, [
    [30, 'click', true, 'yes', true],
    [31, 'input', true, 'yes', true],
    [32, 'change', true, 'yes', true],
  ]);
});

test('switch/toggle input does not double-fire valuechange, uncontrolled checkables sync attrs & radio siblings, and controlled checkables restore', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const elements = new Map();
  const elementFn = (id) => {
    let el = elements.get(id);
    if (!el) elements.set(id, (el = { id }));
    return el;
  };
  const log = [];
  let onClickHook = null;
  const root = {
    dispatchEvent(lid, ev) {
      log.push([lid, ev.type, ev.target.checked, ev.checked]);
      onClickHook?.(lid, ev);
    },
  };
  const apply = (...commands) => session.applyBatch({ commands }, root, elementFn);

  apply(
    { op: 'create', id: 1, type: 'bake-switch', props: {} },
    { op: 'create', id: 3, type: 'Custom', props: { customTypeId: 10 } },
    { op: 'create', id: 4, type: 'Custom', props: { customTypeId: 10, checked: false } },
    {
      op: 'create',
      id: 5,
      type: 'Custom',
      props: { customTypeId: 11, name: 'tier', value: 'free', defaultChecked: true },
    },
    { op: 'create', id: 6, type: 'Custom', props: { customTypeId: 11, name: 'tier', value: 'pro' } },
    {
      op: 'create',
      id: 7,
      type: 'Custom',
      props: { customTypeId: 11, name: 'other', value: 'x', defaultChecked: true },
    },
    { op: 'create', id: 8, type: 'Custom', props: { customTypeId: 11, name: 'tier', value: 'ctl', checked: true } },
    ...[1, 3, 4, 5, 6, 7, 8].map((id) => ({ op: 'insert', id, parent: null })),
    { op: 'event', id: 1, type: 'click', listener: { id: 101 } },
    { op: 'event', id: 1, type: 'valuechange', listener: { id: 102 } },
    { op: 'event', id: 4, type: 'click', listener: { id: 401 } },
    { op: 'event', id: 4, type: 'change', listener: { id: 402 } },
  );

  // 1) bake-switch: press -> input -> change fires valuechange ONCE (not on input).
  session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 1, { checked: true });
  session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'input', 1, 'true');
  session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'change', 1, 'true');
  assert.deepEqual(log, [
    [101, 'click', true, true],
    [102, 'change', true, true],
  ]);

  log.length = 0;
  onClickHook = (lid, ev) => {
    if (lid === 101) ev.preventDefault();
  };
  const swPrevented = session.dispatchFromNative(root, elementFn, null, session.keyForId(1), 'press', 0, {
    checked: false,
  });
  onClickHook = null;
  assert.equal(swPrevented, 3);
  assert.equal(elementFn(1).checked, true, 'preventDefault reverts bake-switch target.checked');

  // 2) Uncontrolled checkbox syncs checked attr back to bake-core on change.
  session.dispatchFromNative(root, elementFn, null, session.keyForId(3), 'change', 1, 'true');
  assert.equal(session.getHandle(3).attrs.get('checked'), 'true');
  session.dispatchFromNative(root, elementFn, null, session.keyForId(3), 'change', 0, 'false');
  assert.equal(session.getHandle(3).attrs.get('checked'), undefined);

  // 3) Controlled checkbox whose onChange does NOT update props.checked snaps back after change.
  log.length = 0;
  session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'press', 1, { checked: true });
  session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'input', 1, 'true');
  session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'change', 1, 'true');
  assert.equal(elementFn(4).checked, false, 'controlled checkbox restores target.checked after change');
  assert.equal(session.getHandle(4).attrs.get('checked'), undefined);

  // 4) preventDefault() + synchronous controlled checked update during press keeps the new checked prop.
  onClickHook = (lid, ev) => {
    if (lid === 401) {
      ev.preventDefault();
      apply({ op: 'update', id: 4, props: { type: 'checkbox', checked: true } });
    }
  };
  const rcSync = session.dispatchFromNative(root, elementFn, null, session.keyForId(4), 'press', 1, { checked: true });
  onClickHook = null;
  assert.equal(rcSync, 3);
  assert.equal(elementFn(4).checked, true, 'synchronous controlled checked update wins over preventDefault revert');

  // 5) Uncontrolled named radio unchecks connected uncontrolled siblings in same group only.
  session.dispatchFromNative(root, elementFn, null, session.keyForId(6), 'change', 1, 'true');
  assert.equal(session.getHandle(6).attrs.get('checked'), 'true');
  assert.equal(elementFn(5).checked, false, 'uncontrolled sibling radio in same name group is unchecked');
  assert.equal(session.getHandle(5).attrs.get('checked'), undefined);
  assert.equal(session.getHandle(7).attrs.get('defaultChecked'), 'true', 'radio in different group stays untouched');
  assert.equal(session.getHandle(8).attrs.get('checked'), 'true', 'controlled sibling radio stays untouched');
});

test('signal-driver forwards lowercase HTML tabindex identically to React tabIndex', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, elementFn);

  apply(
    { op: 'create', id: 1, type: 'View', props: { role: 'radio', tabindex: '0' } },
    { op: 'insert', id: 1, parent: null },
    { op: 'create', id: 2, type: 'View', props: { role: 'radio', tabIndex: 0 } },
    { op: 'insert', id: 2, parent: null },
  );

  assert.equal(session.getHandle(1).attrs.get('tabindex'), '0', 'initial lowercase tabindex forwards to native attr');
  assert.equal(session.getHandle(2).attrs.get('tabIndex'), '0', 'initial React tabIndex forwards to native attr');

  apply(
    { op: 'update', id: 1, props: { role: 'radio', tabindex: '-1' } },
    { op: 'update', id: 2, props: { role: 'radio', tabIndex: -1 } },
  );

  assert.equal(session.getHandle(1).attrs.get('tabindex'), '-1', 'updated lowercase tabindex forwards to native attr');
  assert.equal(session.getHandle(2).attrs.get('tabIndex'), '-1', 'updated React tabIndex forwards to native attr');

  apply({ op: 'update', id: 1, props: { role: 'radio' } }, { op: 'update', id: 2, props: { role: 'radio' } });

  assert.equal(session.getHandle(1).attrs.get('tabindex'), undefined, 'removed lowercase tabindex clears native attr');
  assert.equal(session.getHandle(2).attrs.get('tabIndex'), undefined, 'removed React tabIndex clears native attr');
});

test('encodePropsStyles encodes inline currentColor (case-insensitive) across all color properties and CSS strings', () => {
  const autoEntry = { value: 0, unit: UNIT_AUTO };
  const all = encodePropsStyles({
    style: {
      backgroundColor: 'currentColor',
      borderColor: 'currentcolor',
      borderTopColor: 'CURRENTCOLOR',
      borderRightColor: '  CurrentColor  ',
      borderBottomColor: 'currentColor',
      borderLeftColor: 'currentColor',
      outlineColor: 'currentColor',
      shadowColor: 'currentColor',
      color: 'currentColor',
    },
    lineColor: 'currentColor',
  });
  for (const k of [
    'backgroundColor',
    'borderColor',
    'borderTopColor',
    'borderRightColor',
    'borderBottomColor',
    'borderLeftColor',
    'outlineColor',
    'shadowColor',
    'color',
    'lineColor',
  ]) {
    assert.deepEqual(all.get(STYLE_KEY[k]), autoEntry, `expected ${k}: currentColor -> UNIT_AUTO`);
  }

  // `background` shorthand and inline CSS strings
  const fromBg = encodePropsStyles({ style: { background: 'CURRENTCOLOR' } });
  assert.deepEqual(fromBg.get(STYLE_KEY.backgroundColor), autoEntry);
  assert.equal(encodeExtraInlineCss({ background: 'CURRENTCOLOR' }), '');

  const fromStr = encodePropsStyles({
    style: 'color: #e11d48; background-color: currentColor; border-color: currentcolor',
  });
  assert.deepEqual(fromStr.get(STYLE_KEY.color), { value: 0xffe11d48, unit: UNIT_POINT });
  assert.deepEqual(fromStr.get(STYLE_KEY.backgroundColor), autoEntry);
  assert.deepEqual(fromStr.get(STYLE_KEY.borderColor), autoEntry);

  // `!important` is refused where styles are checked. A release bundle routes it through extraCss.
  const importantStyle = { backgroundColor: 'currentColor !important' };
  assert.throws(() => encodePropsStyles({ style: importantStyle }), /Put the declaration into a class/);
  assert.equal(encodePropsStyles({ style: importantStyle }, { checked: false }).has(STYLE_KEY.backgroundColor), false);
  assert.equal(encodeExtraInlineCss(importantStyle), 'background-color:currentColor !important;');

  // Non-color CSS strings on color props bypass STYLE_KEY and route to extraCss so bake-css decides validity;
  // non-string / blank / non-finite color values fail closed immediately in dev and are ignored in prod.
  const unparsedStrMeta = { mayHaveExtra: false, checked: true };
  const unparsedStr = encodePropsStyles(
    { style: { backgroundColor: 'currentColor2', borderColor: 'not-a-color', opacity: 0.5 } },
    unparsedStrMeta,
  );
  assert.equal(unparsedStr.has(STYLE_KEY.backgroundColor), false);
  assert.equal(unparsedStr.has(STYLE_KEY.borderColor), false);
  assert.deepEqual(unparsedStr.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
  assert.equal(unparsedStrMeta.mayHaveExtra, true);
  assert.equal(
    encodeExtraInlineCss({ backgroundColor: 'currentColor2', borderColor: 'not-a-color', opacity: 0.5 }),
    'background-color:currentColor2;border-color:not-a-color;',
  );

  assert.throws(
    () => encodePropsStyles({ style: { backgroundColor: Number.NaN } }, { checked: true }),
    /backgroundColor/,
  );
  assert.throws(() => encodePropsStyles({ style: { borderColor: '' } }, { checked: true }), /borderColor/);
  const invalid = encodePropsStyles(
    { style: { backgroundColor: Number.NaN, borderColor: '', opacity: 0.5 } },
    { checked: false },
  );
  assert.equal(invalid.has(STYLE_KEY.backgroundColor), false);
  assert.equal(invalid.has(STYLE_KEY.borderColor), false);
  assert.deepEqual(invalid.get(STYLE_KEY.opacity), { value: 0.5, unit: UNIT_POINT });
});

test('signal-driver updates inline backgroundColor between concrete color and currentColor', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, elementFn);

  apply(
    { op: 'create', id: 1, type: 'View', props: { style: { backgroundColor: 'currentColor' } } },
    { op: 'insert', id: 1, parent: null },
  );
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.backgroundColor), { value: 0, unit: UNIT_AUTO });

  apply({ op: 'update', id: 1, props: { style: { backgroundColor: '#2563eb' } } });
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.backgroundColor), { value: 0xff2563eb, unit: UNIT_POINT });

  apply({ op: 'update', id: 1, props: { style: 'background-color: CURRENTCOLOR' } });
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.backgroundColor), { value: 0, unit: UNIT_AUTO });
});

test('encodePropsStyles encodes unitless inline lineHeight as UNIT_FR, normal as UNIT_AUTO, and lengths with their units', () => {
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: 1.5 } }).get(STYLE_KEY.lineHeight), {
    value: 1.5,
    unit: UNIT_FR,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: '1.5' } }).get(STYLE_KEY.lineHeight), {
    value: 1.5,
    unit: UNIT_FR,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: 0 } }).get(STYLE_KEY.lineHeight), {
    value: 0,
    unit: UNIT_FR,
  });
  assert.deepEqual(encodePropsStyles({ style: 'font-size: 16px; line-height: 1.5' }).get(STYLE_KEY.lineHeight), {
    value: 1.5,
    unit: UNIT_FR,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: 'normal' } }).get(STYLE_KEY.lineHeight), {
    value: 0,
    unit: UNIT_AUTO,
  });
  assert.deepEqual(encodePropsStyles({ style: 'line-height: NORMAL' }).get(STYLE_KEY.lineHeight), {
    value: 0,
    unit: UNIT_AUTO,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: '24px' } }).get(STYLE_KEY.lineHeight), {
    value: 24,
    unit: UNIT_POINT,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: '150%' } }).get(STYLE_KEY.lineHeight), {
    value: 150,
    unit: UNIT_PERCENT,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: '1.5em' } }).get(STYLE_KEY.lineHeight), {
    value: 1.5,
    unit: UNIT_EM,
  });
  assert.deepEqual(encodePropsStyles({ style: { lineHeight: '1.5rem' } }).get(STYLE_KEY.lineHeight), {
    value: 1.5,
    unit: UNIT_REM,
  });

  for (const raw of ['var(--lh)', 'calc(1.25 / 0.875)', '1.5 !important']) {
    const s = { lineHeight: raw };
    const checked = !raw.includes('!important');
    assert.equal(encodePropsStyles({ style: s }, { checked }).has(STYLE_KEY.lineHeight), false);
    assert.equal(encodeExtraInlineCss(s), `line-height:${raw};`);
  }

  // Negative numeric lineHeight fails directly in JS; unencoded CSS strings route to extraCss so bake-css validates them
  assert.throws(() => encodePropsStyles({ style: { lineHeight: -1 } }, { checked: true }), /lineHeight/);
  assert.equal(encodePropsStyles({ style: { lineHeight: -1 } }, { checked: false }).has(STYLE_KEY.lineHeight), false);
  for (const raw of ['-1.5', '-10px', 'auto', '12pt']) {
    const s = { lineHeight: raw };
    assert.equal(encodePropsStyles({ style: s }, { checked: false }).has(STYLE_KEY.lineHeight), false);
    assert.equal(encodeExtraInlineCss(s), `line-height:${raw};`);
  }
});

test('signal-driver updates inline lineHeight across unitless multiplier, explicit px, and normal', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const root = { dispatchEvent() {} };
  const elementFn = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, elementFn);

  apply(
    { op: 'create', id: 1, type: 'Text', props: { style: { fontSize: 16, lineHeight: 1.5 } } },
    { op: 'insert', id: 1, parent: null },
  );
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.lineHeight), { value: 1.5, unit: UNIT_FR });

  apply({ op: 'update', id: 1, props: { style: { fontSize: 16, lineHeight: '24px' } } });
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.lineHeight), { value: 24, unit: UNIT_POINT });

  apply({ op: 'update', id: 1, props: { style: { fontSize: 16, lineHeight: 'normal' } } });
  assert.deepEqual(session.getHandle(1).styles.get(STYLE_KEY.lineHeight), { value: 0, unit: UNIT_AUTO });
});

test('parentlayout prefers untransformed bn.layoutFrame and deduplicates independently from layout', async () => {
  const bn = createMockHost();
  let painted = { x: 53, y: 41, width: 180, height: 72 };
  let frame = { x: 10, y: 8, width: 60, height: 24 };
  bn.rect = () => painted;
  bn.layoutFrame = () => frame;
  const session = createSignalSession(bn);
  const layoutEvents: any[] = [];
  const parentEvents: any[] = [];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      if (lid === 1) layoutEvents.push(ev.nativeEvent.layout);
      if (lid === 2) parentEvents.push({ x: ev.x, y: ev.y, width: ev.width, height: ev.height });
    },
  };
  const elementFn = (id: number) => ({ id });

  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'View', props: {} },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'layout', listener: { id: 1 } },
        { op: 'event', id: 1, type: 'parentlayout', listener: { id: 2 } },
      ],
    },
    root,
    elementFn,
  );
  await Promise.resolve();

  assert.deepEqual(layoutEvents, [{ x: 53, y: 41, width: 180, height: 72 }]);
  assert.deepEqual(parentEvents, [{ x: 10, y: 8, width: 60, height: 24 }]);

  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 20));
  await nextFrame();
  // Transform change updates painted rect only; parentlayout does not re-fire.
  painted = { x: 70, y: 50, width: 180, height: 72 };
  session.applyBatch({ commands: [] }, root, elementFn);
  await Promise.resolve();
  assert.equal(layoutEvents.length, 2);
  assert.equal(parentEvents.length, 1);

  await nextFrame();
  // Layout frame change fires parentlayout without refiring layout.
  frame = { x: 14, y: 8, width: 60, height: 24 };
  session.applyBatch({ commands: [] }, root, elementFn);
  await Promise.resolve();
  assert.equal(layoutEvents.length, 2);
  assert.equal(parentEvents.length, 2);
  assert.deepEqual(parentEvents[1], { x: 14, y: 8, width: 60, height: 24 });
});

function eventHost() {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  onTestFinished(() => session.dispose());
  const calls = [];
  const elements = new Map();
  const element = (id) => elements.get(id);
  const listeners = [];
  const root = { dispatchEvent: (id, event) => calls.push({ id: listeners[id - 1], event }) };
  function mount(id, events, type = 'View', props = {}, parent = null) {
    elements.set(id, { id });
    session.applyBatch(
      {
        commands: [
          { op: 'create', id, type, props },
          { op: 'insert', id, parent },
          ...events.map((type) => ({ op: 'event', id, type, listener: { id: listeners.push(id + ':' + type) } })),
        ],
      },
      root,
      element,
    );
    return session.getHandle(id);
  }
  function send(id, type, payload = 0, extra = '') {
    return session.dispatchFromNative(
      root,
      element,
      null,
      id ? bn.key(session.getHandle(id)) : 0,
      type,
      payload,
      extra,
    );
  }
  return { bn, session, mount, send, calls, element };
}

test('each event requests its exact native handler bits', () => {
  const { mount } = eventHost();
  let id = 0;
  for (const [mask, names] of [
    [HANDLER_PRESS, 'click press dblclick itempress'],
    [HANDLER_SCROLL, 'scroll scrollbegindrag scrollenddrag momentumscrollend bind unbind'],
    [HANDLER_CHANGE, 'change isonchange valuechange selectionchange tabselect'],
    [HANDLER_INPUT, 'input textchange'],
    [HANDLER_INPUT | HANDLER_KEY, 'beforeinput compositionstart compositionupdate compositionend'],
    [HANDLER_FOCUS, 'focus focusin'],
    [HANDLER_BLUR, 'blur focusout'],
    [HANDLER_KEY, 'keydown keyup'],
    [
      HANDLER_POINTER,
      'pointerdown pointermove pointerup pointercancel pointerenter pointerleave pointerover pointerout',
    ],
    [HANDLER_PRESS_STATE, 'pressin pressout'],
    [HANDLER_WHEEL, 'wheel'],
    [HANDLER_SUBMIT, 'submit'],
    [HANDLER_LAYOUT, 'layout'],
    [HANDLER_PARENT_LAYOUT, 'parentlayout'],
    [HANDLER_LAYOUT | HANDLER_PARENT_LAYOUT, 'layout,parentlayout'],
    [HANDLER_LOAD, 'load loadedmetadata play pause timeupdate ended error'],
    [HANDLER_ANIMATION, 'animationend'],
    [HANDLER_TRANSITION, 'transitionend'],
    [HANDLER_DISMISS, 'close cancel dismiss toggle requestclose'],
  ] as const) {
    for (const name of names.split(' ')) assert.equal(mount(++id, name.split(',')).handlers, mask, name);
  }
});

test('addEventListener refuses parentlayout, which no ref listener would hear', () => {
  const { session, mount } = eventHost();
  mount(1, []);
  assert.throws(() => session.registerRefListener(1, 'parentlayout', () => {}), /E_UNSUPPORTED/);
});

test('ref listeners add and remove captured key and click bits independently', () => {
  const { session, mount } = eventHost();
  const node = mount(1, []);
  const fn = () => {};
  session.registerRefListener(1, 'click', fn);
  session.registerRefListener(1, 'keydowncapture', fn);
  assert.equal(node.handlers, HANDLER_PRESS | HANDLER_KEY);
  session.unregisterRefListener(1, 'click', fn);
  assert.equal(node.handlers, HANDLER_KEY);
  session.unregisterRefListener(1, 'keydowncapture', fn);
  assert.equal(node.handlers, 0);
});

test('node dismiss reaches both Modal listeners but closes a sheet before its close event', () => {
  const { bn, mount, send, calls, session } = eventHost();
  const listeners = ['requestclose', 'close'];
  const modal = mount(1, listeners, 'bake-modal', { visible: true, open: true });
  send(1, 'dismiss');
  assert.deepEqual(
    calls.splice(0).map((c) => c.id),
    ['1:requestclose', '1:close'],
  );
  assert.equal(modal.modalOpen, true);
  const sheet = mount(2, listeners, 'bake-modal', { role: 'dialog', open: true });
  assert.equal(sheet.attrs.has('open'), true);
  send(2, 'dismiss');
  assert.deepEqual(
    calls.map((c) => [c.id, c.event.type]),
    [['2:close', 'close']],
  );
  assert.equal(sheet.attrs.has('open'), false);
  assert.equal(session.nodes.get(2).attrs.has('open'), false);
  assert.equal(bn._stats.hideOverlayCalls, 0);
});

test('resize at key zero flushes layout listeners immediately', () => {
  const { bn, mount, send, calls } = eventHost();
  mount(1, ['layout']);
  bn.rect = () => ({ width: 42, height: 11 });
  send(0, 'resize');
  assert.deepEqual(
    calls.map((c) => c.event.width),
    [42],
  );
});

test('child scroll stays at its target and updates both offsets on the event and the element', () => {
  const { mount, send, calls } = eventHost();
  mount(1, ['scroll']);
  mount(2, ['scroll'], 'bake-scroll', {}, 1);
  send(2, 'scroll', 7, { x: 12, y: 88 });
  assert.deepEqual(
    calls.map((c) => c.id),
    ['2:scroll'],
  );
  const { event } = calls[0];
  assert.deepEqual(
    [event.scrollLeft, event.scrollTop, event.target.scrollLeft, event.target.scrollTop],
    [12, 88, 12, 88],
  );
});

test('plain key strings use the native key code or the legacy fallback', () => {
  const { mount, send, calls } = eventHost();
  mount(1, ['keydown']);
  for (const [key, code] of Object.entries({ Escape: 27, Tab: 9, Backspace: 8, Enter: 13, A: 65, ArrowUp: 38 })) {
    send(1, 'keydown', key === 'ArrowUp' ? 38 : 0, key);
    const { event } = calls.shift();
    assert.deepEqual([event.key, event.code, event.keyCode, event.which], [key, key, code, code]);
  }
});

test('a false checkbox string overrides a nonzero numeric change', () => {
  const { mount, send, calls } = eventHost();
  mount(1, ['change'], 'Custom', { customTypeId: 10, defaultChecked: true });
  send(1, 'change', 1, 'false');
  const { event } = calls[0];
  assert.equal(event.checked, false);
  assert.equal(event.target.checked, false);
});

test('a noncancelable beforeinput keeps its real target and ignores preventDefault', () => {
  const { mount, send, calls, element } = eventHost();
  mount(1, ['beforeinput'], 'TextInput');
  send(1, 'beforeinput', 0, { cancelable: false, target: { id: 42 } });
  const { event } = calls[0];
  assert.equal(event.target, element(1));
  assert.equal(event.cancelable, false);
  event.preventDefault();
  assert.equal(event.defaultPrevented, false);
});

test('object and JSON animation and transition payloads preserve names and elapsed seconds', () => {
  const { mount, send, calls } = eventHost();
  mount(1, ['animationend', 'transitionend']);
  for (const json of [false, true]) {
    for (const [type, key, value] of [
      ['animationend', 'animationName', 'fade'],
      ['transitionend', 'propertyName', 'opacity'],
    ]) {
      const extra = { [key]: value, elapsedTime: 0.25 };
      send(1, type, 900, json ? JSON.stringify(extra) : extra);
      const { event } = calls.shift();
      assert.deepEqual([event[key], event.elapsedTime], [value, 0.25]);
    }
  }
});

test('visibility alone keeps bind-only recycling and reports the data indices', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  const events = [];
  const root = { dispatchEvent: (id, event) => events.push([id, event.indices]) };
  const element = (id) => ({ id });
  session.applyBatch(
    {
      commands: [
        { op: 'create', id: 1, type: 'bake-list', props: { listFlags: 1 << 11 } },
        { op: 'insert', id: 1, parent: null },
        { op: 'event', id: 1, type: 'bind', listener: { id: 7 } },
        { op: 'event', id: 1, type: 'visibleitemschange', listener: { id: 8 } },
      ],
    },
    root,
    element,
  );
  const list = bn.root().children[0];
  assert.equal(list.handlers, HANDLER_SCROLL | HANDLER_LIST_BIND_ONLY);
  session.dispatchFromNative(root, element, null, bn.key(list), 'visibleitemschange', 0, '{"indices":[1,4]}');
  assert.deepEqual(events, [[8, [1, 4]]]);
});

// The page of the test below, for each renderer. `act` is what the app does in a listener.
async function refusingPage(renderer: string) {
  if (renderer === 'React') {
    const { createElement: h, useState } = await import('react');
    const { reactRenderer } = await import('../../../react/src/native-reconciler.js');
    const App = ({ act }: any) => {
      const [page, set] = useState({ text: 'a', on: false, shown: true });
      const listen = (event: any) => act(event, (next: object) => set({ ...page, ...next }));
      return h(
        'bake-container',
        { onKeyDown: listen, onKeyUp: listen },
        page.shown && h('bake-textinput', { value: page.text, onInput: listen, onCompositionEnd: listen }),
        page.shown && h('bake-custom', { customTypeId: 10, checked: page.on, onChange: listen }),
      );
    };
    return { adapter: reactRenderer, App };
  }
  const { compileNative } = await import('../../../octane/test/native-templates.ts');
  const { octaneRenderer } = await import('../../../octane/src/octane-renderer.js');
  const { code } = compileNative(
    `import { useState } from 'octane';
    export function App({ act }) @{
      const [page, set] = useState({ text: 'a', on: false, shown: true });
      const listen = (event) => act(event, (next) => set({ ...page, ...next }));
      <bake-container onKeyDown={listen} onKeyUp={listen}>
        @if (page.shown) {
          <>
            <bake-textinput value={page.text} onInput={listen} onCompositionEnd={listen} />
            <bake-custom customTypeId={10} checked={page.on} onChange={listen} />
          </>
        }
      </bake-container>
    }`,
    'refusing-page.tsrx',
  );
  const native = createRequire(new URL('../../../octane/package.json', import.meta.url)).resolve(
    'octane/universal/native',
  );
  const linked = code.replace(
    /(from|import) ["'](?:octane|bake:renderer)["']/g,
    `$1 ${JSON.stringify(pathToFileURL(native).href)}`,
  );
  return { adapter: octaneRenderer, App: (await import('data:text/javascript,' + encodeURIComponent(linked))).App };
}

// What `JsiBridge::dispatchEvent` of iOS and Android does: microtasks run when the dispatch returns, not when it throws.
function bridgeMicrotasks() {
  const { queueMicrotask } = globalThis;
  const jobs: (() => void)[] = [];
  globalThis.queueMicrotask = (job) => void jobs.push(job);
  onTestFinished(() => void (globalThis.queueMicrotask = queueMicrotask));
  const drain = () => {
    while (jobs.length) jobs.shift()!();
  };
  return {
    drain,
    dispatch(event: () => number) {
      event();
      drain();
    },
  };
}

test.each(['React', 'Octane'])(
  '%s: a listener that throws leaves the same page and host as one that returns',
  async (renderer) => {
    const { adapter, App } = await refusingPage(renderer);
    const microtasks = bridgeMicrotasks();
    const run = (throws: boolean) => {
      const bn: any = createMockHost();
      const session: any = createSignalSession(bn);
      const elements = new Map();
      const element = (id: number) => {
        if (!elements.has(id)) elements.set(id, { id });
        return elements.get(id);
      };
      const root: any = adapter.createRoot({
        id: 'native',
        signal: session,
        events: {
          classify: (name: string) =>
            name.startsWith('on') ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
        },
        updates: { classify: () => 'update' },
        getPublicInstance: (_: unknown, id: number) => element(id),
        hasPublicInstance: (id: number) => elements.has(id),
        prepareBatch: (_: unknown, batch: any) => ({
          apply: () => session.applyBatch(batch, root, element),
          abort() {},
        }),
      });
      session.setHostContext(root, element);
      const error = new Error('the listener failed');
      let action: (event: any, set: (next: object) => void) => void = () => {};
      const act = (event: any, set: (next: object) => void) => {
        action(event, set);
        if (throws) throw error;
      };
      root.render(App, { act });
      microtasks.drain();
      const [field, checkbox] = bn.root().children[0].children;
      // What the native controls show: the input of the user, until a commit brings another value.
      const shown: Record<string, unknown> = { field: 'a', checkbox: false };
      const written: Record<string, unknown> = {};
      const calls: string[] = [];
      for (const name of Object.keys(bn)) {
        if (typeof bn[name] !== 'function' || name === 'root' || name === 'key') continue;
        const call = bn[name];
        bn[name] = (...args: any[]) => {
          calls.push(name);
          if (name === 'attr' && args[1] === 'value') written.field = args[2];
          if (name === 'attr' && args[1] === 'checked') written.checkbox = args[2] === 'true';
          if (name === 'customPayload') written.field = JSON.parse(args[1]).value ?? written.field;
          if (name === 'commit') Object.assign(shown, written);
          return call(...args);
        };
      }
      const keys = { field: bn.key(field), checkbox: bn.key(checkbox), page: bn.key(bn.root().children[0]) };
      const rows: unknown[] = [];
      const send = (
        row: string,
        to: keyof typeof keys,
        type: string,
        input: any,
        extra: unknown,
        does: typeof action,
      ) => {
        action = does;
        calls.length = 0;
        delete written[to];
        if (type === 'input' || type === 'change') shown[to] = input;
        const dispatch = () =>
          session.dispatchFromNative(root, element, null, keys[to], type, Number(input) || 0, extra);
        if (throws) assert.throws(dispatch, (thrown) => thrown === error, `${row}: the error arrives unchanged`);
        else microtasks.dispatch(dispatch);
        rows.push([row, shown.field, shown.checkbox, calls.join(' ')]);
      };
      const refuse = () => {};
      const composing = { inputType: 'insertCompositionText', data: '한', isComposing: true, value: 'ab한' };
      send('refused text', 'field', 'input', 'ab', 'ab', refuse);
      send('refused check', 'checkbox', 'change', true, 'true', refuse);
      send('accepted text', 'field', 'input', 'ab', 'ab', (event, set) => set({ text: event.target.value }));
      send('accepted check', 'checkbox', 'change', true, 'true', (event, set) =>
        set({ text: 'ab', on: event.target.checked }),
      );
      send('refused uncheck', 'checkbox', 'change', false, 'false', refuse);
      send('refused text in a composition', 'field', 'input', 'ab한', JSON.stringify(composing), refuse);
      send('end of that composition', 'field', 'compositionend', '', '한', refuse);
      send('keydown', 'page', 'keydown', 65, { key: 'a' }, refuse);
      send('keyup', 'page', 'keyup', 65, { key: 'a' }, refuse);
      send('removed by the listener', 'field', 'input', 'abc', 'abc', (_, set) => set({ shown: false }));
      session.dispose();
      return rows;
    };
    const returned = run(false);
    assert.deepEqual(
      returned.map((row: any) => row.slice(0, 3)),
      [
        ['refused text', 'a', false],
        ['refused check', 'a', false],
        ['accepted text', 'ab', false],
        ['accepted check', 'ab', true],
        ['refused uncheck', 'ab', true],
        ['refused text in a composition', 'ab한', true],
        ['end of that composition', 'ab', true],
        ['keydown', 'ab', true],
        ['keyup', 'ab', true],
        ['removed by the listener', 'abc', true],
      ],
    );
    assert.deepEqual(run(true), returned);
  },
);

// A controlled checkbox (id 1) in a container (id 2), without a renderer.
function controlledCheckbox(listener: (id: number, event: any) => void) {
  const microtasks = bridgeMicrotasks();
  const bn: any = createMockHost();
  const session: any = createSignalSession(bn);
  const elements = [{ id: 0 }, { id: 1 }, { id: 2 }];
  const element = (id: number) => elements[id];
  const root: any = { dispatchEvent: listener };
  const commands = [
    { op: 'create', id: 2, type: 'bake-container', props: {} },
    { op: 'create', id: 1, type: 'bake-custom', props: { customTypeId: 10, checked: false } },
    { op: 'insert', id: 1, parent: 2 },
    { op: 'insert', id: 2, parent: null },
    { op: 'event', id: 1, type: 'change', listener: { id: 1 } },
    { op: 'event', id: 2, type: 'keydown', listener: { id: 2 } },
  ];
  session.applyBatch({ commands }, root, element);
  microtasks.drain();
  const [container] = bn.root().children;
  const keys = [0, bn.key(container.children[0]), bn.key(container)];
  const calls: string[] = [];
  for (const name of ['attr', 'commit']) {
    const call = bn[name];
    bn[name] = (...args: any[]) => {
      calls.push(name);
      return call(...args);
    };
  }
  onTestFinished(() => session.dispose());
  const send = (id: number, type: string) => session.dispatchFromNative(root, element, null, keys[id], type, 1, 'true');
  const update = (props: object) => session.applyBatch({ commands: [{ op: 'update', id: 1, props }] }, root, element);
  return { bn, session, calls, send, update, microtasks, scope: root };
}

test.each(['attr', 'commit'])('the error of a listener wins over one of %s after it', (failing) => {
  let throws = true;
  const page = controlledCheckbox(() => {
    if (throws) throw new Error('listener');
  });
  const logged: unknown[] = [];
  const { error } = console;
  console.error = (...args) => void logged.push(...args);
  onTestFinished(() => void (console.error = error));
  const works = page.bn[failing];
  page.bn[failing] = () => {
    throw new Error(failing);
  };
  assert.throws(() => page.send(1, 'change'), { message: 'listener' });
  assert.deepEqual(
    logged.map((e: any) => e.message),
    [failing],
    'the other error is not lost',
  );
  // Without an error of a listener, that one reaches the app as before.
  throws = false;
  assert.throws(() => page.microtasks.dispatch(() => page.send(1, 'change')), { message: failing });
  // The next event works again.
  page.bn[failing] = works;
  page.calls.length = 0;
  page.microtasks.dispatch(() => page.send(1, 'change'));
  assert.deepEqual(page.calls, ['attr', 'commit']);
});

test.each([false, true])(
  'an event in a listener throws, the outer one too: %s. One commit, at the end',
  (outerThrows) => {
    const seen: string[][] = [];
    const page = controlledCheckbox((id) => {
      if (id === 1) throw new Error('inner');
      assert.throws(() => page.send(1, 'change'), { message: 'inner' });
      seen.push([...page.calls]);
      if (outerThrows) throw new Error('outer');
    });
    if (outerThrows) assert.throws(() => page.send(2, 'keydown'), { message: 'outer' });
    else page.microtasks.dispatch(() => page.send(2, 'keydown'));
    assert.deepEqual(seen, [['attr']], 'no commit in the middle of the outer listener');
    assert.deepEqual(page.calls, ['attr', 'commit']);
  },
);

test('a listener that throws in a running commit starts no second one inside it', () => {
  const page = controlledCheckbox(() => {
    page.session.scheduleDirectCommit();
    throw new Error('listener');
  });
  const { commit } = page.bn;
  let running = false;
  page.bn.commit = () => {
    assert.equal(running, false, 'no commit in a commit');
    running = true;
    if (page.calls.length === 0) assert.throws(() => page.send(2, 'keydown'), { message: 'listener' });
    running = false;
    return commit();
  };
  page.session.commitDirect();
  assert.deepEqual(page.calls, ['commit']);
  page.microtasks.drain();
  assert.deepEqual(page.calls, ['commit', 'commit'], 'its own change follows');
});

test.each(['commit', 'attr'])(
  'a listener that throws after another commit inside a running %s starts none',
  (running) => {
    let events = 0;
    const page = controlledCheckbox(() => {
      if (events++ === 0) return page.update({ checked: false });
      page.session.scheduleDirectCommit();
      throw new Error('listener');
    });
    const call = page.bn[running];
    page.bn[running] = (...args: any[]) => {
      if (events === 0) {
        page.send(2, 'keydown');
        const before = page.calls.length;
        assert.throws(() => page.send(2, 'keydown'), { message: 'listener' });
        assert.equal(page.calls.length, before, 'no commit in the running one');
      }
      return call(...args);
    };
    page.update({ checked: true });
    page.microtasks.drain();
  },
);

test('a listener that throws while a batch is written commits no half of it', () => {
  const page = controlledCheckbox(() => {
    throw new Error('listener');
  });
  const { attr } = page.bn;
  page.bn.attr = (...args: any[]) => {
    assert.throws(() => page.send(2, 'keydown'), { message: 'listener' });
    return attr(...args);
  };
  page.session.scheduleDirectCommit();
  page.update({ checked: true });
  page.microtasks.drain();
  assert.deepEqual(page.calls, ['attr', 'commit']);
});

// A checkbox or radio button in a container, and its label, for each renderer. `act` is what the app does in a listener.
async function checkablePage(renderer: string) {
  if (renderer === 'React') {
    const { createElement: h, Fragment } = await import('react');
    const { reactRenderer } = await import('../../../react/src/native-reconciler.js');
    const App = ({ act, kind, state }: any) => {
      const on = (at: string) => (event: any) => act(at, event);
      const listeners = { onClick: on('box'), onInput: on('box'), onChange: on('box'), onKeyDown: on('box') };
      return h(
        Fragment,
        null,
        h(
          'bake-container',
          { onClick: on('parent') },
          h('bake-custom', { id: 'c', customTypeId: kind, ...state, ...listeners }),
        ),
        h('bake-container', { 'data-bake-label': true, htmlFor: 'c', onClick: on('label') }),
      );
    };
    return { adapter: reactRenderer, App };
  }
  return octanePage(
    `export function App({ act, kind, state }) @{
      const on = (at) => (event) => act(at, event);
      <>
        <bake-container onClick={on('parent')}>
          <bake-custom id="c" customTypeId={kind} {...state} onClick={on('box')} onInput={on('box')} onChange={on('box')} onKeyDown={on('box')} />
        </bake-container>
        <bake-container data-bake-label={true} htmlFor="c" onClick={on('label')} />
      </>
    }`,
  );
}

const OCTANE_NATIVE = pathToFileURL(
  createRequire(new URL('../../../octane/package.json', import.meta.url)).resolve('octane/universal/native'),
).href;

/** `App` of this source, as the build makes it. */
async function octanePage(source: string) {
  const { compileNative } = await import('../../../octane/test/native-templates.ts');
  const { octaneRenderer } = await import('../../../octane/src/octane-renderer.js');
  const { code } = compileNative(source, 'page.tsrx');
  const linked = code.replace(/(from|import) ["'](?:octane|bake:renderer)["']/g, `$1 ${JSON.stringify(OCTANE_NATIVE)}`);
  return { adapter: octaneRenderer, App: (await import('data:text/javascript,' + encodeURIComponent(linked))).App };
}

const CHECKBOX = 10;
const RADIO = 11;
type Act = (at: string, event: any) => void;

/** A root of the renderer on a session of the mock host. */
function rendererPage(adapter: any) {
  const bn: any = createMockHost();
  const session: any = createSignalSession(bn);
  const elements = new Map();
  const element = (id: number) => elements.get(id) ?? (elements.set(id, { id }), elements.get(id));
  const root: any = adapter.createRoot({
    id: 'native',
    signal: session,
    events: {
      classify: (name: string) =>
        /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
    },
    updates: { classify: () => 'update' },
    getPublicInstance: (_: unknown, id: number) => element(id),
    hasPublicInstance: (id: number) => elements.has(id),
    prepareBatch: (_: unknown, batch: any) => ({ apply: () => session.applyBatch(batch, root, element), abort() {} }),
  });
  session.setHostContext(root, element, adapter.isInactiveListenerError);
  onTestFinished(() => session.dispose());
  return { bn, session, element, root };
}

/** The page on a host that presses as iOS, Android, macOS and Windows do, with `__bnDispatch` between the two. */
function pressHost({ adapter, App }: any, microtasks: any, kind: number, controlled: boolean) {
  const { bn, session, element, root } = rendererPage(adapter);
  let action: Act = () => {};
  const heard: string[] = [];
  let box: any;
  const act: Act = (at, event) => {
    if (at === 'box') box = event.currentTarget;
    heard.push(at === 'box' ? event.type : at);
    if (event.type === 'click' || event.type === 'keydown') action(at, event);
  };
  root.render(App, { act, kind, state: controlled ? { checked: false } : {} });
  microtasks.drain();
  const [container, label] = bn.root().children;
  const keys: Record<string, number> = { box: bn.key(container.children[0]), label: bn.key(label) };
  let shown = false;
  let written: boolean | undefined;
  const toCore: string[] = [];
  for (const name of Object.keys(bn)) {
    if (typeof bn[name] !== 'function' || name === 'root' || name === 'key') continue;
    const call = bn[name];
    bn[name] = (...args: any[]) => {
      toCore.push(name);
      if (name === 'attr' && args[1] === 'checked') written = args[2] === 'true';
      if (name === 'commit' && written !== undefined) [shown, written] = [written, undefined];
      return call(...args);
    };
  }
  const logged: string[] = [];
  const dispatch = createHostDispatch(session, root, element, null);
  let toPage = 0;
  const send = (to: string, type: string, payload: number, extra: unknown) => {
    toPage++;
    const { error } = console;
    console.error = (...args) => void logged.push(args.join(' '));
    try {
      const answer = dispatch(keys[to], type, payload, extra);
      microtasks.drain();
      return answer;
    } catch {
      return 0; // `bake_jsi_dispatch_event`
    } finally {
      console.error = error;
    }
  };
  return (at: string, does: Act) => {
    action = does;
    heard.length = toCore.length = logged.length = toPage = 0;
    let answer;
    if (at === 'keydown') answer = send('box', 'keydown', 32, { key: ' ' });
    else if (at === 'label') answer = send('label', 'press', 0, '');
    else {
      const before = shown;
      shown = true;
      answer = send('box', 'press', 1, { checked: true });
      if (answer & 2) shown = before;
      else for (const type of ['input', 'change']) send('box', type, 1, 'true');
    }
    return {
      checked: Boolean(box?.checked),
      shown,
      heard: heard.join(' '),
      answer,
      toPage,
      toCore: toCore.length,
      logged: [...logged],
    };
  };
}

const boom = new Error('boom');
const prevent: Act = (_, event) => event.preventDefault();
/** `act` in the listener at `at`, and a throw after it. */
const throwAt =
  (at: string, before: Act = () => {}, others: Act = () => {}): Act =>
  (where, event) => {
    if (where !== at) return others(where, event);
    before(where, event);
    throw boom;
  };
const at =
  (name: string, does: Act): Act =>
  (where, event) =>
    where === name ? does(where, event) : undefined;

// The checked state, the sent events and the answer are those of Chromium 159 (the answer: what the host does).
const PRESSES: [string, string, Act, Act, [boolean, string, number]][] = [
  ['throws', 'box', throwAt('box'), () => {}, [true, 'click parent input change', 1]],
  ['prevents, then throws', 'box', throwAt('box', prevent), at('box', prevent), [false, 'click parent', 3]],
  [
    'throws, its parent prevents',
    'box',
    throwAt('box', undefined, prevent),
    at('parent', prevent),
    [false, 'click parent', 3],
  ],
  [
    'parent prevents, then throws',
    'box',
    throwAt('parent', prevent),
    at('parent', prevent),
    [false, 'click parent', 3],
  ],
];
const LABEL_PRESSES: typeof PRESSES = [
  ['label pressed: throws', 'label', throwAt('box'), () => {}, [true, 'label click parent input change', 1]],
  [
    'label pressed: prevents, then throws',
    'label',
    throwAt('box', prevent),
    at('box', prevent),
    [false, 'label click parent', 1],
  ],
  [
    'label pressed: the label throws',
    'label',
    throwAt('label'),
    () => {},
    [true, 'label click parent input change', 1],
  ],
];

test.each(
  ['React', 'Octane'].flatMap((renderer) =>
    [CHECKBOX, RADIO].flatMap((kind) => [false, true].map((controlled) => [renderer, kind, controlled] as const)),
  ),
)(
  '%s, type %i, controlled: %s: a listener that throws keeps its answer and the other listeners',
  async (renderer, kind, controlled) => {
    const made = await checkablePage(renderer);
    const microtasks = bridgeMicrotasks();
    const rows: unknown[] = [];
    const want: unknown[] = [];
    for (const [name, where, throwing, returning, [checked, heard, answer]] of [...PRESSES, ...LABEL_PRESSES]) {
      const { logged, ...threw } = pressHost(made, microtasks, kind, controlled)(where, throwing);
      const { logged: none, ...returned } = pressHost(made, microtasks, kind, controlled)(where, returning);
      // The app holds a controlled one at off.
      rows.push({ name, ...threw, logged });
      want.push({ name, ...returned, logged: [`Uncaught ${boom.stack}`] });
      assert.deepEqual(none, []);
      const on = checked && !controlled;
      const { checked: now, shown, heard: events, answer: bits } = returned;
      assert.deepEqual([now, shown, events, bits], [on, on, heard, answer], `${name}, without the throw`);
    }
    assert.deepEqual(rows, want);
  },
);

test.each(['React', 'Octane'])('%s: the answer to a key is the same when its listener throws', async (renderer) => {
  const made = await checkablePage(renderer);
  const microtasks = bridgeMicrotasks();
  const press = pressHost(made, microtasks, CHECKBOX, false);
  assert.equal(press('keydown', throwAt('box', prevent)).answer, 3);
  assert.equal(press('keydown', throwAt('box')).answer, 1);
});

/** The answer and the log of `send`, a call of `__bnDispatch`. */
function asHost(session: any, send: () => number) {
  const log: unknown[] = [];
  const spy = vi.spyOn(console, 'error').mockImplementation((line) => void log.push(String(line).split('\n')[0]));
  session.logEventErrors();
  try {
    return [send(), ...log];
  } finally {
    spy.mockRestore();
  }
}

test('an event of the host keeps its answer when the render after its listeners throws', () => {
  const page = controlledCheckbox(() => {});
  page.scope.eventScope = (_: string, run: () => void) => {
    run();
    throw new Error('render');
  };
  assert.throws(() => page.send(2, 'keydown'), { message: 'render' });
  assert.deepEqual(
    asHost(page.session, () => page.send(2, 'keydown')),
    [1, 'Uncaught Error: render'],
  );
  page.session.setHostContext(page.scope, null);
  page.session.closeStack.push({ kind: 'back', onRequestClose: () => true });
  assert.deepEqual(
    asHost(page.session, () => page.send(0, 'closerequest')),
    [1, 'Uncaught Error: render'],
  );
});

test('an event keeps its answer when the host refuses a value after its listeners', () => {
  const page = controlledCheckbox(() => {});
  page.bn.attr = () => {
    throw new Error('attr');
  };
  assert.deepEqual(
    asHost(page.session, () => page.send(1, 'change')),
    [1, 'Uncaught Error: attr'],
  );
});

test('an event keeps its answer when another one comes in the commit after it, or while its error is logged', () => {
  for (const during of ['commit', 'log']) {
    let sent = false;
    let other;
    const page = controlledCheckbox((_, event) => {
      if (sent) return;
      event.preventDefault();
      page.session.scheduleDirectCommit();
      throw new Error('listener');
    });
    const send = () => {
      if (sent) return;
      sent = true;
      other = page.send(2, 'keydown');
    };
    const { commit } = page.bn;
    page.bn.commit = (...args: unknown[]) => {
      if (during === 'commit') send();
      return commit(...args);
    };
    const log: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line) => {
      log.push(line.split('\n')[0]);
      if (during === 'commit') return;
      page.session.scheduleDirectCommit();
      send();
      throw new Error('log');
    });
    page.calls.length = 0;
    page.session.logEventErrors();
    const answer = page.send(2, 'keydown');
    page.microtasks.drain();
    spy.mockRestore();
    assert.deepEqual([answer, other], [3, 1], during);
    assert.deepEqual(page.calls, ['commit'], 'one commit for the event');
    assert.deepEqual(log, ['Uncaught Error: listener']);
  }
});

test('an event keeps its answer when work that waited before it throws', () => {
  const page = controlledCheckbox((_, event) => event.preventDefault());
  page.session.setFocusChangeListener(() => {
    throw Object.create(null);
  });
  for (const [times, line] of [
    [1, 'Uncaught [object Object]'],
    [2, 'Uncaught Error: [object Object]'],
  ] as const) {
    for (let i = 0; i < times; i++) {
      page.session.activeElementId = 1;
      // Its microtask has not come yet: a job of someone else threw.
      page.session.activeElementId = null;
    }
    const answered = asHost(page.session, () => page.send(2, 'keydown'));
    assert.deepEqual(answered, [3, line]);
  }
});

/** Two boxes next to each other. Each listener has its name as ID, and `listener` gets it. */
function twoBoxes(types: string[], listener: (name: string) => void) {
  bridgeMicrotasks();
  const bn: any = createMockHost();
  const session: any = createSignalSession(bn);
  onTestFinished(() => session.dispose());
  const elements = [{ id: 0 }, { id: 1 }, { id: 2 }];
  const element = (id: number) => elements[id];
  const root: any = { dispatchEvent: listener };
  const commands: any[] = [1, 2].flatMap((id) => [
    { op: 'create', id, type: 'bake-container', props: {} },
    { op: 'insert', id, parent: null },
    ...types.map((type) => ({ op: 'event', id, type, listener: { id: `${type} ${id}` } })),
  ]);
  session.applyBatch({ commands }, root, element);
  session.setHostContext(root, element, (error: any) => error === 'inactive');
  const keys = bn.root().children.map((child: any) => bn.key(child));
  const send = (id: number, type: string, payload: number, extra: unknown = '') =>
    session.dispatchFromNative(root, element, null, keys[id - 1], type, payload, extra);
  return { root, session, send };
}

test('the events of a press on another element than the last one all run when each listener throws', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const heard: string[] = [];
  let throws = false;
  const types = ['pointerdown', 'pointerout', 'pointerleave', 'pointerover', 'pointerenter'];
  const page = twoBoxes(types, (name) => {
    heard.push(name);
    if (throws) throw name;
  });
  const extra = { pointerId: 1, pointerType: 'mouse', clientX: 1, clientY: 1 };
  const press = (id: number) => {
    heard.length = 0;
    return page.send(id, 'pointerdown', 0, extra);
  };
  press(1);
  const answer = press(2);
  const all = [...heard];
  assert.deepEqual(all, ['pointerout 1', 'pointerleave 1', 'pointerover 2', 'pointerenter 2', 'pointerdown 2']);
  throws = true;
  page.session.logEventErrors();
  assert.equal(press(1), answer);
  const swap = (name: string) => name.replace(/[12]/, (id) => String(3 - Number(id)));
  assert.deepEqual(heard, all.map(swap));
  const [first, ...others] = heard.map((name) => `Uncaught ${name}`);
  assert.deepEqual(log.mock.calls.flat(), [...others, first], 'the first error is the last one in the log');
});

test('a row of a list is bound to the end when a listener or the render after it throws', () => {
  let error: unknown = 'listener';
  const heard: string[] = [];
  const page = twoBoxes(['bind'], (name) => {
    heard.push(name);
    throw error;
  });
  // A second listener of the same row.
  page.session.nodes.get(1).listeners.get('bind').add('second');
  const bind = () => asHost(page.session, () => page.send(1, 'bind', 5));
  assert.deepEqual(bind(), [1, 'Uncaught listener', 'Uncaught listener']);
  assert.deepEqual(heard, ['bind 1', 'second']);
  error = 'inactive';
  assert.deepEqual(bind(), [1]);
  page.root.eventScope = (_: string, run: () => void) => {
    run();
    throw new Error('render');
  };
  assert.deepEqual(bind(), [1, 'Uncaught Error: render']);
});

test('the answer is that of the outer event when an event in its listener throws', () => {
  let inner;
  const page = controlledCheckbox((id, event) => {
    if (id === 1) throw new Error('inner');
    event.preventDefault();
    inner = page.send(1, 'change');
    throw new Error('outer');
  });
  const outer = asHost(page.session, () => page.send(2, 'keydown'));
  assert.deepEqual(outer, [3, 'Uncaught Error: inner', 'Uncaught Error: outer']);
  assert.equal(inner, 1);
});

test('a listener that an earlier one removed is not reported', async () => {
  const { octaneRenderer } = await import('../../../octane/src/octane-renderer.js');
  const page = controlledCheckbox(() => {
    throw new Error('inactive universal event listener 2');
  });
  assert.throws(() => page.send(2, 'keydown'), { message: /inactive/ });
  page.session.setHostContext(page.scope, null, octaneRenderer.isInactiveListenerError);
  assert.equal(page.send(2, 'keydown'), 1);
});

test.each(['commitDirect', 'update'])(
  'after %s and then the listener have thrown, the next event that throws still commits',
  (how) => {
    let commits = true;
    const page = controlledCheckbox(() => {
      if (commits) {
        commits = false;
        const commit = () =>
          how === 'update' ? page.update({ checked: false, title: 'x' }) : page.session.commitDirect();
        assert.throws(commit, { message: 'commit' });
      }
      throw new Error('listener');
    });
    const { commit } = page.bn;
    page.bn.commit = () => {
      page.bn.commit = commit;
      throw new Error('commit');
    };
    assert.throws(() => page.send(1, 'change'), { message: 'listener' });
    page.calls.length = 0;
    assert.throws(() => page.send(1, 'change'), { message: 'listener' });
    assert.deepEqual(page.calls, ['attr', 'commit'], 'before any microtask');
  },
);

// A checkbox without a listener of its own. A capture listener of its handle renders `next`, before the others run.
test.each(['React', 'Octane'])(
  '%s: the first, a new and no listener after a render in an earlier one, as in Chromium',
  async (renderer) => {
    const microtasks = bridgeMicrotasks();
    let page: any;
    let flush: (fn: () => void) => void;
    if (renderer === 'React') {
      const { createElement: h, useState } = await import('react');
      const { reactRenderer, flushSync } = await import('../../../react/src/native-reconciler.js');
      flush = flushSync;
      const App = ({ heard, out, first }: any) => {
        const [name, set] = useState(first);
        out.set = set;
        const onClick = name ? () => heard(name) : undefined;
        return h(
          'bake-container',
          { onClick: () => heard('parent') },
          h('bake-custom', { customTypeId: CHECKBOX, onClick }),
        );
      };
      page = { adapter: reactRenderer, App };
    } else {
      const { flushUniversalSync } = await import(OCTANE_NATIVE);
      flush = flushUniversalSync;
      page = await octanePage(`import { useState } from 'octane';
        export function App({ heard, out, first }) @{
          const [name, set] = useState(first);
          out.set = set;
          <bake-container onClick={() => heard('parent')}>
            <bake-custom customTypeId={10} onClick={name ? () => heard(name) : undefined} />
          </bake-container>
        }`);
    }
    for (const [first, next, stops, want] of [
      ['', 'new', false, 'new parent'],
      ['old', 'new', false, 'new parent'],
      ['old', '', false, 'parent'],
      ['old', 'old', true, ''],
    ] as const) {
      const { bn, session, element, root } = rendererPage(page.adapter);
      const heard: string[] = [];
      const out: any = {};
      root.render(page.App, { heard: (name: string) => heard.push(name), out, first });
      microtasks.drain();
      const box = bn.root().children[0].children[0];
      session.setRefListenerRunner((_: number, name: string, event: any) => {
        if (name !== 'clickcapture' || event.currentTarget !== event.target) return;
        flush(() => out.set(next));
        if (stops) event.stopPropagation();
      });
      const answer = session.dispatchFromNative(root, element, null, bn.key(box), 'press', 1, { checked: true });
      assert.equal(heard.join(' '), want, `${first || 'none'} -> ${next || 'none'}`);
      assert.equal(answer & 2, 0);
    }
  },
);
