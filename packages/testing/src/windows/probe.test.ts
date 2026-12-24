// pnpm exec vitest run packages/testing/src/windows/probe.test.ts
import { describe, expect, test } from 'vitest';
import { probeCalls, startProbe } from './probe.ts';

function wire() {
  const sent: any[] = [];
  const calls = probeCalls((line) => {
    expect(line.endsWith('\n')).toBe(true);
    sent.push(JSON.parse(line));
  });
  return { sent, calls };
}

describe('the probe protocol', () => {
  test('a request is one JSON line with an id, the command and its fields', () => {
    const { sent, calls } = wire();
    void calls.call('window', { pid: 7 });
    void calls.call('session');
    expect(sent).toEqual([
      { id: 1, cmd: 'window', pid: 7 },
      { id: 2, cmd: 'session' },
    ]);
  });

  test('a reply settles the call with its id, in whatever order replies come', async () => {
    const { calls } = wire();
    const first = calls.call('window', { pid: 7 });
    const second = calls.call('session');
    calls.receive(JSON.stringify({ id: 2, ok: true, interactive: true }));
    calls.receive(JSON.stringify({ id: 1, ok: true, hwnd: 99 }));
    await expect(first).resolves.toMatchObject({ hwnd: 99 });
    await expect(second).resolves.toMatchObject({ interactive: true });
  });

  test("a failure rejects with the engine error of the probe's code, which it carries", async () => {
    const codes = {
      stale: 'NODE_STALE',
      'no-window': 'INVALID_STATE',
      'no-pattern': 'NOT_ACTIONABLE',
      'no-key': 'UNSUPPORTED_CAPABILITY',
      'pointer-over': 'INVALID_STATE',
      error: 'ENGINE_FAILURE',
    };
    for (const [probeCode, code] of Object.entries(codes)) {
      const { calls } = wire();
      const call = calls.call('uia-act', { hwnd: 1 });
      calls.receive(JSON.stringify({ id: 1, ok: false, code: probeCode, error: 'it failed' }));
      await expect(call, probeCode).rejects.toMatchObject({
        code,
        probeCode,
        retryable: code === 'NODE_STALE',
        message: 'bake-windows-engine: uia-act: it failed',
      });
    }
  });

  test('a line that is not a reply to a waiting call is passed over', async () => {
    const { calls } = wire();
    const call = calls.call('session');
    calls.receive('not json');
    calls.receive(JSON.stringify({ id: 5, ok: true }));
    calls.receive('null');
    calls.receive(JSON.stringify({ id: 1, ok: true, shown: true }));
    await expect(call).resolves.toMatchObject({ shown: true });
  });

  test('a probe that ended fails what is waiting and every later call, with why', async () => {
    const { sent, calls } = wire();
    const waiting = calls.call('uia-tree', { hwnd: 1 });
    expect(calls.ended).toBe(false);
    calls.end('exited with 3');
    calls.end('did not start');
    expect(calls.ended).toBe(true);
    await expect(waiting).rejects.toMatchObject({
      code: 'ENGINE_FAILURE',
      message: 'bake-windows-engine: bakenative-win-probe.exe exited with 3',
    });
    await expect(calls.call('session')).rejects.toThrow(/exited with 3/);
    // A death is not a probe failure the launch may wait out: it has no probe code.
    await expect(calls.call('session')).rejects.not.toHaveProperty('probeCode');
    expect(sent).toHaveLength(1);
  });

  test('a probe that is not built is named with how to build it', () => {
    expect(() => startProbe('C:/nowhere/bakenative-win-probe.exe')).toThrow(
      /the probe C:\/nowhere\/bakenative-win-probe\.exe is missing: build it with node tests\/e2e\/prepare\.ts windows/,
    );
  });
});
