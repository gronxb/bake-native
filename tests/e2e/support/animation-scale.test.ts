import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'vitest';
import {
  type SignalHost,
  normalizeAnimationScales,
  parseAnimationScales,
  expectNormalScales,
  isEmulator,
  readAnimationScales,
  withAnimationScales,
} from './animation-scale.ts';

const KEYS = {
  window_animation_scale: 'window',
  transition_animation_scale: 'transition',
  animator_duration_scale: 'animator',
};
type Key = keyof typeof KEYS;

/**
 * A device with Android's rule: when a setting changes, the window manager reads the table later,
 * with the value in use as the default. `lag`: how many `sleep` calls that takes.
 */
function fakeDevice({
  table = {},
  inUse = 1,
  lag = 0,
  disabled = false,
  failOn = '',
  props = { 'ro.hardware': 'ranchu' },
}: any = {}) {
  const settings = new Map<string, string>(Object.entries(table));
  const fields: Record<string, number> = { window: 1, transition: 1, animator: inUse };
  for (const [key, value] of settings) fields[KEYS[key as Key]] = Number(value);
  const calls: string[] = [];
  let changed: { key: Key; wait: number }[] = [];
  const settle = () => {
    for (const { key } of changed.filter(({ wait }) => wait <= 0)) {
      fields[KEYS[key]] = Number(settings.get(key) ?? fields[KEYS[key]]);
    }
    changed = changed.filter(({ wait }) => wait > 0);
  };
  const device = {
    calls,
    fields,
    settings,
    failOn,
    sleep: () => {
      for (const change of changed) change.wait--;
      settle();
    },
    shell(command: string) {
      calls.push(command);
      if (device.failOn && command.includes(device.failOn)) throw new Error(`device: ${command}`);
      if (command.startsWith('getprop ')) return `${(props as any)[command.slice(8)] ?? ''}\n`;
      const [, verb, , key, value] = command.split(' ');
      if (command === 'dumpsys window windows') {
        const { window, transition, animator } = fields;
        const f = (n: number) => n.toFixed(1);
        return `WINDOW MANAGER WINDOWS\n  Animation settings: disabled=${disabled} window=${f(window)} transition=${f(transition)} animator=${f(animator)}\n`;
      }
      if (verb === 'get') return `${settings.get(key) ?? 'null'}\n`;
      if (verb === 'put') settings.set(key, value);
      else if (verb === 'delete') settings.delete(key);
      else throw new Error(`unknown command ${command}`);
      changed.push({ key: key as Key, wait: lag });
      settle();
      return '';
    },
  };
  return device;
}

function fakeHost() {
  const kills: string[] = [];
  const host = Object.assign(new EventEmitter(), {
    pid: 7,
    platform: 'linux',
    kill: (_pid: number, signal: string) => kills.push(signal) > 0,
  });
  return { host: host as unknown as SignalHost & EventEmitter, kills };
}
const listeners = (host: EventEmitter) => host.eventNames().length;
const ANIMATOR = 'animator_duration_scale';

test('the fake keeps the last value after a delete, as Android does', () => {
  const device = fakeDevice();
  device.shell(`settings put global ${ANIMATOR} 4`);
  device.shell(`settings delete global ${ANIMATOR}`);
  assert.equal(device.shell(`settings get global ${ANIMATOR}`), 'null\n');
  assert.equal(readAnimationScales(device.shell).animator, 4);
});

test('the dump gives the values in use, and disabled animations mean 0', () => {
  const line = '  Animation settings: disabled=false window=1.0 transition=0.5 animator=4.0';
  assert.deepEqual(parseAnimationScales(`a\n${line}\r\nb`), { window: 1, transition: 0.5, animator: 4 });
  assert.deepEqual(parseAnimationScales(line.replace('false', 'true')), { window: 0, transition: 0, animator: 0 });
  assert.equal(parseAnimationScales('WINDOW MANAGER WINDOWS'), undefined);
  assert.equal(parseAnimationScales(line.replace('4.0', '?')), undefined);
});

test('a run starts at 1, also when an earlier run left 4 behind a deleted setting', () => {
  const device = fakeDevice({ inUse: 4, lag: 3 });
  assert.deepEqual(normalizeAnimationScales(device.shell, device.sleep), { window: 1, transition: 1, animator: 1 });
  assert.equal(device.fields.animator, 1);
});

test('a run stops when the value in use is not 1 or cannot be read', () => {
  const saver = fakeDevice({ disabled: true });
  assert.throws(() => normalizeAnimationScales(saver.shell, saver.sleep), /in use are window=0 .* expected window=1/);
  assert.throws(
    () =>
      normalizeAnimationScales(
        () => '',
        () => {},
      ),
    /does not print the animation scales/,
  );
});

for (const lag of [0, 3]) {
  test(`null before: 1 is in use before the setting is deleted (lag ${lag})`, async () => {
    const device = fakeDevice({ lag });
    const { host } = fakeHost();
    const seen = await withAnimationScales(device.shell, { animator: 4 }, () => device.fields.animator, {
      host,
      sleep: device.sleep,
    });
    assert.equal(seen, 4);
    for (let i = 0; i < 5; i++) device.sleep();
    assert.equal(device.settings.has(ANIMATOR), false);
    assert.equal(device.fields.animator, 1);
    assert.equal(listeners(host), 0);
  });
}

test('a value before comes back, and a scale nobody asked for is not touched', async () => {
  const device = fakeDevice({ table: { [ANIMATOR]: '0.5' } });
  const { host } = fakeHost();
  await withAnimationScales(
    device.shell,
    { animator: 4, transition: 2 },
    () => {
      assert.deepEqual(device.fields, { window: 1, transition: 2, animator: 4 });
    },
    { host, sleep: device.sleep },
  );
  assert.deepEqual([...device.settings], [[ANIMATOR, '0.5']]);
  assert.deepEqual(device.fields, { window: 1, transition: 1, animator: 0.5 });
  assert.ok(!device.calls.some((call) => call.includes('window_animation_scale')));
});

test('a failure in the middle restores and keeps its own error', async () => {
  const device = fakeDevice();
  const { host } = fakeHost();
  const options = { host, sleep: device.sleep };
  await assert.rejects(
    withAnimationScales(device.shell, { animator: 4 }, () => Promise.reject(new Error('the test failed')), options),
    /the test failed/,
  );
  assert.deepEqual([device.settings.size, device.fields.animator, listeners(host)], [0, 1, 0]);

  // The second scale cannot be set: the first one still goes back.
  device.failOn = `${ANIMATOR} 4`;
  await assert.rejects(
    withAnimationScales(device.shell, { transition: 2, animator: 4 }, () => assert.fail('must not run'), options),
    /device: settings put global animator_duration_scale 4/,
  );
  assert.deepEqual([device.settings.size, device.fields.transition, listeners(host)], [0, 1, 0]);
});

test('a scale that cannot be put back fails the test', async () => {
  const device = fakeDevice();
  const { host } = fakeHost();
  await assert.rejects(
    withAnimationScales(device.shell, { animator: 4 }, () => void (device.failOn = 'settings put'), {
      host,
      sleep: device.sleep,
    }),
    /device: settings put/,
  );
  assert.equal(listeners(host), 0);
});

for (const event of ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit']) {
  test(`${event} in the middle restores before the process ends`, async () => {
    const device = fakeDevice({ lag: 2 });
    const { host, kills } = fakeHost();
    let finish!: () => void;
    const run = withAnimationScales(device.shell, { animator: 4 }, () => new Promise<void>((done) => (finish = done)), {
      host,
      sleep: device.sleep,
    });
    assert.equal(device.fields.animator, 4);
    host.emit(event, event);
    // Restored when the listener returns: the process may not live longer.
    assert.deepEqual([device.settings.size, device.fields.animator], [0, 1]);
    assert.deepEqual(kills, event === 'exit' ? [] : [event]);
    const { length } = device.calls;
    finish();
    await run;
    assert.equal(device.calls.length, length, 'restored once');
  });
}

test('another listener of the signal decides how the process ends', async () => {
  const device = fakeDevice();
  const { host, kills } = fakeHost();
  host.on('SIGINT', () => {});
  await withAnimationScales(device.shell, { animator: 4 }, () => void host.emit('SIGINT', 'SIGINT'), {
    host,
    sleep: device.sleep,
  });
  assert.deepEqual(kills, []);
  assert.equal(device.fields.animator, 1);
});

test('only a device that says so is an emulator', () => {
  const says = (props: Record<string, string>) => isEmulator(fakeDevice({ props }).shell);
  assert.equal(says({ 'ro.kernel.qemu': '1' }), true);
  assert.equal(says({ 'ro.boot.qemu': '1' }), true);
  assert.equal(says({ 'ro.hardware': 'ranchu' }), true);
  assert.equal(says({ 'ro.hardware': 'qcom' }), false);
  assert.equal(says({}), false);
});

test('a phone is read without a change, and never slowed', async () => {
  const props = { 'ro.hardware': 'qcom' };
  const phone = fakeDevice({ props });
  assert.equal(expectNormalScales(phone.shell).animator, 1);
  assert.throws(() => expectNormalScales(fakeDevice({ props, inUse: 4 }).shell), /animator=4, expected/);
  const { host } = fakeHost();
  const body = () => assert.fail('must not run');
  await assert.rejects(withAnimationScales(phone.shell, { animator: 4 }, body, { host }), /never on a phone/);
  assert.deepEqual(
    phone.calls.filter((call) => /settings (put|delete)/.test(call)),
    [],
  );
  assert.equal(listeners(host), 0);
});
