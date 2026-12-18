import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { TAG_NAMES } from './schema.js';
import { createSignalSession } from './signal-driver.js';
import { TAG_ID, TEXT_TAG_SET, resolveTag } from './tags.js';

test('TAG_ID maps every generated schema tag and internal alias', () => {
  for (let i = 0; i < TAG_NAMES.length; i++) {
    assert.equal(TAG_ID[TAG_NAMES[i]], i);
  }
  assert.equal(TAG_ID['bake-container'], TAG_ID.View);
  assert.equal(TAG_ID['bake-text'], TAG_ID.Text);
  assert.equal(TAG_ID['bake-image'], TAG_ID.Image);
});

test('s, strike, and del resolve to distinct text tags', () => {
  for (const tag of ['s', 'strike', 'del']) {
    const id = resolveTag(tag);
    assert.equal(typeof id, 'number');
    assert.notEqual(id, TAG_ID.View);
    assert.equal(TAG_NAMES[id], tag);
    assert.equal(TEXT_TAG_SET.has(tag), true, `expected ${tag} in TEXT_TAG_SET`);
  }
  assert.notEqual(TAG_ID.s, TAG_ID.strike);
  assert.notEqual(TAG_ID.s, TAG_ID.del);
  assert.notEqual(TAG_ID.strike, TAG_ID.del);
});

test('resolveTag fails closed on unknown tags', () => {
  assert.throws(() => resolveTag('marquee'), /unsupported element tag "marquee"/);
});

test('signal driver creates s, strike, and del with their own tag IDs and collapses leaf text', () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  try {
    session.applyBatch(
      {
        commands: [
          { op: 'create', id: 1, type: 'p', props: {} },
          { op: 'insert', id: 1, parent: null },
          { op: 'create', id: 2, type: 's', props: {} },
          { op: 'create', id: 3, type: '#text', props: { value: '$10' } },
          { op: 'insert', id: 3, parent: 2 },
          { op: 'insert', id: 2, parent: 1 },
          { op: 'create', id: 4, type: 'strike', props: {} },
          { op: 'create', id: 5, type: '#text', props: { value: '$20' } },
          { op: 'insert', id: 5, parent: 4 },
          { op: 'insert', id: 4, parent: 1 },
          { op: 'create', id: 6, type: 'del', props: {} },
          { op: 'create', id: 7, type: '#text', props: { value: '$30' } },
          { op: 'insert', id: 7, parent: 6 },
          { op: 'insert', id: 6, parent: 1 },
        ],
      },
      null,
    );

    const p = bn.root().children[0];
    assert.equal(p.kind, TAG_ID.p);
    assert.equal(p.children.length, 3);
    const [sNode, strikeNode, delNode] = p.children;
    assert.equal(sNode.kind, TAG_ID.s);
    assert.equal(sNode.text, '$10');
    assert.equal(sNode.children.length, 0);
    assert.equal(strikeNode.kind, TAG_ID.strike);
    assert.equal(strikeNode.text, '$20');
    assert.equal(strikeNode.children.length, 0);
    assert.equal(delNode.kind, TAG_ID.del);
    assert.equal(delNode.text, '$30');
    assert.equal(delNode.children.length, 0);
  } finally {
    session.dispose();
  }
});
