import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { checkElement } from '../markup-support.js';
import { SVG_CHILD_TAGS } from './svg.js';
import { KIND_TABLE_VERSION, TAG_NAMES } from './schema.js';
import { createSignalSession } from './signal-driver.js';
import { TAG_ID, TEXT_TAG_SET, resolveSignalTag, resolveTag } from './tags.js';

test('TAG_ID maps every generated schema tag and internal alias', () => {
  for (let i = 0; i < TAG_NAMES.length; i++) {
    assert.equal(TAG_ID[TAG_NAMES[i]], i);
  }
  assert.equal(TAG_ID['bake-container'], TAG_ID.View);
  assert.equal(TAG_ID['bake-text'], TAG_ID.Text);
  assert.equal(TAG_ID['bake-image'], TAG_ID.Image);
});

test('only Text and its binding collapse leaf text', () => {
  assert.deepEqual([...TEXT_TAG_SET], ['Text', 'bake-text']);
  for (const type of ['s', 'strike', 'del', 'div', 'span', 'button', 'input', 'video', 'canvas', 'constructor']) {
    assert.throws(() => resolveTag(type), /unsupported element tag/);
  }
});

test('resolveTag fails closed on unknown tags', () => {
  assert.throws(() => resolveTag('marquee'), /unsupported element tag "marquee"/);
});

test('signal driver creates nested Text records and collapses leaf text', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  try {
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'Text', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'create', id: 2, type: 'Text', props: {} },
          { op: 'create', id: 3, type: '#text', props: { value: '$10' } },
          { op: 'insert', id: 3, parent: 2 },
          { op: 'insert', id: 2, parent: 1 },
          { op: 'create', id: 4, type: 'Text', props: {} },
          { op: 'create', id: 5, type: '#text', props: { value: '$20' } },
          { op: 'insert', id: 5, parent: 4 },
          { op: 'insert', id: 4, parent: 1 },
          { op: 'create', id: 6, type: 'Text', props: {} },
          { op: 'create', id: 7, type: '#text', props: { value: '$30' } },
          { op: 'insert', id: 7, parent: 6 },
          { op: 'insert', id: 6, parent: 1 },
        ],
      },
      null,
    );

    const p = bn.root().children[0];
    assert.equal(p.kind, TAG_ID.Text);
    assert.equal(p.children.length, 3);
    const [first, second, third] = p.children;
    assert.equal(first.kind, TAG_ID.Text);
    assert.equal(first.text, '$10');
    assert.equal(first.children.length, 0);
    assert.equal(second.kind, TAG_ID.Text);
    assert.equal(second.text, '$20');
    assert.equal(second.children.length, 0);
    assert.equal(third.kind, TAG_ID.Text);
    assert.equal(third.text, '$30');
    assert.equal(third.children.length, 0);
  } finally {
    session.dispose();
  }
});

test('v4 IDs and adapter bindings share one lookup', () => {
  assert.equal(KIND_TABLE_VERSION, 4);
  assert.deepEqual(TAG_NAMES, [
    'View',
    'Text',
    'Image',
    'ScrollView',
    'List',
    'TextInput',
    'Switch',
    'Slider',
    'ActivityIndicator',
    'Modal',
    'Svg',
    'WebView',
    'Custom',
    'Root',
  ]);
  const aliases = [
    'bake-container',
    'bake-text',
    'bake-image',
    'bake-scroll',
    'bake-list',
    'bake-textinput',
    'bake-switch',
    'bake-slider',
    'bake-spinner',
    'bake-modal',
    'svg',
    'bake-webview',
    'bake-custom',
  ];
  for (const [tag, alias] of aliases.entries()) {
    assert.deepEqual(resolveSignalTag(alias), { tag, customTypeId: 0 });
    assert.deepEqual(checkElement(alias, [], [], 'ios'), []);
  }
  const host = createMockHost();
  assert.equal(host.root().kind, 13);
  assert.deepEqual(
    ['Chart', 'Video', 'Svg', 'Control', 'SwiftUi', 'Canvas', 'AppView'].map(host.registerCustomView),
    [1, 2, 3, 4, 5, 6, 100],
  );
  for (const id of [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 100, 101]) {
    assert.deepEqual(resolveSignalTag('Custom', { customTypeId: id }), { tag: 12, customTypeId: id });
  }
  for (const id of [-1, 7, 19, 99, 100.5, 65536, NaN]) {
    assert.throws(() => resolveSignalTag('bake-custom', { customTypeId: id }), /invalid custom type/);
  }
});

test('markup checks and Signal reject all 77 HTML tags, even with a custom ID', () => {
  const html =
    'a abbr address article aside b blockquote br button canvas cite code dd del details dfn dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i input kbd label legend li main mark menu meter nav ol optgroup option p pre progress s samp search section select small span strike strong summary table caption thead tbody tfoot tr td th textarea time u ul var img video'.split(
      ' ',
    );
  assert.equal(html.length, 77);
  const host = createMockHost();
  const session = createSignalSession(host);
  try {
    for (const type of [...html, 'marquee', 'swiftui-unknown', 'constructor']) {
      const [error] = checkElement(type, [], [], 'ios');
      assert.equal(error.id, html.includes(type) ? 'element-' + type : 'element-unknown');
      if (html.includes(type)) assert.match(error.message, /View|Text|Image|List|Modal|Custom|ActivityIndicator/);
      assert.throws(
        () =>
          session.applyBatch({ commands: [{ op: 'create', id: 1, type, props: { customTypeId: 100 } }] }, null, null),
        /unsupported element tag/,
      );
    }
    assert.equal(host._stats.nodesCreated, 0);
  } finally {
    session.dispose();
  }
});

test('SVG child tags only serialize under an Svg host', () => {
  assert.equal(SVG_CHILD_TAGS.size, 18);
  const host = createMockHost();
  const session = createSignalSession(host);
  try {
    const commands = [
      { op: 'create', id: 1, type: 'Svg' },
      { op: 'insert', id: 1, parent: null },
    ];
    for (const [i, type] of [...SVG_CHILD_TAGS].entries()) {
      assert.deepEqual(checkElement(type, [], [], 'ios'), []);
      commands.push({ op: 'create', id: i + 2, type }, { op: 'insert', id: i + 2, parent: 1 });
    }
    session.applyBatch({ commands }, null, null);
    assert.equal(host._stats.nodesCreated, 1);
    const svg = host.root().children[0];
    assert.equal(svg.kind, 10);
    assert.ok(svg.customPayload.startsWith('<svg>'));
    for (const type of SVG_CHILD_TAGS) assert.ok(svg.customPayload.includes('<' + type + '/>'), type);
    assert.throws(
      () =>
        session.applyBatch(
          {
            commands: [
              { op: 'create', id: 32, type: 'path' },
              { op: 'insert', id: 32, parent: null },
            ],
          },
          null,
          null,
        ),
      /serialized host/,
    );
  } finally {
    session.dispose();
  }
});

test('built-in chrome and video use custom creation and retain their payloads', () => {
  const host = createMockHost();
  const session = createSignalSession(host);
  try {
    const bindings = ['bake-header', 'bake-tabbar', 'bake-view-video', 'bake-chart'];
    session.applyBatch(
      {
        commands: bindings.flatMap((type, i) => [
          {
            op: 'create',
            id: i + 1,
            type,
            props: { title: 'Today', selected: 'feed', src: 'demo.mp4', points: [1, 2] },
          },
          { op: 'insert', id: i + 1, parent: null },
        ]),
      },
      null,
      null,
    );
    const nodes = host.root().children;
    assert.deepEqual(
      nodes.map((n) => [n.kind, n.customTypeId]),
      [
        [12, 8],
        [12, 9],
        [12, 2],
        [12, 1],
      ],
    );
    assert.equal(JSON.parse(nodes[0].customPayload).title, 'Today');
    assert.equal(JSON.parse(nodes[1].customPayload).selected, 'feed');
    assert.equal(JSON.parse(nodes[2].customPayload).src, 'demo.mp4');
    assert.deepEqual([...nodes[3].floats], [1, 2]);
  } finally {
    session.dispose();
  }
});

test('SwiftUI fallbacks use interactive primitives and typed picker options', () => {
  const host = createMockHost();
  const session = createSignalSession(host);
  try {
    const bindings = ['swiftui-button', 'swiftui-slider', 'swiftui-picker', 'swiftui-textfield', 'swiftui-text'];
    session.applyBatch(
      {
        commands: bindings.flatMap((type, i) => [
          { op: 'create', id: i + 1, type, props: { axis: 'vertical', text: 'Green', value: 0.5 } },
          { op: 'insert', id: i + 1, parent: i === 4 ? 3 : null },
        ]),
      },
      null,
      null,
    );
    const nodes = host.root().children;
    assert.deepEqual(
      nodes.map((n) => [n.kind, n.customTypeId]),
      [
        [0, 0],
        [7, 0],
        [12, 12],
        [5, 0],
      ],
    );
    assert.equal(nodes[0].attrs.get('role'), 'button');
    assert.ok(nodes[0].handlers & 1);
    assert.equal(JSON.parse(nodes[1].customPayload).value, 0.5);
    assert.equal(JSON.parse(nodes[2].customPayload).options[0].label, 'Green');
    assert.equal(JSON.parse(nodes[3].customPayload).multiline, true);
  } finally {
    session.dispose();
  }
});
