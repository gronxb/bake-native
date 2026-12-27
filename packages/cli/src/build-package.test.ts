import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { refuseOwnViews } from './build-package.ts';

test("a package refuses the app's own native views, shown or not, and names each view and the way out", () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-own-views-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const refuse = (command: string, target: string) => () => refuseOwnViews(command, root, target);
  assert.doesNotThrow(refuse('bake package ios', 'ios'), 'the views of the host are no problem');

  mkdirSync(join(root, 'native/views/gauge/apple'), { recursive: true });
  const spec = "import type { NativeView } from '@bake-native/core';\nexport interface Gauge extends NativeView {}\n";
  writeFileSync(join(root, 'native/views/Gauge.native.ts'), spec);
  assert.doesNotThrow(refuse('bake package ios', 'ios'), 'a view without code for the target is not in the binary');

  writeFileSync(join(root, 'native/views/gauge/apple/Gauge.swift'), 'final class GaugeView: GaugeViewSpec {}\n');
  mkdirSync(join(root, 'native/views/gauge/android'), { recursive: true });
  writeFileSync(join(root, 'native/views/gauge/android/Gauge.kt'), 'class GaugeView : GaugeViewSpec()\n');
  for (const [command, target] of [
    ['bake package ios', 'ios'],
    ['bake package spm', 'ios'],
    ['bake package android', 'android'],
  ] as const)
    assert.throws(refuse(command, target), (error: Error) => {
      assert.ok(error.message.startsWith(`${command}: the app has its own native views (Gauge)`), error.message);
      assert.match(error.message, /Remove from native\/views .*: Gauge\.native\.ts\./);
      return true;
    });
});
