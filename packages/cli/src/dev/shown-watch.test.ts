import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { describe, test } from 'vitest';
import { DEV_EVENT_PREFIX } from '../dev-native-bridge.ts';
import {
  consumeLines,
  createShownWatch,
  eachLine,
  matchesExpectedBuildDir,
  parseHostReportLine,
  parseShownPayload,
} from './shown-watch.ts';

describe('BakeNativeDev line parsing', () => {
  test('parses bake-dev and Android BakeNativeDev logcat lines', () => {
    assert.deepEqual(parseHostReportLine('stderr: bake-dev shown hydrated 42 /tmp/b/1'), {
      kind: 'shown',
      rest: 'hydrated 42 /tmp/b/1',
    });
    assert.deepEqual(
      parseHostReportLine('I/BakeNativeDev( 412): shown hydrated 18 /data/user/0/app/files/bake-dev/1'),
      {
        kind: 'shown',
        rest: 'hydrated 18 /data/user/0/app/files/bake-dev/1',
      },
    );
    assert.deepEqual(parseHostReportLine('bake-dev failed bundle missing'), {
      kind: 'failed',
      rest: 'bundle missing',
    });
    assert.deepEqual(parseHostReportLine('bake-dev console hello world'), {
      kind: 'console',
      rest: 'hello world',
    });
    assert.deepEqual(parseHostReportLine('bake-dev error boom'), {
      kind: 'error',
      rest: 'boom',
    });
    assert.equal(parseHostReportLine('ordinary log line'), null);
  });

  test('parses shown payload including paths with spaces and malformed fallback', () => {
    assert.deepEqual(parseShownPayload('hydrated 55 /tmp/my app/build 1'), {
      phase: 'hydrated',
      appMs: 55,
      shownDir: '/tmp/my app/build 1',
    });
    assert.deepEqual(parseShownPayload('first -1 /tmp/build'), {
      phase: 'first',
      appMs: -1,
      shownDir: '/tmp/build',
    });
    assert.deepEqual(parseShownPayload('/only/a/dir'), {
      phase: '',
      appMs: undefined,
      shownDir: '/only/a/dir',
    });
  });

  test('matches expected build directory against host or device directory', () => {
    assert.equal(matchesExpectedBuildDir('/tmp/a/../b/1', '/tmp/b/1'), true);
    assert.equal(
      matchesExpectedBuildDir('/data/user/0/app/files/bake-dev/2', '/tmp/local/2', '/data/user/0/app/files/bake-dev/2'),
      true,
    );
    assert.equal(matchesExpectedBuildDir('/tmp/b/1', '/tmp/b/2'), false);
  });
});

describe('consumeLines and eachLine', () => {
  test('splits chunks across CRLF and LF while preserving trailing partial line', () => {
    const first = consumeLines('', 'alpha\r\nbeta\n\ngam');
    assert.deepEqual(first, { lines: ['alpha', 'beta'], rest: 'gam' });
    const second = consumeLines(first.rest, 'ma\ndelta');
    assert.deepEqual(second, { lines: ['gamma'], rest: 'delta' });
  });

  test('streams lines from a Readable stream', () => {
    const stream = new PassThrough();
    const received: string[] = [];
    eachLine(stream, (line) => received.push(line));
    stream.write('one\ntw');
    stream.write('o\r\nthree\n');
    assert.deepEqual(received, ['one', 'two', 'three']);
  });
});

describe('createShownWatch', () => {
  const timing = { build: 3, saveAt: 100, reason: 'save', buildMs: 40 };

  test('resolves true and emits shown event when host reports matching directory', async () => {
    const events: Record<string, any>[] = [];
    const watch = createShownWatch(
      'mac',
      '/tmp/app/3',
      timing,
      150,
      (e) => events.push(e),
      { restart: 'restart', event: { pid: 99 } },
      { now: () => 220, timeoutMs: 5000 },
    );

    assert.equal(watch.line('unrelated'), false);
    assert.equal(watch.line(`bake-dev console ${DEV_EVENT_PREFIX}{"type":"ping"}`), true);
    assert.equal(watch.line('bake-dev console hello'), true);
    assert.equal(watch.line('bake-dev error oops'), true);
    assert.equal(watch.line('bake-dev shown hydrated 25 /tmp/app/3'), true);

    assert.equal(await watch.promise, true);
    assert.equal(watch.done, true);
    assert.deepEqual(events, [
      { event: 'log', target: 'mac', line: 'hello' },
      { event: 'log', target: 'mac', line: 'error: oops' },
      {
        event: 'shown',
        target: 'mac',
        build: 3,
        ms: 120,
        buildMs: 40,
        launchMs: 70,
        restart: 'restart',
        reason: 'save',
        phase: 'hydrated',
        appMs: 25,
        pid: 99,
      },
    ]);
  });

  test('fails when host reports a different build directory', async () => {
    const events: Record<string, any>[] = [];
    const watch = createShownWatch('ios', '/tmp/app/3', timing, 150, (e) => events.push(e), {}, { timeoutMs: 5000 });
    assert.equal(watch.line('bake-dev shown hydrated 12 /tmp/app/2'), true);
    assert.equal(await watch.promise, false);
    assert.equal(events.length, 1);
    assert.match(events[0].message, /did not load the bundle bake dev passed/);
  });

  test('fails on explicit host failure report', async () => {
    const events: Record<string, any>[] = [];
    const watch = createShownWatch(
      'android',
      '/tmp/app/3',
      timing,
      150,
      (e) => events.push(e),
      {},
      { timeoutMs: 5000 },
    );
    assert.equal(watch.line('BakeNativeDev(7): failed missing hbc'), true);
    assert.equal(await watch.promise, false);
    assert.match(events[0].message, /failed to launch: missing hbc/);
  });

  test('accepts control-channel shown only for matching build', async () => {
    const events: Record<string, any>[] = [];
    const watch = createShownWatch(
      'mac',
      '/tmp/app/3',
      timing,
      150,
      (e) => events.push(e),
      {},
      { now: () => 250, timeoutMs: 5000 },
    );
    watch.shown(2, 'hydrated', 10);
    assert.equal(watch.done, false);
    watch.shown(3, 'hydrated', 15);
    assert.equal(await watch.promise, true);
    assert.equal(events[0].event, 'shown');
    assert.equal(events[0].appMs, 15);
  });

  test('times out with notice when host never reports', async () => {
    const events: Record<string, any>[] = [];
    const watch = createShownWatch('mac', '/tmp/app/3', timing, 150, (e) => events.push(e), {}, { timeoutMs: 15 });
    assert.equal(await watch.promise, false);
    assert.equal(events.length, 1);
    assert.match(events[0].message, /did not report its first screen/);
  });
});
