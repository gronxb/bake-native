import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'vitest';
import { withDuoApp } from './ios.ts';

function fake(original = 'extra-large') {
  const calls: string[] = [];
  const host = Object.assign(new EventEmitter(), {
    pid: 123,
    kill(pid: number, signal: string) {
      assert.equal(pid, 123);
      calls.push('relay ' + signal);
      return true;
    },
  });
  const device = {
    size: original,
    during: (_step: string) => {},
    command(step: string) {
      calls.push(step);
      device.during(step);
    },
    simctl(command: string, id: string, ...args: string[]) {
      assert.equal(id, 'fake-duo');
      if (command === 'ui') {
        assert.equal(args[0], 'content_size');
        if (!args[1]) {
          device.command('read');
          return device.size + '\n';
        }
        device.command('write ' + args[1]);
        device.size = args[1];
      } else device.command(command);
      return '';
    },
    app(...args: string[]) {
      device.command(args.join(' '));
    },
    host,
  };
  const run = () => withDuoApp('fake-duo', device, async (signal) => {
    device.command('run');
    signal.throwIfAborted();
  });
  const check = (expected: string[]) => {
    assert.deepEqual(calls, expected);
    assert.equal(host.listenerCount('SIGINT'), 0);
    assert.equal(host.listenerCount('SIGTERM'), 0);
  };
  return { device, run, check, host };
}

const start = ['read', 'write large'];
const cleanup = ['fold closed', 'close', 'uninstall'];
const restore = 'write extra-large';

test('restores the original size after the app is removed', async () => {
  const { run, check } = fake();
  await run();
  check([...start, 'install', 'run', ...cleanup, restore]);
});

for (const step of ['read', 'write large', 'install', 'run', 'uninstall', restore]) {
  test('preserves failure at ' + step, async () => {
    const { run, check, device } = fake();
    const failure = new Error(step);
    device.during = (name) => {
      if (name === step) throw failure;
    };
    await assert.rejects(run, (error) => error === failure || (error instanceof Error && error.cause === failure));
    if (step === 'read') check(['read']);
    else if (step === 'write large') check([...start, restore]);
    else if (step === 'install') check([...start, 'install', restore]);
    else check([...start, 'install', 'run', ...cleanup, restore]);
  });
}

test('rejects empty and unknown sizes before any mutation', async () => {
  for (const size of ['', 'unknown', 'large\nextra-large', 'accessibility-small']) {
    const { run, check } = fake(size);
    await assert.rejects(run, /content_size/);
    check(['read']);
  }
});

test('restores an accessibility size verbatim', async () => {
  const { run, check } = fake('accessibility-extra-extra-large');
  await run();
  check([...start, 'install', 'run', ...cleanup, 'write accessibility-extra-extra-large']);
});

test('already large needs no writes', async () => {
  const { run, check } = fake('large');
  await run();
  check(['read', 'install', 'run', ...cleanup]);
});

test('a restoration failure does not hide the original execution failure', async () => {
  const { run, check, device } = fake();
  const primary = new Error('execution failed');
  const secondary = new Error('restore failed');
  device.during = (step) => {
    if (step === 'run') throw primary;
    if (step === restore) throw secondary;
  };
  await assert.rejects(run, (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors[0], primary);
    assert.equal(error.errors[1].cause, secondary);
    return true;
  });
  check([...start, 'install', 'run', ...cleanup, restore]);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  for (const step of ['write large', 'install', 'run']) {
    for (const registration of ['once', 'on'] as const) {
      test(`${signal} during ${step} is not relayed after an existing ${registration} handler`, async () => {
        const { run, check, device, host } = fake();
        let deliveries = 0;
        const handler = () => {
          deliveries++;
        };
        host[registration](signal, handler);
        device.during = (name) => {
          if (name !== step) return;
          host.emit(signal, signal);
          // The first delivery decides whether to relay, even after the handler is gone.
          if (registration === 'once' && step === 'install') host.emit(signal, signal);
        };
        await assert.rejects(run, new RegExp(signal));
        assert.equal(deliveries, 1);
        assert.equal(device.size, 'extra-large');
        assert.deepEqual(host.listeners(signal), registration === 'once' ? [] : [handler]);
        host.off(signal, handler);
        const app = step === 'write large' ? [] : ['install', ...(step === 'run' ? ['run'] : []), ...cleanup];
        check([...start, ...app, restore]);
      });
    }

    test(signal + ' during ' + step + ' finishes the pending operation before cleanup', async () => {
      const { run, check, device, host } = fake();
      device.during = (name) => {
        if (name === step) {
          host.emit(signal, signal);
          host.emit(signal, signal);
        }
      };
      await assert.rejects(run, new RegExp(signal));
      assert.equal(device.size, 'extra-large');
      const app = step === 'write large' ? [] : ['install', ...(step === 'run' ? ['run'] : []), ...cleanup];
      check([...start, ...app, restore, 'relay ' + signal]);
    });
  }
}
