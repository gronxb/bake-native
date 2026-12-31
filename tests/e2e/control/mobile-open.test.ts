import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'vitest';

// Check the installed engine, not the patch text. This pin and its internal test seam go away
// together when the mobile engine can keep the real Android keyboard on every open.
const dist = dirname(createRequire(import.meta.url).resolve('@e2e-dev/mobile'));
const app = 'com.bakenative.examples.brownfield';

test('review the Android keyboard patch on every mobile engine update', () => {
  const installed = JSON.parse(readFileSync(join(dist, '../package.json'), 'utf8'));
  const declared = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
  assert.equal(declared.devDependencies['@e2e-dev/mobile'], '0.13.1');
  assert.equal(installed.version, '0.13.1');
});

for (const platform of ['android', 'ios'] as const) {
  test(`${platform} warm-up, relaunch and link keep the device keyboard`, async () => {
    const { AgentDeviceSurface } = await import(pathToFileURL(join(dist, 'surface.js')).href);
    const opens: unknown[] = [];
    const client = {
      devices: { boot: async () => ({ id: 'test', device: 'phone' }) },
      command: { prepare: async () => ({}) },
      apps: {
        open: async (args: unknown) => {
          opens.push(args);
          return { appBundleId: app };
        },
      },
    };
    const surface = new AgentDeviceSurface({ platform, device: 'phone' }, () => client);
    const signal = new AbortController().signal;
    const info = { targetName: platform, app: { bundleId: app }, workerSlot: 0, env: {}, signal, log() {} };
    await surface.pool.warm(0, [{ device: 'phone' }], info, false);
    await surface.init(info);
    await surface.openApp(app, { relaunch: true }, signal);
    const url = new URL('bakenative://catalog');
    await surface.openLink(url, app, signal);
    const expected = { app, platform, device: 'phone', ...(platform === 'android' ? { testIme: false } : {}) };
    assert.deepEqual(opens, [expected, { ...expected, relaunch: true }, { ...expected, url: url.href }]);
  });
}
