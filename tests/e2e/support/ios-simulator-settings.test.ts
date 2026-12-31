import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'vitest';
import { withSimulatorSettings } from './ios-simulator-settings.ts';

function fixture() {
  const calls: string[] = [];
  const host = Object.assign(new EventEmitter(), {
    pid: 42,
    kill(pid: number, signal: string) {
      assert.equal(pid, 42);
      calls.push('relay ' + signal);
    },
  });
  const values = { appearance: 'dark', content_size: 'accessibility-extra-large' };
  const device = {
    during: (_step: string) => {},
    step(name: string) {
      calls.push(name);
      device.during(name);
    },
    simctl(command: string, id: string, key: keyof typeof values | 'override' | 'clear', value?: string) {
      assert.equal(id, 'fixture');
      if (command === 'status_bar') {
        device.step(key);
        return '';
      }
      assert.equal(command, 'ui');
      assert.ok(key === 'appearance' || key === 'content_size');
      device.step(value ?? 'read ' + key);
      if (value) values[key] = value;
      return values[key] + '\n';
    },
  };
  const run = () =>
    withSimulatorSettings(
      device.simctl,
      'fixture',
      async (set) => {
        set('appearance', 'light');
        set('content_size', 'large');
        device.step('warm');
        set('content_size', 'medium');
        set('appearance', 'dark');
        device.step('measure');
      },
      () => device.step('report'),
      host,
    );
  return { host, calls, values, device, run };
}

const reads = ['read appearance', 'read content_size'];
const start = [...reads, 'override', 'light', 'large'];
const end = ['report', 'dark', 'accessibility-extra-large', 'clear'];

test('a flicker cell restores the original pair after the second size and appearance changes', async () => {
  const f = fixture();
  await f.run();
  assert.deepEqual(f.calls, [...start, 'warm', 'medium', 'dark', 'measure', ...end]);
  assert.deepEqual(f.host.eventNames(), []);
});

for (const key of ['appearance', 'content_size'] as const) {
  test('no mutation on failed or unsupported ' + key, async () => {
    for (const invalid of ['', 'unknown', 'unsupported', 'throw']) {
      const f = fixture();
      f.values[key] = invalid;
      f.device.during = (step) => {
        if (invalid === 'throw' && step === 'read ' + key) throw new Error('read failed');
      };
      await assert.rejects(f.run(), /Unexpected simulator settings|read failed/);
      assert.deepEqual(f.calls, invalid === 'throw' && key === 'appearance' ? reads.slice(0, 1) : reads);
      assert.deepEqual(f.host.eventNames(), []);
    }
  });
}

for (const failure of ['warm', 'report', 'large']) {
  test('restores both after failure at ' + failure, async () => {
    const f = fixture();
    const error = new Error(failure);
    f.device.during = (step) => {
      if (step === failure) throw error;
    };
    await assert.rejects(f.run(), (e) => e === error);
    assert.deepEqual(f.calls.slice(-4), end);
    assert.deepEqual(f.values, { appearance: 'dark', content_size: 'accessibility-extra-large' });
    assert.deepEqual(f.host.eventNames(), []);
  });
}

test('preserves the cell, report and restore errors and still clears the status bar', async () => {
  const f = fixture();
  f.device.during = (step) => {
    if (['warm', 'report', 'dark', 'accessibility-extra-large'].includes(step)) throw new Error(step);
  };
  await assert.rejects(f.run(), (e) => {
    assert.ok(e instanceof AggregateError);
    assert.deepEqual(
      e.errors.map((error) => error.message),
      ['warm', ...end.slice(0, 3)],
    );
    return true;
  });
  assert.deepEqual(f.calls, [...start, 'warm', ...end]);
  assert.deepEqual(f.host.eventNames(), []);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  for (const step of ['light', 'large', 'warm', 'medium', 'measure']) {
    for (const mode of ['once', 'on', 'none'] as const) {
      test(`${signal} at ${step} with ${mode} handler waits for writes and cleans up once`, async () => {
        const f = fixture();
        let seen = 0;
        const listener = () => seen++;
        if (mode !== 'none') f.host[mode](signal, listener);
        f.device.during = (name) => {
          if (name !== step) return;
          f.host.emit(signal);
          f.host.emit(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT');
          assert.equal(f.calls.at(-1), step);
        };
        await assert.rejects(f.run(), new RegExp(signal));
        const steps = [...start, 'warm', 'medium', 'dark', 'measure'];
        assert.deepEqual(f.calls, [
          ...steps.slice(0, steps.indexOf(step) + 1),
          ...end.filter((name) => step !== 'light' || name !== 'accessibility-extra-large'),
          ...(mode === 'none' ? ['relay ' + signal] : []),
        ]);
        assert.deepEqual(f.values, { appearance: 'dark', content_size: 'accessibility-extra-large' });
        assert.equal(seen, mode === 'none' ? 0 : 1);
        assert.deepEqual(f.host.listeners(signal), mode === 'on' ? [listener] : []);
        assert.equal(f.host.listenerCount(signal === 'SIGINT' ? 'SIGTERM' : 'SIGINT'), 0);
      });
    }
  }
}

test('a suspended cell cannot write again after signal cleanup', async () => {
  const f = fixture();
  let resume!: () => void;
  const suspended = new Promise<void>((resolve) => (resume = resolve));
  f.host.once('SIGTERM', () => {});
  await assert.rejects(
    withSimulatorSettings(
      f.device.simctl,
      'fixture',
      async (set) => {
        set('appearance', 'light');
        set('content_size', 'large');
        f.host.emit('SIGTERM');
        await suspended;
        set('appearance', 'light');
      },
      () => f.device.step('report'),
      f.host,
    ),
    /SIGTERM/,
  );
  resume();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(f.calls, [...start, ...end]);
  assert.deepEqual(f.host.eventNames(), []);
});
