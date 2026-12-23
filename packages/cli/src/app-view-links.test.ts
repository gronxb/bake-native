import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appViewModules, appViewSignatures } from '@bake-native/codegen';
import { onTestFinished, test } from 'vitest';
import { linkedAppViews, splitRequiredViews } from './app-view-links.ts';

/** An app with an iOS view for each name; the value is the type of its prop. */
function app(views: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-linked-views-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, type] of Object.entries(views)) {
    const dir = join(root, 'native', name.toLowerCase());
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${name}.native.ts`),
      `import type { NativeView } from '@bake-native/core';\nexport interface ${name} extends NativeView { value?: ${type} }\n`,
    );
    writeFileSync(join(dir, `${name}.ios.swift`), '');
  }
  const signatures = appViewSignatures(appViewModules(root));
  const bundle = (...names: string[]) => ({
    file: join(root, 'dist/ios/manifest.json'),
    manifest: { requires: { views: Object.fromEntries(names.map((n) => [n, signatures[n]])) } },
  });
  return { root, signatures, bundle };
}
const linked = (result: ReturnType<typeof linkedAppViews>) => result.sources.map((s) => s.module).sort();

test('splits required views into the app’s own and the generated ones', () => {
  assert.deepEqual(splitRequiredViews({ Video: '1', Swatch: '2' }, new Set(['Swatch', 'Dial'])), {
    own: ['Swatch'],
    generated: ['Video'],
  });
  assert.deepEqual(splitRequiredViews(undefined, new Set(['Swatch'])), { own: [], generated: [] });
});

test('a host registers all views of its root, and of another app only those its bundle shows', () => {
  const host = app({ Swatch: 'string', Dial: 'string' });
  const guest = app({ Gauge: 'string', Hidden: 'string' });
  const result = linkedAppViews(
    host.root,
    [host.root, guest.root],
    [host.bundle('Swatch'), guest.bundle('Gauge')],
    'ios',
  );
  assert.deepEqual(linked(result), ['Dial', 'Gauge', 'Swatch']);
  assert.deepEqual([...result.names].sort(), ['Gauge', 'Swatch']);
});

test('two apps can share a view, but not two specs under one name', () => {
  const host = app({ Swatch: 'string' });
  const same = app({ Swatch: 'string' });
  const shared = linkedAppViews(host.root, [same.root], [host.bundle('Swatch'), same.bundle('Swatch')], 'ios');
  assert.deepEqual(linked(shared), ['Swatch']);
  const other = app({ Swatch: 'number' });
  assert.throws(
    () => linkedAppViews(host.root, [other.root], [host.bundle('Swatch')], 'ios'),
    /view Swatch: two apps declare different specs/,
  );
});

test('a bundle built with an older spec is refused with both signatures', () => {
  const host = app({ Swatch: 'string' });
  const old = { file: 'old.json', manifest: { requires: { views: { Swatch: '0000000000000000' } } } };
  assert.throws(
    () => linkedAppViews(host.root, [], [old], 'ios'),
    new RegExp(`old.json requires Swatch signature 0000000000000000.*provides ${host.signatures.Swatch}`),
  );
});
