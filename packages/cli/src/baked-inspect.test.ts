import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  BAKED_PARAM_END,
  BAKED_PARAM_SEP,
  BAKED_PARAM_START,
  CUSTOM_TYPE,
  HANDLER_PRESS,
  STYLE_KEY,
  TAG_ID,
  UNIT_AUTO,
  UNIT_FR,
  UNIT_PERCENT,
  UNIT_POINT,
  computeHbcIdentity,
  encodeBaked,
} from '@bake-native/core/host';
import { sha256 } from './native-chunks.ts';
import {
  analyzeBakedBuffer,
  formatBakedReport,
  inspectBakedPath,
  reportHasFailures,
  serializeBakedReport,
} from './baked-inspect.ts';
import { formatArgbHex, formatBakedText, formatBytes, formatStyleValue } from './baked-style-format.ts';

test('formats colors, enums, units, params, and byte sizes', () => {
  assert.equal(formatArgbHex(0xffffffff), '#ffffff');
  assert.equal(formatArgbHex(0x80ff00aa), '#ff00aa80');
  assert.equal(
    formatStyleValue({ name: 'backgroundColor', unit: UNIT_POINT, unitName: 'pt', value: 0xff112233 }),
    '#112233',
  );
  assert.equal(
    formatStyleValue({ name: 'backgroundColor', unit: UNIT_AUTO, unitName: 'auto', value: 0 }),
    'currentColor',
  );
  assert.equal(formatStyleValue({ name: 'borderColor', unit: UNIT_AUTO, unitName: 'auto', value: 0 }), 'currentColor');
  assert.equal(formatStyleValue({ name: 'flexDirection', unit: UNIT_POINT, unitName: 'pt', value: 1 }), 'column');
  const aligned = [0, 0.25, 0.5, 1, 2, 2.25, 2.5, 3].map((value) => {
    return formatStyleValue({ name: 'textAlign', unit: UNIT_POINT, unitName: 'pt', value });
  });
  assert.deepEqual(aligned, ['left or start', 'start', 'left', 'center', 'right or end', 'end', 'right', 'justify']);
  assert.equal(formatStyleValue({ name: 'justifySelf', unit: UNIT_POINT, unitName: 'pt', value: 3 }), 'end');
  assert.equal(formatStyleValue({ name: 'justifySelf', unit: UNIT_POINT, unitName: 'pt', value: 10 }), 'left');
  assert.equal(formatStyleValue({ name: 'width', unit: UNIT_PERCENT, unitName: '%', value: 50 }), '50%');
  assert.equal(formatStyleValue({ name: 'height', unit: UNIT_AUTO, unitName: 'auto', value: 0 }), 'auto');
  assert.equal(formatStyleValue({ name: 'lineHeight', unit: UNIT_AUTO, unitName: 'auto', value: 0 }), 'normal');
  assert.equal(formatStyleValue({ name: 'lineHeight', unit: UNIT_FR, unitName: 'fr', value: 1.5 }), '1.5');
  assert.equal(formatStyleValue({ name: 'lineHeight', unit: UNIT_POINT, unitName: 'pt', value: 24 }), '24pt');
  assert.equal(formatStyleValue({ name: 'fontWeight', unit: UNIT_POINT, unitName: 'pt', value: 700 }), '700');
  assert.equal(formatStyleValue({ name: 'paddingTop', unit: UNIT_POINT, unitName: 'pt', value: 16 }), '16pt');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(
    formatBakedText(`Hello ${BAKED_PARAM_START}user${BAKED_PARAM_SEP}Guest${BAKED_PARAM_END}!`),
    'Hello ${param:user|Guest}!',
  );
});

test('only JSON-backed Custom subtypes report invalid payloads', () => {
  const children = [CUSTOM_TYPE.Header, CUSTOM_TYPE.TabBar, CUSTOM_TYPE.SwiftUi, CUSTOM_TYPE.Chart, 101].map(
    (customTypeId) => ({ kind: TAG_ID.Custom, customTypeId, customPayload: 'not JSON', children: [] }),
  );
  const report = analyzeBakedBuffer(encodeBaked({ children }));
  assert.deepEqual(
    report.diagnostics.filter((d) => d.code === 'invalid-payload-json').map((d) => d.nodeIndex),
    [0, 1, 2],
  );
});

test('diagnoses missing CSS, empty tree, empty param fallback, invalid SwiftUi JSON, and HBC mismatch', () => {
  const emptyBuf = encodeBaked({ children: [] }, { hbcIdentity: 0n });
  const emptyReport = analyzeBakedBuffer(emptyBuf);
  assert.equal(emptyReport.valid, true);
  assert.ok(emptyReport.diagnostics.some((d) => d.code === 'empty-tree'));
  assert.ok(emptyReport.diagnostics.some((d) => d.code === 'hbc-identity-zero'));
  assert.equal(reportHasFailures(emptyReport, false), false);
  assert.equal(reportHasFailures(emptyReport, true), true);

  const tree = {
    children: [
      {
        kind: TAG_ID.View,
        className: 'flex-1 p-4',
        children: [
          {
            kind: TAG_ID.Text,
            text: `Hi ${BAKED_PARAM_START}id${BAKED_PARAM_SEP}${BAKED_PARAM_END}`,
            children: [],
          },
          {
            kind: TAG_ID.Custom,
            customTypeId: CUSTOM_TYPE.SwiftUi,
            customPayload: '{broken-json',
            children: [],
          },
        ],
      },
    ],
  };
  const buf = encodeBaked(tree, { hbcIdentity: 0x1111n, cssSource: '' });
  const rep = analyzeBakedBuffer(buf, { expectedHbcIdentity: 0x2222n });
  assert.equal(rep.ok, false);
  assert.equal(rep.pairing.hbcMatched, false);
  const codes = new Set(rep.diagnostics.map((d) => d.code));
  assert.ok(codes.has('HbcMismatch'));
  assert.ok(codes.has('missing-css'));
  assert.ok(codes.has('empty-param-fallback'));
  assert.ok(codes.has('invalid-payload-json'));
  assert.equal(reportHasFailures(rep, false), true);
});

test('inspects single file, node drill-down, filter, CSS, and bundle directory with manifest + app.hbc', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-inspect-baked-'));
  try {
    const iosDir = join(dir, 'ios');
    mkdirSync(join(iosDir, 'frames'), { recursive: true });

    const hbcBytes = new Uint8Array(64).fill(0x5a);
    writeFileSync(join(iosDir, 'app.hbc'), hbcBytes);
    const hbcIdentity = computeHbcIdentity(hbcBytes);

    const homeBytes = encodeBaked(
      {
        children: [
          {
            kind: TAG_ID.View,
            className: 'screen',
            styles: [[STYLE_KEY.flexDirection, 1, UNIT_POINT]],
            children: [
              {
                kind: TAG_ID.Text,
                className: 'title',
                text: 'Welcome Home',
                styles: [[STYLE_KEY.color, 0xff112233, UNIT_POINT]],
                children: [],
              },
              {
                kind: TAG_ID.View,
                handlers: HANDLER_PRESS,
                attrs: new Map([['testid', 'go-btn']]),
                children: [{ kind: TAG_ID.Text, text: 'Go', children: [] }],
              },
            ],
          },
        ],
      },
      { cssSource: '.screen { flex: 1; }\n.title { font-size: 20px; }', hbcIdentity, refWidth: 393, refHeight: 852 },
    );

    writeFileSync(join(iosDir, 'frame.baked'), homeBytes);
    writeFileSync(join(iosDir, 'frames', 'home.baked'), homeBytes);
    const homeHash = sha256(homeBytes);

    writeFileSync(
      join(iosDir, 'manifest.json'),
      JSON.stringify({
        target: 'ios',
        defaultScreen: 'home',
        frame: { file: 'frame.baked', target: 'ios' },
        screens: {
          home: { file: 'frames/home.baked', target: 'ios' },
          profile: { baked: false },
        },
        files: {
          'frame.baked': homeHash,
          'frames/home.baked': homeHash,
        },
      }),
    );

    // Single file inspection auto-discovers sibling app.hbc and manifest.json
    const fileReport = inspectBakedPath(join(iosDir, 'frame.baked'));
    assert.equal(fileReport.kind, 'file');
    assert.equal(fileReport.ok, true);
    assert.equal(fileReport.pairing.hbcMatched, true);
    assert.equal(fileReport.pairing.manifestMatched, true);

    const text = formatBakedReport(fileReport, { styles: true, css: true });
    assert.match(text, /app\.hbc .* matched/);
    assert.match(text, /manifest sha256 ok/);
    assert.match(text, /#0 View \.screen/);
    assert.match(text, /#1 Text \.title "Welcome Home" \{ color:#112233 \}/);
    assert.match(text, /#2 View \[press\] testid="go-btn"/);
    assert.match(text, /Embedded CSS/);

    const filtered = formatBakedReport(fileReport, { filter: 'go-btn' });
    assert.match(filtered, /\* #2 View/);
    assert.doesNotMatch(filtered, /Welcome Home/);

    const nodeOut = formatBakedReport(fileReport, { node: 1 });
    assert.match(nodeOut, /Node #1 <Text>/);
    assert.match(nodeOut, /color: #112233/);

    const serialized = serializeBakedReport(fileReport) as any;
    assert.equal(serialized.ok, true);
    assert.equal(serialized.tree[0].tag, 'View');
    assert.equal(serialized.tree[0].children[0].styles.color, '#112233');

    // Bundle dir inspection
    const bundleReport = inspectBakedPath(iosDir);
    assert.equal(bundleReport.kind, 'bundle');
    assert.equal(bundleReport.ok, true);
    const bundleText = formatBakedReport(bundleReport);
    assert.match(bundleText, /frame\.baked/);
    assert.match(bundleText, /frames\/home\.baked/);
    assert.match(bundleText, /profile\s+dynamic \(bake: false\)/);

    // Parent dist/ dir auto-discovers ios bundle
    const distReport = inspectBakedPath(dir);
    assert.equal(distReport.kind, 'bundle');
    assert.equal(distReport.target, 'ios');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
