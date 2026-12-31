import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { prebuiltHostWarning } from './desktop-installed.ts';

const VIEW = "import type { NativeView } from '@bake-native/core';\nexport interface Gauge extends NativeView {}\n";

function app(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-desktop-installed-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'native/gauge'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'native/gauge', name), text);
  return root;
}

test('an app with a Rust view hears before `bake package` that the prebuilt host cannot take it', () => {
  const root = app({ 'Gauge.native.ts': VIEW, 'gauge.rs': 'pub fn definition() -> ViewDefinition {}\n' });
  const warning = prebuiltHostWarning(root, 'windows');
  assert.match(warning ?? '', /^this app has custom Rust desktop view\(s\): Gauge\. /);
  assert.match(warning ?? '', /bake package windows` stops: pass `--bakenative <checkout>`/);
});

test('a view without Rust code, or no native part at all, gives no warning', () => {
  assert.equal(prebuiltHostWarning(app({ 'Gauge.native.ts': VIEW, 'Gauge.ios.swift': 'import UIKit\n' }), 'mac'), null);
  assert.equal(prebuiltHostWarning(app({}), 'windows'), null);
});
