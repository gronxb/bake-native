import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'vitest';
import {
  BAKED_ERROR,
  BAKED_MAGIC,
  BAKED_PARAM_END,
  BAKED_PARAM_SEP,
  BAKED_PARAM_START,
  BAKED_VERSION,
  BakedDecodeError,
  HANDLER_BUTTON,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_WHEEL,
  HEADER_SIZE,
  NODE_ROW_SIZE,
  STYLE_KEY,
  TAG_ID,
  UNIT_PERCENT,
  UNIT_POINT,
  decodeBaked,
  encodeBaked,
} from '../host.js';

function sampleTree() {
  const paramToken = `${BAKED_PARAM_START}title${BAKED_PARAM_SEP}Home${BAKED_PARAM_END}`;
  return {
    children: [
      {
        kind: TAG_ID.View,
        className: 'flex-1 bg-white',
        styles: new Map([
          [STYLE_KEY.flex, { value: 1, unit: UNIT_POINT }],
          [STYLE_KEY.backgroundColor, { value: 0xffffffff, unit: UNIT_POINT }],
        ]),
        attrs: new Map([
          ['testid', 'root-safe'],
          ['role', 'main'],
        ]),
        children: [
          {
            kind: TAG_ID.Text,
            className: 'text-xl',
            text: `안녕, ${paramToken}!`,
            styles: [[STYLE_KEY.fontSize, 20, UNIT_POINT]],
            children: [],
          },
          {
            kind: TAG_ID.View,
            handlers: HANDLER_PRESS | HANDLER_SCROLL,
            attrs: new Map([['aria-label', 'Submit']]),
            children: [
              {
                kind: TAG_ID.Image,
                imageSrc: 'assets/hero.png',
                styles: [[STYLE_KEY.width, 100, UNIT_PERCENT]],
                children: [],
              },
            ],
          },
          {
            kind: TAG_ID.Custom,
            customTypeId: 1,
            customPayload: '{"chart":"spark"}',
            floats: [1.5, 2.25, 3.75],
            children: [],
          },
        ],
      },
    ],
  };
}

test('round-trips encodeBaked -> decodeBaked with styles, attrs, floats, params, and CSS', () => {
  const cssSource = '.flex-1 { flex: 1; }\n.bg-white { background-color: #ffffff; }';
  const hbcIdentity = 0x123456789abcdef0n;
  const bytes = encodeBaked(sampleTree(), {
    cssSource,
    flags: 3,
    hbcIdentity,
    refWidth: 393,
    refHeight: 852,
  });

  const decoded = decodeBaked(bytes, { expectedHbcIdentity: hbcIdentity });
  assert.equal(decoded.header.magic, BAKED_MAGIC);
  assert.equal(decoded.header.version, 2);
  assert.equal(decoded.header.flags, 3);
  assert.equal(decoded.header.nodeCount, 5);
  assert.equal(decoded.header.hbcIdentity, hbcIdentity);
  assert.equal(decoded.header.hbcIdentityHex, '0x123456789abcdef0');
  assert.equal(decoded.header.refWidth, 393);
  assert.equal(decoded.header.refHeight, 852);
  assert.equal(decoded.header.totalBytes, bytes.byteLength);
  assert.equal(decoded.css, cssSource);

  assert.equal(decoded.roots.length, 1);
  const root = decoded.roots[0];
  assert.equal(root.tag, 'View');
  assert.deepEqual(root.classList, ['flex-1', 'bg-white']);
  assert.deepEqual(root.attrs, { role: 'main', testid: 'root-safe' });
  assert.equal(root.styles.length, 2);
  assert.equal(root.children.length, 3);

  const [textNode, pressableNode, customNode] = root.children;
  assert.equal(textNode.tag, 'Text');
  assert.equal(textNode.text, `안녕, ${BAKED_PARAM_START}title${BAKED_PARAM_SEP}Home${BAKED_PARAM_END}!`);
  assert.deepEqual(decoded.params, [{ key: 'title', fallback: 'Home', nodeIndex: 1, field: 'text' }]);

  assert.equal(pressableNode.tag, 'View');
  assert.deepEqual(pressableNode.handlerNames, ['press', 'scroll']);
  assert.deepEqual(pressableNode.attrs, { 'aria-label': 'Submit' });
  assert.equal(pressableNode.children[0].tag, 'Image');
  assert.equal(pressableNode.children[0].payload, 'assets/hero.png');
  assert.equal(pressableNode.children[0].styles[0].unitName, '%');

  assert.equal(customNode.tag, 'Custom');
  assert.equal(customNode.customTypeId, 1);
  assert.equal(customNode.payload, '{"chart":"spark"}');
  assert.deepEqual(customNode.floats, [1.5, 2.25, 3.75]);
});

// The same bytes as the Rust writer: bake-core/src/baked/handler_tests.rs.
test('a row keeps every handler bit', () => {
  const encode = (handlers: number) => encodeBaked({ children: [{ kind: TAG_ID.View, handlers, children: [] }] });
  for (let bit = 0; bit < 24; bit++) {
    assert.equal(decodeBaked(encode(1 << bit)).roots[0].handlers, 1 << bit);
  }
  const bytes = encode(HANDLER_BUTTON | HANDLER_WHEEL | HANDLER_SCROLL | HANDLER_PRESS);
  assert.deepEqual([...bytes.subarray(HEADER_SIZE, HEADER_SIZE + 4)], [TAG_ID.View, 0x82, 0x03, 0x00]);
  assert.deepEqual(decodeBaked(bytes).roots[0].handlerNames, ['press', 'scroll', 'wheel', 'button']);
  assert.throws(() => encode(1 << 24), RangeError);
});

test('an older file loads with the handlers it stored', () => {
  const bytes = readFileSync(resolve(process.cwd(), 'docs/public/studio/samples/product-detail.baked'));
  const { header, nodes } = decodeBaked(bytes);
  const stored = nodes.map((_, i) => {
    const row = header.nodesOffset + i * NODE_ROW_SIZE;
    assert.equal(bytes[row + 1], 0);
    return bytes.readUInt16LE(row + 2);
  });
  assert.ok(stored.some((mask) => mask !== 0));
  assert.deepEqual(
    nodes.map((node) => node.handlers),
    stored,
  );
});

test('rejects malformed buffers with Rust-equivalent BakedDecodeError codes', () => {
  const valid = encodeBaked(sampleTree(), { hbcIdentity: 0xabcdefn, cssSource: '.a{}' });
  const mutate = (fn: (copy: Uint8Array, dv: DataView) => void) => {
    const copy = new Uint8Array(valid);
    const dv = new DataView(copy.buffer);
    fn(copy, dv);
    return copy;
  };
  const expectVariant = (buf: Uint8Array, variant: string, opts?: { expectedHbcIdentity?: bigint }) => {
    assert.throws(
      () => decodeBaked(buf, opts),
      (err: unknown) => err instanceof BakedDecodeError && err.variant === variant,
      `expected ${variant}`,
    );
  };

  expectVariant(new Uint8Array(10), BAKED_ERROR.TooShort.variant);
  expectVariant(
    mutate((_, dv) => dv.setUint32(0, 0xdeadbeef, true)),
    BAKED_ERROR.BadMagic.variant,
  );
  // A newer bundle on this host, and an older one.
  for (const version of [99, BAKED_VERSION - 1]) {
    expectVariant(
      mutate((_, dv) => dv.setUint16(4, version, true)),
      BAKED_ERROR.BadVersion.variant,
    );
  }
  expectVariant(
    mutate((_, dv) => dv.setUint16(12, 99, true)),
    BAKED_ERROR.BadStyleSchema.variant,
  );
  expectVariant(
    mutate((_, dv) => dv.setUint16(14, 3, true)),
    BAKED_ERROR.BadKindTable.variant,
  );
  expectVariant(valid, BAKED_ERROR.HbcMismatch.variant, { expectedHbcIdentity: 0x9999n });
  expectVariant(
    mutate((_, dv) => dv.setUint32(36, dv.getUint32(36, true) + 1, true)),
    BAKED_ERROR.BadAlignment.variant,
  );
  expectVariant(
    mutate((_, dv) => dv.setUint32(8, 100000, true)),
    BAKED_ERROR.OutOfBounds.variant,
  );
  expectVariant(
    mutate((buf, dv) => {
      const nodesOffset = dv.getUint32(32, true);
      buf[nodesOffset] = 14;
    }),
    BAKED_ERROR.BadKind.variant,
  );
  expectVariant(
    mutate((_, dv) => {
      const nodesOffset = dv.getUint32(32, true);
      dv.setUint32(nodesOffset + 4, 0, true); // node #0 parent = 0 >= self
    }),
    BAKED_ERROR.BadParentOrder.variant,
  );
  expectVariant(
    mutate((_, dv) => {
      const stylesOffset = dv.getUint32(36, true);
      dv.setUint16(stylesOffset, 999, true);
    }),
    BAKED_ERROR.BadStyleKey.variant,
  );
  expectVariant(
    mutate((buf, dv) => {
      const stylesOffset = dv.getUint32(36, true);
      buf[stylesOffset + 2] = 99;
    }),
    BAKED_ERROR.BadStyleUnit.variant,
  );
  expectVariant(
    mutate((buf, dv) => {
      const cssOffset = dv.getUint32(60, true);
      buf[cssOffset] = 0xff;
      buf[cssOffset + 1] = 0xfe;
    }),
    BAKED_ERROR.BadUtf8.variant,
  );
});

test('validates the kind table of checked-in Bake Studio .baked sample files', () => {
  const samples = [
    resolve(process.cwd(), 'docs/public/studio/samples/norrow/frame.baked'),
    resolve(process.cwd(), 'docs/public/studio/samples/ios-swiftui.baked'),
    resolve(process.cwd(), 'docs/public/studio/samples/product-detail.baked'),
  ];
  for (const samplePath of samples) {
    if (!existsSync(samplePath)) continue;
    const bytes = readFileSync(samplePath);
    if (bytes.readUInt16LE(14) !== 4) {
      assert.throws(
        () => decodeBaked(bytes),
        (e) => e instanceof BakedDecodeError && e.variant === 'BadKindTable',
      );
      continue;
    }
    const decoded = decodeBaked(bytes);
    assert.equal(decoded.header.magic, BAKED_MAGIC);
    assert.ok(decoded.nodes.length > 0, `${samplePath} should contain nodes`);
    assert.ok(decoded.roots.length > 0, `${samplePath} should contain root nodes`);
  }
});

test('rejects out-of-range kinds before they can wrap to a valid byte', () => {
  for (const kind of [-1, 14, 256, 0.5, NaN])
    assert.throws(() => encodeBaked({ children: [{ kind }] }), /Unknown baked kind/);
  assert.throws(() => encodeBaked({ children: [{ kind: 12, customTypeId: 65536 }] }), /Invalid baked custom type/);
  const bytes = encodeBaked({ children: Array.from({ length: 14 }, (_, kind) => ({ kind })) });
  assert.deepEqual(
    decodeBaked(bytes).nodes.map((n) => n.kind),
    Array.from({ length: 14 }, (_, i) => i),
  );
});

test('encodeBaked refuses a style count above 16 bits instead of cutting it', () => {
  const treeWith = (count: number) => ({
    children: [{ kind: TAG_ID.View, styles: Array.from({ length: count }, (_, key) => [key % 100, 1, UNIT_POINT]) }],
  });
  assert.equal(decodeBaked(encodeBaked(treeWith(0xffff))).nodes[0].styles.length, 0xffff);
  assert.throws(() => encodeBaked(treeWith(0x10000)), /baked style count 65536 does not fit in 16 bits/);
});
