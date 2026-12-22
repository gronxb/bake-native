import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'vitest';
import { parseSync } from 'bake-native/compiler';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { currentCheckedOf, isDisabledRec } from '../../core/src/test-harness/node.js';
import {
  extraHostAttrs,
  hostAttributes,
  NATIVE_BOX_EXPLICIT_ATTRS,
  NATIVE_CHART_EXPLICIT_ATTRS,
  NATIVE_CONTROL_EXPLICIT_ATTRS,
  NATIVE_CUSTOM_EXPLICIT_ATTRS,
  NATIVE_IMAGE_EXPLICIT_ATTRS,
  NATIVE_MODAL_EXPLICIT_ATTRS,
  NATIVE_SCROLL_EXPLICIT_ATTRS,
  NATIVE_SVG_EXPLICIT_ATTRS,
  NATIVE_TEXT_EXPLICIT_ATTRS,
} from './host-attributes.js';
import { createOctaneSignalAdapter } from './signal/adapter.js';

test('primitive forwarding distinguishes data attributes from similarly spelled names', () => {
  const attrs = { 'data-invalid': '', 'aria-label': 'name', 'dat-invalid': false };
  assert.deepEqual(hostAttributes(attrs), { 'data-invalid': '', 'aria-label': 'name' });
  assert.deepEqual(extraHostAttrs(attrs, NATIVE_CONTROL_EXPLICIT_ATTRS), { 'data-invalid': '' });
});

const here = dirname(fileURLToPath(import.meta.url));

function parseReactDomAttr(markup: string, attrName: string): string | undefined {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = markup.match(new RegExp(`\\b${escaped}="([^"]*)"`));
  return m ? m[1] : undefined;
}

const VALUE_MATRIX = [
  ['false', false],
  ['true', true],
  ['0', 0],
  ['empty', ''],
  ['null', null],
  ['undefined', undefined],
] as const;

test('Octane hostAttributes, extraHostAttrs, signal session, and signal adapter match real React DOM across false/true/0/""/null/undefined', () => {
  for (const [label, val] of VALUE_MATRIX) {
    const reactDivHtml = renderToStaticMarkup(
      React.createElement('div', {
        'data-open': val as any,
        'data-custom': val as any,
        'aria-expanded': val as any,
        'aria-hidden': val as any,
        disabled: val as any,
      }),
    );
    const reactSvgHtml = renderToStaticMarkup(
      React.createElement('svg', {
        viewBox: '0 0 24 24',
        'data-open': val as any,
        'aria-hidden': val as any,
      }),
    );

    const expectedDataOpen = parseReactDomAttr(reactDivHtml, 'data-open');
    const expectedDataCustom = parseReactDomAttr(reactDivHtml, 'data-custom');
    const expectedAriaExpanded = parseReactDomAttr(reactDivHtml, 'aria-expanded');
    const expectedAriaHidden = parseReactDomAttr(reactDivHtml, 'aria-hidden');
    const expectedSvgDataOpen = parseReactDomAttr(reactSvgHtml, 'data-open');
    const expectedSvgAriaHidden = parseReactDomAttr(reactSvgHtml, 'aria-hidden');

    // 1. Octane hostAttributes (native single-pass folding into data-bake-attrs)
    const host = hostAttributes(
      { 'data-open': val, 'data-custom': val, 'aria-expanded': val, 'aria-hidden': val },
      NATIVE_BOX_EXPLICIT_ATTRS,
    );
    assert.equal(host['data-open'], expectedDataOpen, `hostAttributes data-open (${label})`);
    assert.equal(host['aria-expanded'], expectedAriaExpanded, `hostAttributes aria-expanded (${label})`);
    assert.equal(host['aria-hidden'], expectedAriaHidden, `hostAttributes aria-hidden (${label})`);
    assert.equal(
      host['data-bake-attrs']?.['data-custom'],
      expectedDataCustom,
      `hostAttributes extra data-custom (${label})`,
    );

    // 2. Octane extraHostAttrs (minimal native templates such as Svg/Image)
    const extra = extraHostAttrs({ 'data-open': val, 'aria-expanded': val }, NATIVE_SVG_EXPLICIT_ATTRS);
    assert.equal(extra?.['data-open'], expectedDataOpen, `extraHostAttrs data-open (${label})`);
    assert.equal(extra?.['aria-expanded'], expectedAriaExpanded, `extraHostAttrs aria-expanded (${label})`);

    // 3. Core signal session (View direct + data-bake-attrs + Svg XML & attrs)
    const bn = createMockHost();
    const session = createSignalSession(bn);
    session.applyBatch(
      {
        commands: [
          {
            op: 'create',
            id: 1,
            type: 'bake-container',
            props: {
              'data-open': val,
              'aria-expanded': val,
              'aria-hidden': val,
              'data-bake-attrs': host['data-bake-attrs'],
              disabled: val,
            },
          },
          {
            op: 'create',
            id: 2,
            type: 'svg',
            props: {
              viewBox: '0 0 24 24',
              'data-open': val,
              'aria-hidden': val,
              'data-bake-attrs': extra,
            },
          },
          { op: 'insert', id: 1, parent: null },
          { op: 'insert', id: 2, parent: null },
        ],
      },
      {},
      () => null,
    );
    const [viewNode, svgNode] = bn.root().children;
    assert.equal(viewNode.attrs.get('data-open'), expectedDataOpen, `signal View data-open (${label})`);
    assert.equal(viewNode.attrs.get('data-custom'), expectedDataCustom, `signal View data-custom (${label})`);
    assert.equal(viewNode.attrs.get('aria-expanded'), expectedAriaExpanded, `signal View aria-expanded (${label})`);
    assert.equal(viewNode.attrs.get('aria-hidden'), expectedAriaHidden, `signal View aria-hidden (${label})`);
    // Non-data/non-aria boolean `disabled={false}` must still be omitted (matching React DOM).
    if (val === false || val === null || val === undefined) {
      assert.equal(viewNode.attrs.has('disabled'), false, `signal View disabled (${label}) must be omitted`);
    }
    assert.equal(svgNode.attrs.get('data-open'), expectedSvgDataOpen, `signal Svg data-open (${label})`);
    assert.equal(svgNode.attrs.get('aria-hidden'), expectedSvgAriaHidden, `signal Svg aria-hidden (${label})`);
    assert.equal(
      parseReactDomAttr(svgNode.customPayload, 'data-open'),
      expectedSvgDataOpen,
      `Svg XML data-open (${label})`,
    );
    assert.equal(
      parseReactDomAttr(svgNode.customPayload, 'aria-hidden'),
      expectedSvgAriaHidden,
      `Svg XML aria-hidden (${label})`,
    );
    session.dispose();

    // 4. Octane direct signal adapter (static + reactive signal)
    const adapterHost = createMockHost();
    const adapter = createOctaneSignalAdapter(adapterHost);
    const sig = adapter.createSignal(val);
    adapter.hydrateRoot(() =>
      adapter.element('View', { 'data-open': val, 'data-custom': sig, 'aria-expanded': val, 'aria-hidden': val }),
    );
    const adapterView = adapterHost.root().children[0];
    assert.equal(adapterView.attrs.get('data-open'), expectedDataOpen, `adapter data-open (${label})`);
    assert.equal(adapterView.attrs.get('data-custom'), expectedDataCustom, `adapter signal data-custom (${label})`);
    assert.equal(adapterView.attrs.get('aria-expanded'), expectedAriaExpanded, `adapter aria-expanded (${label})`);
    assert.equal(adapterView.attrs.get('aria-hidden'), expectedAriaHidden, `adapter aria-hidden (${label})`);
  }

  // Zero-allocation fast path: plain props with no extra data-*/aria-* leave data-bake-attrs undefined.
  const plain = hostAttributes(
    { class: 'row', role: 'listitem', 'aria-label': 'Item', 'data-testid': 'r1' },
    NATIVE_BOX_EXPLICIT_ATTRS,
  );
  assert.equal(plain['data-bake-attrs'], undefined);
});

const TEMPLATE_EXPECTATIONS: Array<{
  file: string;
  fnName: string;
  hostTag: string;
  explicitSet: ReadonlySet<string>;
}> = [
  { file: 'view.tsrx', fnName: 'NativeBox', hostTag: 'bake-container', explicitSet: NATIVE_BOX_EXPLICIT_ATTRS },
  { file: 'view.tsrx', fnName: 'BakeNativeTextNative', hostTag: 'bake-text', explicitSet: NATIVE_TEXT_EXPLICIT_ATTRS },
  {
    file: 'view.tsrx',
    fnName: 'BakeNativeImageNative',
    hostTag: 'bake-image',
    explicitSet: NATIVE_IMAGE_EXPLICIT_ATTRS,
  },
  { file: 'view.tsrx', fnName: 'Svg', hostTag: 'svg', explicitSet: NATIVE_SVG_EXPLICIT_ATTRS },
  { file: 'components.tsrx', fnName: 'ScrollView', hostTag: 'bake-scroll', explicitSet: NATIVE_SCROLL_EXPLICIT_ATTRS },
  {
    file: 'components.tsrx',
    fnName: 'TextInput',
    hostTag: 'bake-textinput',
    explicitSet: NATIVE_CONTROL_EXPLICIT_ATTRS,
  },
  { file: 'components.tsrx', fnName: 'Switch', hostTag: 'bake-switch', explicitSet: NATIVE_CONTROL_EXPLICIT_ATTRS },
  {
    file: 'components.tsrx',
    fnName: 'ActivityIndicator',
    hostTag: 'bake-spinner',
    explicitSet: NATIVE_CONTROL_EXPLICIT_ATTRS,
  },
  { file: 'components.tsrx', fnName: 'Modal', hostTag: 'bake-modal', explicitSet: NATIVE_MODAL_EXPLICIT_ATTRS },
  { file: 'components.tsrx', fnName: 'Chart', hostTag: 'bake-chart', explicitSet: NATIVE_CHART_EXPLICIT_ATTRS },
  { file: 'components.tsrx', fnName: 'CustomView', hostTag: 'bake-custom', explicitSet: NATIVE_CUSTOM_EXPLICIT_ATTRS },
];

function findNativeHostElements(
  program: any,
): Array<{ fnName: string; hostTag: string; attrs: string[]; hasBag: boolean }> {
  const found: Array<{ fnName: string; hostTag: string; attrs: string[]; hasBag: boolean }> = [];
  const visit = (node: any, currentFn: string | null) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, currentFn);
      return;
    }
    const fnName = node.type === 'FunctionDeclaration' && node.id?.name ? node.id.name : currentFn;
    if (node.type === 'JSXElement' && node.openingElement?.name?.type === 'JSXIdentifier') {
      const tag = node.openingElement.name.name;
      const attrs = node.openingElement.attributes ?? [];
      const hasSpread = attrs.some((a: any) => a.type === 'JSXSpreadAttribute');
      const isNativeHost = tag.startsWith('bake-') || (tag === 'svg' && !hasSpread);
      if (isNativeHost && fnName) {
        const dataAria: string[] = [];
        let hasBag = false;
        for (const a of attrs) {
          if (a.type !== 'JSXAttribute' || a.name?.type !== 'JSXIdentifier') continue;
          const name = a.name.name;
          if (name === 'data-bake-attrs') hasBag = true;
          else if (name.startsWith('data-') || name.startsWith('aria-')) dataAria.push(name);
        }
        found.push({ fnName, hostTag: tag, attrs: dataAria.sort(), hasBag });
      }
    }
    for (const k in node) {
      if (k === 'parent') continue;
      visit(node[k], fnName);
    }
  };
  visit(program, null);
  return found;
}

test('every native host template in view.tsrx and components.tsrx has exact set equality with its NATIVE_*_EXPLICIT_ATTRS set', () => {
  const byFile = new Map<string, ReturnType<typeof findNativeHostElements>>();
  for (const file of ['view.tsrx', 'components.tsrx']) {
    const full = join(here, file);
    const parsed = parseSync(full, readFileSync(full, 'utf8'), { lang: 'tsrx' });
    assert.equal(parsed.errors?.length ?? 0, 0, `${file} failed to parse`);
    byFile.set(file, findNativeHostElements(parsed.program));
  }

  // Every native host element across both files must be accounted for in TEMPLATE_EXPECTATIONS.
  const actualKeys = [...byFile.entries()]
    .flatMap(([file, els]) => els.map((e) => `${file}:${e.fnName}:${e.hostTag}`))
    .sort();
  const expectedKeys = TEMPLATE_EXPECTATIONS.map((e) => `${e.file}:${e.fnName}:${e.hostTag}`).sort();
  assert.deepEqual(actualKeys, expectedKeys, 'every native host template must declare an explicit exclusion set');

  for (const spec of TEMPLATE_EXPECTATIONS) {
    const match = byFile.get(spec.file)!.find((e) => e.fnName === spec.fnName && e.hostTag === spec.hostTag);
    assert.ok(match, `missing template ${spec.file}:${spec.fnName}:${spec.hostTag}`);
    assert.equal(match.hasBag, true, `${spec.fnName} <${spec.hostTag}> must forward data-bake-attrs`);
    assert.deepEqual(
      match.attrs,
      [...spec.explicitSet].sort(),
      `${spec.fnName} <${spec.hostTag}> forwarded data-*/aria-* attrs must exactly match its exclusion set`,
    );
  }
});

test('Octane signal session and test-harness enforce disabled/checked precedence over aria-disabled/aria-checked in both prop orders and updates', () => {
  const resolveHostState = (attrs: Map<string, string>) => {
    const disAttr = attrs.get('disabled');
    const ariaDis = attrs.get('aria-disabled');
    const disabled =
      disAttr !== undefined ? disAttr !== 'false' : ariaDis === 'true' || ariaDis === '1' || ariaDis === '';
    const chkAttr = attrs.get('checked');
    const ariaChk = attrs.get('aria-checked');
    const checked =
      chkAttr !== undefined
        ? chkAttr !== 'false'
        : ariaChk !== undefined
          ? ariaChk !== 'false' && ariaChk !== '0'
          : false;
    return { disabled, checked };
  };

  for (const [label, initialProps] of [
    [
      'disabled/checked first',
      {
        disabled: true,
        checked: true,
        'data-bake-attrs': extraHostAttrs(
          { disabled: true, checked: true, 'aria-disabled': false, 'aria-checked': false },
          NATIVE_CONTROL_EXPLICIT_ATTRS,
        ),
      },
    ],
    [
      'aria-* first',
      {
        'data-bake-attrs': extraHostAttrs(
          { 'aria-disabled': false, 'aria-checked': false, disabled: true, checked: true },
          NATIVE_CONTROL_EXPLICIT_ATTRS,
        ),
        disabled: true,
        checked: true,
      },
    ],
  ] as const) {
    const bn = createMockHost();
    const session = createSignalSession(bn);
    const root = { dispatchEvent() {} };
    const el = (id: number) => ({ id });

    // Initial mount
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'bake-switch', props: initialProps },
          { op: 'insert', id: 1, parent: null },
        ],
      },
      root,
      el,
    );
    const sw = bn.root().children[0];
    assert.equal(sw.attrs.get('disabled'), 'true', `${label}: disabled attr forwarded`);
    assert.equal(sw.attrs.get('aria-disabled'), 'false', `${label}: aria-disabled="false" forwarded`);
    assert.equal(sw.attrs.get('checked'), 'true', `${label}: checked attr forwarded`);
    assert.equal(sw.attrs.get('aria-checked'), 'false', `${label}: aria-checked="false" forwarded`);
    assert.deepEqual(resolveHostState(sw.attrs), { disabled: true, checked: true }, `${label}: initial precedence`);
    assert.equal(
      isDisabledRec({ type: 'bake-switch', props: initialProps, handle: sw }),
      true,
      `${label}: test-harness isDisabledRec respects disabled over aria-disabled=false`,
    );
    assert.equal(
      currentCheckedOf({ type: 'bake-switch', props: initialProps, handle: sw }),
      true,
      `${label}: test-harness currentCheckedOf respects checked over aria-checked=false`,
    );

    // Update: add/flip aria-* while disabled/checked remain true -> native attrs still win.
    const stillNativeProps = {
      disabled: true,
      checked: true,
      'data-bake-attrs': extraHostAttrs(
        { disabled: true, checked: true, 'aria-disabled': false, 'aria-checked': false },
        NATIVE_CONTROL_EXPLICIT_ATTRS,
      ),
    };
    session.applyBatch({ commands: [{ op: 'update', id: 1, props: stillNativeProps }] }, root, el);
    assert.deepEqual(
      resolveHostState(sw.attrs),
      { disabled: true, checked: true },
      `${label}: update keeps native win`,
    );

    // Update: remove `disabled` and `checked` -> `aria-*` takes over cleanly (`false`).
    const ariaFalseProps = {
      disabled: undefined,
      checked: false,
      'data-bake-attrs': extraHostAttrs(
        { 'aria-disabled': false, 'aria-checked': false },
        NATIVE_CONTROL_EXPLICIT_ATTRS,
      ),
    };
    session.applyBatch({ commands: [{ op: 'update', id: 1, props: ariaFalseProps }] }, root, el);
    assert.equal(sw.attrs.has('disabled'), false, `${label}: disabled removed`);
    assert.equal(sw.attrs.has('checked'), false, `${label}: checked removed`);
    assert.deepEqual(
      resolveHostState(sw.attrs),
      { disabled: false, checked: false },
      `${label}: aria-*=false fallback`,
    );

    // Update: `aria-*="true"` takes over once `disabled`/`checked` are absent.
    const ariaTrueProps = {
      disabled: undefined,
      'data-bake-attrs': extraHostAttrs({ 'aria-disabled': true, 'aria-checked': true }, NATIVE_CONTROL_EXPLICIT_ATTRS),
    };
    session.applyBatch({ commands: [{ op: 'update', id: 1, props: ariaTrueProps }] }, root, el);
    assert.deepEqual(resolveHostState(sw.attrs), { disabled: true, checked: true }, `${label}: aria-*=true fallback`);
    assert.equal(
      currentCheckedOf({ type: 'bake-switch', props: { checked: false, 'aria-checked': true }, handle: sw }),
      false,
      `${label}: test-harness currentCheckedOf respects checked=false over aria-checked=true`,
    );

    session.dispose();
  }
});
