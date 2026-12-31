// Unit tests of the Android e2e helpers, with no device: the parity5 host's intents and bundle
// pushes over a fake adb, the display settle, and the uiautomator tree the a11y test reads.
//   node --test tests/e2e/android/android.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { createAdb } from '@bake-native/testing/adb';
import { androidLines, openSheet, parseUiautomator, providerVisibility, rangeProblems } from '../a11y/android-tree.ts';
import { withHiddenErrorDialogs } from './hide-error-dialogs.ts';
import { focusedWindow, isTestApp } from './focus.ts';
import { EmulatorFault, extras, parity5Host } from '../parity5/android-host.ts';

/** A fake adb: records every call, answers `answer(args)` (a string, Buffer or Error). */
function fakeAdb(answer: (args: string[]) => string | Buffer | Error = () => '') {
  const calls: string[] = [];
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
      if (args[1] === 'wm size') return 'Physical size: 1080x2400';
      if (args[1] === 'wm density') return 'Physical density: 420';
      if (args.join(' ').includes('wm size; wm density')) return 'Override size: 3x4\nPhysical density: 420';
      return 'mCurrentFocus=Window{12 u0 com.bakenative.demo/.Parity5Activity}';
    });
    const p5 = parity5Host(adb);
    const page = join(dir, 'page.png');
    await p5.setDisplay({ display: [3, 4], density: null });
    await p5.capture(page, [0, 0, 3, 4]);
    // Android 9: the whole screen, which is large enough to cut the page's rect out of the wrong place.
    size = [6, 9];
    await assert.rejects(p5.capture(page, [0, 0, 3, 4]), /not judged: the picture is 6×9, the display was set to 3×4/);
    await p5.resetDisplay();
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

const tablet = { display: [1640, 2600], density: 320 };
const overrides = { size: '900x1800', density: '360' };
const defaults = { size: null, density: null };

function fakeDisplay(initial: { size: string | null; density: string | null }) {
  const state = { ...initial };
  const failures = new Map<string, Error>();
  const report = (key: 'size' | 'density') =>
    `Physical ${key}: ${key === 'size' ? '1080x2400' : '420'}` +
    (state[key] ? `\nOverride ${key}: ${state[key]}` : '');
  let polls = 0;
  const { adb, calls } = fakeAdb(([, cmd]) => {
    if (failures.has(cmd)) return failures.get(cmd);
    if (cmd === 'wm size; wm density') {
      // One stale report must restart the count of consecutive matches.
      if (++polls === 2) return 'Physical size: 1080x2400\nPhysical density: 420';
      return report('size') + '\n' + report('density');
    }
    if (cmd === getDialogs) return '0';
    if (cmd === hideDialogs || cmd === showDialogs || cmd.startsWith('am force-stop')) return '';
    const [, key, value] = cmd.split(' ');
    assert.ok(key === 'size' || key === 'density', cmd);
    if (!value) return report(key);
    state[key] = value === 'reset' ? null : value;
    return '';
  });
  return { adb, calls, state, failures, polls: () => polls };
}

test("parity5 host: a display change waits until the window manager reports it, else it is the emulator's fault", async () => {
  const { adb, calls, state, polls } = fakeDisplay(overrides);
  const p5 = parity5Host(adb);
  assert.ok((await p5.setDisplay({ display: [1640, 2600], density: 320 })) >= 0);
  assert.equal(polls(), 5);
  assert.ok(calls.includes('shell wm size 1640x2600') && calls.includes('shell wm density 320'));
  // The same display again: nothing to do.
  const n = calls.length;
  assert.equal(await p5.setDisplay({ display: [1640, 2600], density: 320 }), 0);
  assert.equal(calls.length, n);
  // Back to the AVD's own display: no override may be left.
  p5.forgetDisplay();
  await p5.setDisplay(tablet);
  assert.equal(polls(), 8);
  await p5.setDisplay({ display: null, density: null });
  assert.deepEqual(state, defaults);
  assert.ok(calls.includes('shell wm size reset') && calls.includes('shell wm density reset'));
  await p5.resetDisplay();
  assert.deepEqual(state, overrides);
  assert.equal(calls.filter((cmd) => cmd === 'shell wm size').length, 1);
  assert.equal(calls.filter((cmd) => cmd === 'shell wm density').length, 1);
  assert.ok(new EmulatorFault('x') instanceof Error);
});

for (const initial of [overrides, defaults]) {
  test(`host and fixture restore ${initial.size ?? 'physical defaults'} once and leave untouched settings alone`, async () => {
    const { adb, calls, state } = fakeDisplay(initial);
    const host = parity5Host(adb);
    await host.resetDisplay();
    assert.deepEqual(calls, []);
    await host.setDisplay(tablet);
    await host.resetDisplay();
    const count = calls.length;
    assert.deepEqual(await adb.reset(), []);
    assert.deepEqual(state, initial);
    assert.equal(calls.length, count);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`${signal} drains the display write before restoring and terminating once`, () => {
    // Only the child emits signals. Record re-delivery instead of killing any process.
    const child = spawnSync(process.execPath, ['--input-type=module'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      timeout: 10000,
      input: `
        import assert from 'node:assert/strict';
        import { createAdb } from '@bake-native/testing/adb';
        import { parity5Host } from '../parity5/android-host.ts';
        const writes = [];
        process.kill = (pid, signal) => {
          assert.equal(pid, process.pid);
          writes.push('relay ' + signal);
          return true;
        };
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        const adb = createAdb({ serial: 'fixture', env: {}, exec: async (_, args) => {
          const command = args[3];
          if (command === 'wm size') return { stdout: 'Override size: 900x1800' };
          if (command === 'wm density') return { stdout: 'Override density: 360' };
          if (command === 'wm size 1640x2600') {
            entered.resolve();
            await release.promise;
          }
          writes.push(command);
          return { stdout: '' };
        }});
        const host = parity5Host(adb);
        const change = host.setDisplay({ display: [1640, 2600], density: 320 });
        await entered.promise;
        process.emit('${signal}', '${signal}');
        process.emit('${signal}', '${signal}');
        const cleanup = host.resetDisplay();
        assert.deepEqual(writes, []);
        release.resolve();
        await Promise.all([assert.rejects(change, /display change cancelled/), cleanup]);
        assert.deepEqual(await adb.reset(), []);
        assert.deepEqual(writes, ['wm size 1640x2600', 'wm size 900x1800', 'relay ${signal}']);
        for (const name of ['SIGINT', 'SIGTERM']) assert.equal(process.listenerCount(name), 0);
      `,
    });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });
}

test('a failed density snapshot leaves density untouched and restores size', async () => {
  const { adb, calls, failures, state } = fakeDisplay(overrides);
  failures.set('wm density', new Error('cannot read density'));
  const host = parity5Host(adb);
  await assert.rejects(host.setDisplay(tablet), /cannot read density/);
  await host.resetDisplay();
  assert.deepEqual(await adb.reset(), []);
  assert.deepEqual(state, overrides);
  assert.deepEqual(calls, ['shell wm size', 'shell wm size 1640x2600', 'shell wm density', 'shell wm size 900x1800']);
});

test('a density failure and a failed size restore keep both errors and only retry size', async () => {
  const { adb, calls, state, failures } = fakeDisplay(overrides);
  failures.set('wm density 320', new Error('density write failed'));
  failures.set('wm size 900x1800', new Error('size restore failed'));
  const host = parity5Host(adb);
  await assert.rejects(withHiddenErrorDialogs(adb, host, async () => {
    await host.setDisplay(tablet);
  }), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors.length, 2);
    assert.match(error.errors[0].message, /density write failed/);
    assert.match(error.errors[1].message, /size restore failed/);
    return true;
  });
  assert.ok(calls.includes('shell ' + showDialogs));
  assert.deepEqual(calls.slice(-2), ['shell wm size 900x1800', 'shell wm density 360']);
  failures.clear();
  const count = calls.length;
  assert.deepEqual(await adb.reset(), []);
  assert.deepEqual(calls.slice(count), ['shell wm size 900x1800']);
  assert.deepEqual(state, overrides);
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

const getDialogs = 'settings get global hide_error_dialogs';
const hideDialogs = 'settings put global hide_error_dialogs 1';
const showDialogs = 'settings put global hide_error_dialogs 0';
const deleteDialogs = 'settings delete global hide_error_dialogs';

function dialogWorker(initial: string, before = async (_command: string) => {}) {
  const calls: string[] = [];
  const signals = Object.assign(new EventEmitter(), {
    pid: 42,
    kill(pid: number, signal?: string | number) {
      calls.push(`kill ${pid} ${signal}`);
      return true;
    },
  });
  let value = initial;
  const adb = {
    async shell(command: string) {
      calls.push(command);
      await before(command);
      if (command === getDialogs) return value;
      if (command === hideDialogs) value = '1';
      else if (command === showDialogs) value = '0';
      else if (command === deleteDialogs) value = 'null';
      else assert.fail(command);
      return '';
    },
  };
  const host = {
    cancelDisplay() {},
    async stop() {
      calls.push('stop');
      await before('stop');
    },
    async resetDisplay() {
      calls.push('reset');
      await before('reset');
    },
  };
  const run = (use = async () => {}) =>
    withHiddenErrorDialogs(
      adb,
      host,
      async () => {
        calls.push('use');
        assert.equal(value, '1');
        await use();
      },
      signals,
    );
  return { run, calls, signals, value: () => value };
}

for (const original of ['0', '1', 'null']) {
  test(`parity worker restores hide_error_dialogs=${original} after success and failure`, async () => {
    for (const fail of [false, true]) {
      const worker = dialogWorker(original);
      const error = new Error('cell failed');
      const run = worker.run(async () => {
        if (fail) throw error;
      });
      if (fail) await assert.rejects(run, (e) => e === error);
      else await run;
      assert.equal(worker.value(), original);
      assert.deepEqual(
        worker.calls,
        original === '1'
          ? [getDialogs, 'use', 'stop', 'reset']
          : [getDialogs, hideDialogs, 'use', 'stop', original === 'null' ? deleteDialogs : showDialogs, 'reset'],
      );
      assert.deepEqual(worker.signals.eventNames(), []);
    }
  });
}

test('a failed or unrecognized dialog read never authorizes a write', async () => {
  for (const original of ['0', '', 'not a setting']) {
    const worker = dialogWorker(original, async (cmd) => {
      if (cmd === getDialogs && original === '0') throw new Error('read failed');
    });
    await assert.rejects(worker.run(), /read failed|Unexpected hide_error_dialogs/);
    assert.deepEqual(worker.calls, [getDialogs, 'stop', 'reset']);
    assert.deepEqual(worker.signals.eventNames(), []);
  }
});

function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  for (const phase of ['write', 'use']) {
    test(`an existing once listener handles ${signal} during ${phase} without a second delivery`, async () => {
      const entered = barrier();
      const pending = barrier();
      const pause = () => {
        entered.resolve();
        return pending.promise;
      };
      const worker = dialogWorker('null', async (cmd) => {
        if (phase === 'write' && cmd === hideDialogs) await pause();
      });
      let handled = 0;
      worker.signals.once(signal, () => handled++);
      const run = worker.run(pause);
      await entered.promise;
      worker.signals.emit(signal);
      pending.resolve();
      await run;
      assert.equal(handled, 1);
      assert.deepEqual(worker.calls, [
        getDialogs,
        hideDialogs,
        ...(phase === 'use' ? ['use'] : []),
        'stop',
        deleteDialogs,
        'reset',
      ]);
      assert.deepEqual(worker.signals.eventNames(), []);
    });

    test(`${signal} during ${phase} waits for the write and restores once before terminating`, async () => {
      const entered = barrier();
      const pending = barrier();
      const restoring = barrier();
      const release = barrier();
      const pause = () => {
        entered.resolve();
        return pending.promise;
      };
      const worker = dialogWorker('0', async (cmd) => {
        if (phase === 'write' && cmd === hideDialogs) await pause();
        if (cmd === showDialogs) {
          restoring.resolve();
          await release.promise;
        }
      });
      const run = worker.run(pause);
      await entered.promise;
      worker.signals.emit(signal);
      if (phase === 'write') {
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepEqual(worker.calls, [getDialogs, hideDialogs]);
        pending.resolve();
      }
      await restoring.promise;
      worker.signals.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
      pending.resolve();
      release.resolve();
      await run;
      assert.equal(worker.value(), '0');
      assert.deepEqual(worker.calls, [
        getDialogs,
        hideDialogs,
        ...(phase === 'use' ? ['use'] : []),
        'stop',
        showDialogs,
        'reset',
        `kill 42 ${signal}`,
      ]);
      assert.deepEqual(worker.signals.eventNames(), []);
    });
  }
}

test('another listener controls termination and survives parity cleanup', async () => {
  const worker = dialogWorker('null');
  let calls = 0;
  const listener = () => calls++;
  worker.signals.on('SIGINT', listener);
  await worker.run(async () => {
    worker.signals.emit('SIGINT');
  });
  assert.equal(calls, 1);
  assert.deepEqual(worker.signals.listeners('SIGINT'), [listener]);
  assert.equal(worker.signals.listenerCount('SIGTERM'), 0);
  assert.deepEqual(worker.calls, [getDialogs, hideDialogs, 'use', 'stop', deleteDialogs, 'reset']);
});

test('a failed initial write still restores and resets the display even if stopping fails', async () => {
  const worker = dialogWorker('0', async (cmd) => {
    if (cmd === hideDialogs || cmd === 'stop') throw new Error(cmd);
  });
  await assert.rejects(worker.run(), /settings put global hide_error_dialogs 1/);
  assert.deepEqual(worker.calls, [getDialogs, hideDialogs, 'stop', showDialogs, 'reset']);
  assert.deepEqual(worker.signals.eventNames(), []);
});

test('dialog restoration errors surface alongside a cell failure without skipping display cleanup', async () => {
  for (const fail of [false, true]) {
    const worker = dialogWorker('null', async (cmd) => {
      if (cmd === deleteDialogs) throw new Error('offline');
    });
    const run = worker.run(async () => {
      if (fail) throw new Error('cell failed');
    });
    await assert.rejects(run, (error) => {
      const errors = error instanceof AggregateError ? error.errors : [error];
      assert.deepEqual(
        errors.map((e) => e.message),
        [...(fail ? ['cell failed'] : []), 'Failed to restore hide_error_dialogs'],
      );
      assert.equal(errors.at(-1).cause.message, 'offline');
      return true;
    });
    assert.deepEqual(worker.calls, [getDialogs, hideDialogs, 'use', 'stop', deleteDialogs, 'reset']);
    assert.deepEqual(worker.signals.eventNames(), []);
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  for (const phase of ['wm size 1640x2600', 'wm density 320', 'wm size; wm density', 'caller cleanup', 'third match']) {
    test(`${signal} during ${phase} coordinates the dialog and display handlers`, () => {
      const child = spawnSync(process.execPath, ['--input-type=module'], {
        cwd: fileURLToPath(new URL('.', import.meta.url)),
        encoding: 'utf8',
        timeout: 10000,
        input: `
          import assert from 'node:assert/strict';
          import { createAdb } from '@bake-native/testing/adb';
          import { EmulatorFault, EMULATOR_FAULT, parity5Host } from '../parity5/android-host.ts';
          import { withHiddenErrorDialogs } from './hide-error-dialogs.ts';
          import { setTimeout as delay } from 'node:timers/promises';
          const timer = globalThis.setTimeout;
          globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === 500 ? 0 : ms, ...args);
          const signal = '${signal}';
          const phase = '${phase}';
          for (const mode of ['none', 'once', 'on', 'nested']) {
            let size = '900x1800', density = '360', font = '1.3', dialogs = '0';
            const snapshot = () => [size, density, font, dialogs];
            const original = snapshot();
            const relays = [];
            process.kill = (pid, name) => {
              assert.equal(pid, process.pid);
              relays.push([name, snapshot()]);
              return true;
            };
            let handled = 0;
            const listener = () => handled++;
            if (mode === 'on' || mode === 'once') process[mode](signal, listener);
            let reports = 0, retries = 0, fontWrites = 0, resets = 0;
            const caller = phase === 'caller cleanup' || phase === 'third match';
            const entered = Promise.withResolvers();
            const release = Promise.withResolvers();
            // A nested worker can finish before a different device has drained.
            const other = Promise.withResolvers();
            if (mode === 'nested') {
              const second = createAdb({ serial: 'second', env: {}, exec: async (_, args) => {
                if (args[3] === 'wm density') return { stdout: 'Override density: 400' };
                if (args[3] === 'wm density 400') await other.promise;
                return { stdout: '' };
              }});
              await second.display({ density: 300 });
            }
            const adb = createAdb({ serial: 'fixture', env: {}, exec: async (_, args) => {
              const cmd = args[3];
              if (cmd.startsWith('am force-stop ') && phase === 'third match') await delay(120);
              if (cmd.startsWith('getprop sys.boot_completed')) return { stdout: '1' };
              if (cmd === 'settings put system font_scale 1') fontWrites++;
              if (cmd === 'wm size reset' || cmd === 'wm density reset') resets++;
              if (caller && cmd === 'wm size; wm density') {
                const stdout = (size === 'reset' ? '' : 'Override size: ' + size) +
                  (density === 'reset' ? '' : '\\nOverride density: ' + density);
                if (++reports === (phase === 'third match' ? 3 : 1)) {
                  entered.resolve();
                  await release.promise;
                }
                return { stdout };
              }
              if (cmd === phase) {
                entered.resolve();
                await release.promise;
              }
              if (cmd === 'wm size') return { stdout: 'Override size: ' + size };
              if (cmd === 'wm density') return { stdout: 'Override density: ' + density };
              if (cmd === 'wm size; wm density') return { stdout: 'Override size: ' + size + '\\nOverride density: ' + density };
              if (cmd === 'settings get global hide_error_dialogs') return { stdout: dialogs };
              if (cmd === 'settings get system font_scale') return { stdout: font };
              const value = cmd.split(' ').at(-1);
              if (cmd.startsWith('wm size ')) size = value;
              else if (cmd.startsWith('wm density ')) density = value;
              else if (cmd.startsWith('settings put system font_scale ')) font = value;
              else if (cmd.startsWith('settings put global hide_error_dialogs ')) dialogs = value;
              else assert.match(cmd, /^am force-stop /);
              return { stdout: '' };
            }});
            const host = parity5Host(adb);
            let cell;
            const run = () => host.setDisplay({ display: [1640, 2600], density: 320 })
              .then(() => adb.fontScale(1));
            // Mirror runCell, the emulator retry loop and the native-window finally.
            async function attempts() {
              try {
                try {
                  await run();
                } catch (e) {
                  if (!(e instanceof EmulatorFault || EMULATOR_FAULT.test(String(e.stderr || e.message).trim()))) throw e;
                  retries++;
                  await host.waitSystem();
                  host.forgetDisplay();
                  await run();
                }
              } finally {
                await host.setDisplay({ display: null, density: null });
              }
            }
            const use = () => cell = caller ? attempts() : run();
            const worker = () => withHiddenErrorDialogs(adb, host, use);
            const done = mode === 'nested' ? withHiddenErrorDialogs(adb, host, worker) : worker();
            await entered.promise;
            process.emit(signal, signal);
            const repeat = mode === 'nested' ? (signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT') : signal;
            process.emit(repeat, repeat);
            if (mode === 'nested') {
              await new Promise(resolve => setImmediate(resolve));
              assert.deepEqual(relays, []);
              other.resolve();
            }
            if (phase === 'wm size; wm density' || phase === 'caller cleanup') await done;
            if (phase === 'third match') await delay(25);
            if (!caller && phase !== 'wm size; wm density') assert.deepEqual(relays, []);
            release.resolve();
            await done;
            const [result] = await Promise.allSettled([cell]);
            assert.equal(retries, 0, mode + ': emulator retry');
            assert.equal(fontWrites, 0, mode + ': font write');
            assert.equal(resets, 0, mode + ': late native-window reset');
            assert.deepEqual(snapshot(), original, mode + ': late write');
            assert.deepEqual(relays, handled ? [] : [[signal, original]], mode + ': relay');
            assert.equal(result.status, 'rejected');
            assert.match(result.reason.message, /display change cancelled/);
            assert.equal(handled, mode === 'once' ? 1 : mode === 'on' ? 2 : 0);
            if (mode === 'on') {
              assert.deepEqual(process.listeners(signal), [listener]);
              process.off(signal, listener);
            }
            assert.deepEqual(await adb.reset(), []);
            for (const name of ['SIGINT', 'SIGTERM']) assert.equal(process.listenerCount(name), 0);
          }
        `,
      });
      assert.equal(child.status, 0, child.error?.message ?? child.stderr);
    });
  }
}
