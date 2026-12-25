// Unit tests of the Android e2e helpers, with no device: the parity5 host's intents and bundle
// pushes over a fake adb, the display settle, and the uiautomator tree the a11y test reads.
//   node --test tests/e2e/android/android.test.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { createAdb } from '@bake-native/testing/adb';
import { androidLines, openSheet, parseUiautomator, providerVisibility, rangeProblems } from '../a11y/android-tree.ts';
import { focusedWindow, isTestApp } from './focus.ts';
import { EmulatorFault, extras, parity5Host } from '../parity5/android-host.ts';

/** A fake adb: records every call, answers `answer(args)` (a string, Buffer or Error). */
function fakeAdb(answer = () => '') {
  const calls = [];
  const exec = async (_file, args) => {
    calls.push(args.slice(2).join(' '));
    const a = answer(args.slice(2));
    if (a instanceof Error) throw a;
    return { stdout: Buffer.from(a ?? ''), stderr: Buffer.alloc(0) };
  };
  return { adb: createAdb({ serial: 'emulator-5610', exec, env: {} }), calls };
}

test('the Android page and platform bar come from the same focused display frame', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity-display-'));
  try {
    const img = new PNG({ width: 3, height: 4 });
    for (let i = 0; i < img.data.length; i++) img.data[i] = i;
    const { adb, calls } = fakeAdb((args) =>
      args[0] === 'exec-out' ? PNG.sync.write(img) : 'mCurrentFocus=Window{12 u0 com.bakenative.demo/.Parity5Activity}',
    );
    const page = join(dir, 'page.png');
    const screen = join(dir, 'screen.png');
    const display = join(dir, 'display.png');
    await parity5Host(adb).capture(page, [1, 2, 2, 1], display, { file: screen, rect: [1, 1, 2, 2] });
    assert.deepEqual(PNG.sync.read(readFileSync(page)).data, img.data.subarray(28, 36));
    assert.deepEqual(
      PNG.sync.read(readFileSync(screen)).data,
      Buffer.concat([img.data.subarray(16, 24), img.data.subarray(28, 36)]),
    );
    assert.deepEqual(PNG.sync.read(readFileSync(display)).data, img.data);
    assert.equal(calls.filter((cmd) => cmd.includes('screencap')).length, 1);
    assert.equal(calls.filter((cmd) => cmd.includes('mCurrentFocus')).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parity5 host: a picture of another size than the display was set to is not judged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity-scaled-'));
  try {
    let size = [3, 4];
    const { adb } = fakeAdb((args) => {
      if (args[0] === 'exec-out') return PNG.sync.write(new PNG({ width: size[0], height: size[1] }));
      if (args.join(' ').includes('wm size; wm density')) return 'Override size: 3x4\nPhysical density: 420';
      return 'mCurrentFocus=Window{12 u0 com.bakenative.demo/.Parity5Activity}';
    });
    const p5 = parity5Host(adb);
    const page = join(dir, 'page.png');
    await p5.setDisplay({ display: [3, 4], density: null });
    await p5.capture(page, [0, 0, 3, 4]);
    // Android 9: the whole screen, which is large enough to cut the page's rect out of the wrong place.
    size = [6, 9];
    await assert.rejects(
      p5.capture(page, [0, 0, 3, 4]),
      /not judged: the picture is 6×9, the display was set to 3×4/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parity5 host: a capture waits for the system bars to stand still, for a limited time', async () => {
  let shots = 0;
  let fades = 3;
  const { adb } = fakeAdb(() => {
    const img = new PNG({ width: 3, height: 4 });
    img.data[0] = Math.min(shots++, fades); // in the top bar
    img.data[(2 * 3 + 1) * 4] = shots; // on the page: never still
    return PNG.sync.write(img);
  });
  const p5 = parity5Host(adb);
  await p5.stillBars([0, 1, 0, 1]);
  assert.equal(shots, 5);
  fades = Infinity;
  await assert.rejects(p5.stillBars([0, 1, 0, 1], 900), /not judged: the system bars still change after 900 ms/);
  await assert.rejects(p5.stillBars(undefined), /does not say where the system bars are/);
});

for (const before of ['null', 'confirmed', 'other'])
  test(`parity5 host: no "Viewing full screen" on an emulator, and the setting is ${before} again`, async () => {
    let value = before;
    const { adb, calls } = fakeAdb((args) => {
      const put = /settings (put|delete) secure immersive_mode_confirmations ?'?(\w*)/.exec(args.join(' '));
      if (put) value = put[1] === 'put' ? put[2] : 'null';
      return args.join(' ').includes('settings get') ? `${value}\n` : '';
    });
    const p5 = parity5Host(adb);
    assert.equal(await p5.withoutFullScreenMessage(async () => value), 'confirmed');
    assert.equal(value, before);
    const failed = p5.withoutFullScreenMessage(async () => {
      throw new Error('the cell failed');
    });
    await assert.rejects(failed, /the cell failed/);
    assert.equal(value, before);
    const stop = calls.findLastIndex((c) => c.includes('force-stop'));
    assert.ok(stop >= 0 && stop < calls.findLastIndex((c) => /settings (put|delete)/.test(c)));
  });

// The Settings lines are copied from an emulator of each level, the others have the same form.
// API 34 has mCurrentFocus in `dumpsys window displays` only, API 28 in `dumpsys window windows` only.
const SETTINGS = {
  28: 'Window{f9a339 u0 com.android.settings/com.android.settings.Settings}',
  34: 'Window{48c2496 u0 com.android.settings/com.android.settings.homepage.SettingsHomepageActivity}',
};
const PAGE = 'Window{12 u0 com.bakenative.demo/com.bakenative.demo.Parity5Activity}';
const TEST_HOST = { pkg: 'com.bakenative.demo', activity: 'Parity5Activity' };
for (const api of [28, 34])
  for (const [what, focus, window, ours] of [
    ['the test app', PAGE, PAGE, true],
    ['another app', SETTINGS[api], SETTINGS[api], false],
    ['nothing', 'null', '', false],
  ])
    test(`the focused window on API ${api}: ${what}`, async () => {
      const { adb, calls } = fakeAdb((args) => {
        const section = /^shell dumpsys window (\w+) \| grep mCurrentFocus/.exec(args.join(' '))?.[1];
        if (section === (api === 34 ? 'displays' : 'windows')) return `  mCurrentFocus=${focus}\n`;
        // Must never be read: `windows` after an answer of `displays`, or the state at the last ANR.
        return section === 'displays' ? '' : `  mCurrentFocus=${PAGE.replace('12', '99')}\n`;
      });
      const focused = await focusedWindow(adb);
      assert.equal(focused, window);
      assert.equal(isTestApp(focused, TEST_HOST), ours);
      assert.equal(calls.length, api === 34 ? 1 : 2);
    });

test('intent extras: strings quoted, booleans as --ez, unset ones left out', () => {
  assert.equal(
    extras({ bundle: 'parity5/bundles/app-starter', hold: true, frames: false, size: undefined, scheme: "it's" }),
    "--es bundle 'parity5/bundles/app-starter' --ez hold true --ez frames false --es scheme 'it'\\''s'",
  );
});

test('parity5 host: start, next, waitFile and an error.json from the activity', async () => {
  let listing = '';
  const { adb, calls } = fakeAdb((args) => {
    const cmd = args.join(' ');
    if (cmd.includes('ls files/parity5/out/c')) return listing;
    if (cmd.includes('cat files/parity5/out/c/hydrated.json')) return '{"phase":"adopted"}';
    if (cmd.includes('cat files/parity5/out/c/error.json')) return '{"error":"no bundle"}';
    return '';
  });
  const p5 = parity5Host(adb);
  await p5.start({ bundle: 'parity5/bundles/v', out: 'parity5/out/c', hold: false });
  assert.match(
    calls.at(-1),
    /^shell am start -W -n com\.bakenative\.demo\/\.Parity5Activity --es bundle 'parity5\/bundles\/v' --es out 'parity5\/out\/c' --ez hold false$/,
  );
  await p5.next();
  assert.match(calls.at(-1), /am broadcast -a com\.bakenative\.parity5\.NEXT -p com\.bakenative\.demo/);
  listing = 'snapshot.json\nhydrated.json';
  assert.deepEqual(await p5.waitFile('parity5/out/c', 'hydrated.json', 1000), { phase: 'adopted' });
  listing = 'error.json';
  await assert.rejects(p5.waitFile('parity5/out/c', 'hydrated.json', 1000), /host: no bundle/);
});

test("parity5 host: a display change waits until the window manager reports it, else it is the emulator's fault", async () => {
  let report = 'Physical size: 1080x2400\nOverride size: 1640x2600\nPhysical density: 420\nOverride density: 320';
  const { adb, calls } = fakeAdb((args) => (args.join(' ').includes('wm size; wm density') ? report : ''));
  const p5 = parity5Host(adb);
  assert.ok((await p5.setDisplay({ display: [1640, 2600], density: 320 })) >= 0);
  assert.ok(calls.includes('shell wm size 1640x2600') && calls.includes('shell wm density 320'));
  // The same display again: nothing to do.
  const n = calls.length;
  assert.equal(await p5.setDisplay({ display: [1640, 2600], density: 320 }), 0);
  assert.equal(calls.length, n);
  // Back to the AVD's own display: no override may be left.
  report = 'Physical size: 1080x2400\nPhysical density: 420';
  await p5.setDisplay({ display: null, density: null });
  assert.ok(calls.includes('shell wm size reset') && calls.includes('shell wm density reset'));
  assert.ok(new EmulatorFault('x') instanceof Error);
});

const DUMP = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node class="android.widget.FrameLayout" text="" content-desc="" resource-id="" package="com.bakenative.demo" bounds="[0,0][1080,2400]">
  <node class="com.bakenative.BakeNativeView" text="" content-desc="" resource-id="" package="com.bakenative.demo" bounds="[0,145][1080,2336]">
    <node class="android.widget.TextView" text="Tasks" content-desc="" resource-id="" bounds="[0,145][1080,200]" />
    <node class="android.widget.Button" text="" content-desc="Add &amp; save" resource-id="com.bakenative.demo:id/add" bounds="[0,200][1080,260]" />
    <node class="android.view.ViewGroup" text="" content-desc="Items" resource-id="" bounds="[0,260][1080,400]">
      <node class="android.widget.TextView" text="First" content-desc="" resource-id="" bounds="[0,260][1080,300]" />
    </node>
  </node>
</node></hierarchy>`;

test('uiautomator dump -> lines below the provider host, entities decoded, ids short', () => {
  const tree = parseUiautomator(DUMP);
  assert.equal(tree[0].children[0].children[1].desc, 'Add & save');
  const provider = { bounds: [0, 145, 1080, 2336], children: [{ id: 1 }, { id: 2 }, { id: 3 }] };
  assert.deepEqual(androidLines(tree, provider), [
    { depth: 0, role: 'TextView', name: 'Tasks', id: '' },
    { depth: 0, role: 'Button', name: 'Add & save', id: 'add' },
    { depth: 0, role: 'ViewGroup', name: 'Items', id: '' },
    { depth: 1, role: 'TextView', name: 'First', id: '' },
  ]);
  assert.throws(() => androidLines(tree, { bounds: [1, 2, 3, 4], children: [] }), /no node matches the provider host/);
});

test('provider checks: visibility, RangeInfo against the core, the open sheet', () => {
  const provider = {
    id: 0,
    children: [
      { id: 4, visible: false },
      { id: 5, range: [0, 10, 3] },
      { id: 6, range: [0, 10, 3], view: true },
    ],
  };
  assert.deepEqual(
    [...providerVisibility(provider)],
    [
      [0, true],
      [4, false],
      [5, true],
      [6, true],
    ],
  );
  const core = {
    id: 0,
    children: [
      { id: 5, range: { min: 0, max: 10, now: 4 } },
      { id: 6, range: { min: 0, max: 1, now: 0 } },
    ],
  };
  const r = rangeProblems(core, provider);
  assert.equal(r.checked, 1);
  assert.match(r.problems[0], /range of node 5/);
  const dialog = { role: 'dialog', states: { modal: true }, children: [] };
  assert.equal(openSheet({ children: [{ role: 'main', children: [dialog] }] }), dialog);
  assert.equal(openSheet({ children: [{ role: 'dialog', children: [] }] }), null);
});
