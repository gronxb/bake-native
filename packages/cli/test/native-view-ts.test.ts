import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  parseViewSpec,
  parseViewSpecTs,
  viewFiles,
  viewSpecJson,
  viewSpecTs,
} from '@bake-native/codegen';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

// The spec drives the wire signature shared by the host and the bundle. Converting it to JSON and
// back must keep that contract, including the app view’s generated bake-* element name.
for (const [p, signature] of [
  ['packages/core/src/views/Video.native.ts', 'ae26a0af39526134'],
  ['examples/native-view/native/views/Swatch.native.ts', '3d364152c4706654'],
]) {
  test(`${p}: the same view as its JSON spec (signature ${signature}), both ways`, () => {
    const text = readFileSync(join(repo, p), 'utf8');
    const fromTs = parseViewSpecTs(text, 'x.native.ts');
    assert.equal(fromTs.signature, signature);
    const fromJson = parseViewSpec(viewSpecJson(text, 'x.native.ts'), 'x.native.ts');
    assert.deepEqual(fromJson, fromTs);
    const again = parseViewSpecTs(viewSpecTs(viewSpecJson(text, 'x.native.ts')), 'x.native.ts');
    assert.deepEqual(again, fromTs);
    assert.deepEqual(viewFiles(again), viewFiles(fromTs));
  });
}

test('the TypeScript form: props, events, commands, types and tags', () => {
  const ts = `import type { NativeView } from '@bake-native/core';

export type Fit = 'contain' | 'cover';
export interface Done { at: number }

/**
 * A map.
 * @role img
 * @size 320 200 reports
 */
export interface MapView extends NativeView {
  /** Where it looks. */
  center?: string;
  /** @default 'cover' */
  fit?: Fit;
  /** @default 3 */
  zoom?: number;
  /** @throttle 100 */
  onMove(event: Done): void;
  onIdle(): void;
  flyTo(center: string, zoom: number): Promise<void>;
}
`;
  const j = viewSpecJson(ts, 'MapView.native.ts');
  assert.deepEqual(j.size, { natural: [320, 200], reports: true });
  assert.equal(j.role, 'img');
  assert.deepEqual(j.types, { Fit: "'contain' | 'cover'", Done: '{ at: number }' });
  assert.deepEqual(j.props.fit, { type: 'Fit', default: 'cover' });
  assert.deepEqual(j.props.zoom, { type: 'number', default: 3 });
  assert.deepEqual(j.events.onMove, { payload: 'Done', throttleMs: 100 });
  assert.deepEqual(j.commands.flyTo, {
    parameters: [
      { name: 'center', type: 'string' },
      { name: 'zoom', type: 'number' },
    ],
    returns: 'void',
  });
  assert.equal(parseViewSpecTs(ts, 'MapView.native.ts').tag, 'bake-map-view');
});

test('mistakes name the line and what to write', () => {
  const view = (body) =>
    `import type { NativeView } from '@bake-native/core';\nexport interface V extends NativeView {\n${body}\n}\n`;
  assert.throws(() => viewSpecJson(view('  color: string;')), /color: a prop is optional/);
  assert.throws(() => viewSpecJson(view('  tap(): void;')), /tap: a command returns a Promise/);
  assert.throws(
    () => viewSpecJson(view('  onA(a: string, b: string): void;')),
    /onA: an event has at most one parameter/,
  );
  assert.throws(() => viewSpecJson("import x from 'y';\n"), /Import spec types from '@bake-native\/core'/);
  assert.throws(() => viewSpecJson('export interface A {}\n'), /no exported interface extends NativeView/);
  // parseViewSpec's own checks still apply (a box attribute as a prop).
  assert.throws(() => parseViewSpecTs(view('  style?: string;'), 'V.native.ts'), /style/);
  // @interactive and @permission validation.
  assert.throws(
    () =>
      viewSpecJson(
        `import type { NativeView } from '@bake-native/core';\n/** @interactive maybe */\nexport interface V extends NativeView {}\n`,
      ),
    /@interactive maybe/,
  );
  assert.throws(
    () =>
      viewSpecJson(
        `import type { NativeView } from '@bake-native/core';\n/** @permission */\nexport interface V extends NativeView {}\n`,
      ),
    /@permission needs a permission name/,
  );
});

test('@interactive and @permission tags round-trip through JSON and viewSpecTs', () => {
  const ts = `import type { NativeView } from '@bake-native/core';

/**
 * An interactive scanner view.
 * @role region
 * @size 320 240
 * @interactive
 * @permission microphone
 * @permission camera
 * @permission camera
 */
export interface ScannerView extends NativeView {
  /** @default true */
  active?: boolean;
}
`;
  const j = viewSpecJson(ts, 'ScannerView.native.ts');
  assert.equal(j.interactive, true);
  assert.deepEqual(j.permissions, ['camera', 'microphone']);

  const fromTs = parseViewSpecTs(ts, 'ScannerView.native.ts');
  assert.equal(fromTs.interactive, true);
  assert.deepEqual(fromTs.permissions, ['camera', 'microphone']);

  const roundTrippedTs = viewSpecTs(j);
  assert.match(roundTrippedTs, /@interactive/);
  assert.match(roundTrippedTs, /@permission camera/);
  assert.match(roundTrippedTs, /@permission microphone/);

  const again = parseViewSpecTs(roundTrippedTs, 'ScannerView.native.ts');
  assert.deepEqual(again, fromTs);
  assert.deepEqual(viewFiles(again), viewFiles(fromTs));
});

for (const name of ['WebView', 'CameraView', 'LottieView', 'MapView', 'BlurView']) {
  test(`packages/core/src/views/${name}.native.ts: round-trips cleanly through JSON and viewSpecTs`, () => {
    const p = `packages/core/src/views/${name}.native.ts`;
    const text = readFileSync(join(repo, p), 'utf8');
    const fromTs = parseViewSpecTs(text, `${name}.native.ts`);
    const json = viewSpecJson(text, `${name}.native.ts`);
    const fromJson = parseViewSpec(json, `${name}.native.ts`);
    assert.deepEqual(fromJson, fromTs);
    const again = parseViewSpecTs(viewSpecTs(json), `${name}.native.ts`);
    assert.deepEqual(again, fromTs);
    assert.deepEqual(viewFiles(again), viewFiles(fromTs));
  });
}
