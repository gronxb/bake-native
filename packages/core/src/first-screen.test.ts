// The values a baked first screen refuses (first-screen.js): while baking each read is recorded
// and answered with a stand-in, so the render goes on and one bake finds every read; the reads
// then fail it together. Outside a bake nothing changes.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import './bake-prelude.js';
import {
  createCaughtErrorReporter,
  installBakeTraps,
  recordRead,
  serializeCaughtError,
  shouldCaptureCaughtErrors,
  throwIfRead,
} from './first-screen.js';
import { invoke, NativeModuleRegistry } from './native.js';
import { Dimensions, PixelRatio } from './platform.js';
import { createStyleEngine } from './style.js';

const { FirstScreenReads, openReads } = globalThis.__bakeBake;

/** The reads the build compares instead of refusing them (first-screen-samples.ts), emptied. */
const takeOpenReads = () => openReads.splice(0).map((r) => r.what);

function baking(fn) {
  globalThis.__bakeBaking = true;
  const restore = installBakeTraps();
  try {
    fn();
  } finally {
    restore();
    delete globalThis.__bakeBaking;
  }
}

test('a required handle is safe to import, but availability and calls depend on the device', () => {
  baking(() => {
    const greeter = NativeModuleRegistry.getEnforcing<{ hello(): string }>('Greeter');
    throwIfRead();
    assert.equal(NativeModuleRegistry.get('Optional'), null);
    assert.equal(greeter.hello(), undefined);
  });
  assert.throws(
    throwIfRead,
    (e) =>
      e instanceof FirstScreenReads &&
      e.reads.map((r) => r.what).join() === "hasNative('Optional'),native.Greeter.hello",
  );
});

test('invoke records the native member instead of calling it during a bake', () => {
  baking(() => assert.equal(invoke('Greeting', 'hello'), undefined));
  assert.throws(throwIfRead, (e) => e instanceof FirstScreenReads && e.reads[0].what === 'native.Greeting.hello');
});

test('a render that throws after its reads fails with them, and the error it threw as their cause', () => {
  const thrown = new Error('first render crash');
  baking(() => Date.now());
  assert.throws(
    () => throwIfRead(thrown),
    (e) => e instanceof FirstScreenReads && e.reads[0].what === 'Date.now()' && e.cause === thrown,
  );
  // No reads: nothing to throw, whatever the render threw.
  throwIfRead(thrown);
});

test('time, randomness and Intl fail a render together; local time is left to the comparison', () => {
  const now = Date.now;
  baking(() => {
    assert.equal(Date.now(), 0);
    assert.equal(new Date().getTime(), 0);
    assert.equal(typeof Date(), 'string');
    assert.equal(performance.now(), 0);
    assert.equal(Math.random(), 0);
    assert.equal(typeof crypto.randomUUID(), 'string');
    assert.equal(new Intl.NumberFormat('de').format(1234.5), '1,234.5');
    assert.equal((1234).toLocaleString('de'), '1,234');
    // Local time follows the sample's time zone (UTC without one), never the machine's.
    const d = new Date(2026, 0, 1);
    assert.ok(d instanceof Date);
    assert.equal(d.getFullYear(), 2026);
    assert.equal(d.toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(d.toLocaleDateString(), '1/1/2026');
  });
  assert.throws(
    throwIfRead,
    (e) =>
      e instanceof FirstScreenReads &&
      JSON.stringify(e.reads.map((r) => r.what)) ===
        JSON.stringify([
          'Date.now()',
          'new Date()',
          'Date()',
          'performance.now()',
          'Math.random()',
          'crypto.randomUUID()',
          'Intl.NumberFormat',
          'Number.prototype.toLocaleString()',
          'Date.prototype.toLocaleDateString()',
        ]) &&
      e.reads.every((r) => typeof r.stack === 'string') &&
      e.message.startsWith('FirstScreenReads: ['),
  );
  assert.deepEqual(takeOpenReads(), ['new Date() with local calendar fields', 'Date.prototype.getFullYear()']);
  // Read once: nothing left, and everything is back.
  throwIfRead();
  assert.equal(Date.now, now);
  assert.equal(typeof Math.random(), 'number');
  assert.equal(new Intl.NumberFormat('en').format(1234), '1,234');
});

test('a day with a daylight-saving change on the build machine gives the same local time as any other machine', () => {
  // 02:30 does not exist in New York on 2026-03-08, and 01:30 comes twice on 2026-11-01.
  const texts = ['2026-03-08 02:30', '2026-03-08T02:30', 'Mar 8, 2026 2:30 AM', '03-08-2026', '2026/11/1 01:30'];
  const results = ['UTC', 'America/New_York', 'Asia/Seoul', 'Australia/Lord_Howe'].map((tz) => {
    const before = process.env.TZ;
    process.env.TZ = tz;
    try {
      const offset = new Date(1772953200000).getTimezoneOffset();
      const seen: unknown[] = [];
      baking(() => {
        for (const text of texts) seen.push(new Date(text).getTime(), String(new Date(text)));
        const day = new Date(2026, 2, 8);
        for (let hour = 0; hour < 5; hour++) seen.push(day.setHours(hour, 30), day.getHours(), day.getTimezoneOffset());
        // A zone in the text is the text's own, whatever the machine has.
        for (const text of [
          'Mar 8 2026 02:30 EST',
          '2026-03-08 02:30 -0500',
          'Sun Mar 08 2026 02:30:00 GMT+0900 (KST)',
        ])
          seen.push(Date.parse(text));
      });
      return { offset, seen, reads: takeOpenReads() };
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
  assert.deepEqual(
    results.map((r) => r.offset),
    [0, 240, -540, -660],
  );
  const [utc, ...others] = results;
  assert.equal(utc.seen[0], Date.UTC(2026, 2, 8, 2, 30));
  assert.deepEqual(utc.seen.slice(-3), [
    Date.UTC(2026, 2, 8, 7, 30),
    Date.UTC(2026, 2, 8, 7, 30),
    Date.UTC(2026, 2, 7, 17, 30),
  ]);
  for (const other of others) {
    assert.deepEqual(other.seen, utc.seen);
    assert.deepEqual(other.reads, utc.reads);
  }
  // Every text without a zone is a read of the device's zone.
  assert.equal(utc.reads.filter((what) => what.startsWith('Date parsing')).length, texts.length * 2);
});

test('a date text that names its moment is no read of the time zone', () => {
  baking(() => {
    assert.equal(new Date('2026-03-08').getTime(), Date.UTC(2026, 2, 8));
    assert.equal(new Date('2026-03').getTime(), Date.UTC(2026, 2));
    assert.equal(new Date('2026-03-08T02:30Z').getTime(), Date.UTC(2026, 2, 8, 2, 30));
    assert.equal(new Date('2026-03-08T02:30+09:00').getTime(), Date.UTC(2026, 2, 7, 17, 30));
    assert.equal(Date.parse('2026-03-08T02:30:15.250-05:00'), Date.UTC(2026, 2, 8, 7, 30, 15, 250));
    assert.equal(Date.parse('Sun, 08 Mar 2026 02:30:00 GMT'), Date.UTC(2026, 2, 8, 2, 30));
  });
  throwIfRead();
  assert.deepEqual(takeOpenReads(), []);
});

test('collation and case mapping are reads too, answered in code point order and plain case', () => {
  const compare = String.prototype.localeCompare;
  baking(() => {
    assert.deepEqual(
      ['b', 'a', 'B', 'ä'].sort((x, y) => x.localeCompare(y, 'de')),
      ['B', 'a', 'b', 'ä'],
    );
    assert.equal('i'.toLocaleUpperCase('tr'), 'I');
    assert.equal('İ'.toLocaleLowerCase(), 'i̇');
  });
  assert.throws(
    throwIfRead,
    (e) =>
      JSON.stringify([...new Set(e.reads.map((r) => r.what))]) ===
      JSON.stringify([
        'String.prototype.localeCompare()',
        'String.prototype.toLocaleUpperCase()',
        'String.prototype.toLocaleLowerCase()',
      ]),
  );
  assert.equal(String.prototype.localeCompare, compare);
  assert.equal('a'.localeCompare('B'), -1);
});

test('an engine without Intl gets the same read, not a ReferenceError (a Hermes built without Intl)', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'Intl');
  delete globalThis.Intl;
  try {
    let withIntl;
    baking(() => {
      assert.equal(typeof Intl, 'object');
      assert.equal(new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(12), '1');
      assert.equal(Intl.DateTimeFormat().format(0), '1');
      assert.equal(typeof Intl.getCanonicalLocales('en'), 'object');
    });
    assert.throws(throwIfRead, (e) => {
      withIntl = e.reads.map((r) => r.what);
      return e instanceof FirstScreenReads && e.reads.every((r) => typeof r.stack === 'string');
    });
    assert.deepEqual(withIntl.slice(0, 3), ['Intl.NumberFormat', 'Intl.DateTimeFormat', 'Intl.getCanonicalLocales']);
    // The stand-in goes with the bake: the engine has no Intl again.
    assert.equal(typeof globalThis.Intl, 'undefined');
  } finally {
    Object.defineProperty(globalThis, 'Intl', real);
  }
  // With Intl the first read is reported the same way.
  baking(() => new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(12));
  assert.throws(throwIfRead, (e) => e.reads[0].what === 'Intl.NumberFormat');
});

test('host.props and native members record only while baking', () => {
  assert.equal(recordRead('host.props'), false);
  throwIfRead();
  globalThis.__bakeBaking = true;
  try {
    assert.equal(recordRead('host.props'), true);
  } finally {
    delete globalThis.__bakeBaking;
  }
  assert.throws(throwIfRead, (e) => e.reads[0].what === 'host.props');
});

test('new Worker() is recorded during a first-screen bake and returns a no-op stand-in', () => {
  baking(() => {
    const w = new (globalThis as any).Worker('chunks/worker-test.hbc');
    w.postMessage({ ping: 1 });
    w.terminate();
  });
  assert.throws(throwIfRead, (e) => e instanceof FirstScreenReads && e.reads[0].what === 'new Worker()');
});

test('a global the host adds between two installs is trapped by the second, and every value comes back', () => {
  const [now, random] = [Date.now, Math.random];
  const alert = () => 'shown';
  const g = globalThis as any;
  g.__bakeBaking = true;
  const early = installBakeTraps();
  g.alert = alert;
  const mount = installBakeTraps();
  try {
    g.alert('Hi');
    assert.equal(Date.now(), 0);
    assert.equal(new Date().getTime(), 0);
  } finally {
    mount();
    assert.equal(g.alert, alert);
    early();
    delete g.__bakeBaking;
  }
  // One record per read: the second install does not wrap the first one's stand-ins.
  assert.throws(
    throwIfRead,
    (e) => JSON.stringify(e.reads.map((r) => r.what)) === JSON.stringify(['alert()', 'Date.now()', 'new Date()']),
  );
  assert.equal(g.alert, alert);
  delete g.alert;
  assert.equal(Date.now, now);
  assert.equal(Math.random, random);
});

test('a bake without the prelude fails closed; outside a bake nothing is recorded', () => {
  const prelude = globalThis.__bakeBake;
  delete globalThis.__bakeBake;
  try {
    assert.equal(recordRead('Date.now()'), false);
    globalThis.__bakeBaking = true;
    assert.throws(installBakeTraps, /bake prelude is not loaded/);
  } finally {
    delete globalThis.__bakeBaking;
    globalThis.__bakeBake = prelude;
  }
});

test('the window size and pixel ratio are first-screen reads; outside a bake they are not', () => {
  assert.equal(typeof Dimensions.get('window').width, 'number');
  assert.equal(typeof PixelRatio.get(), 'number');
  throwIfRead();
  baking(() => {
    Dimensions.get('window');
    Dimensions.get('screen');
    PixelRatio.get();
    PixelRatio.getPixelSizeForLayoutSize(10);
    PixelRatio.roundToNearestPixel(1.3);
  });
  assert.throws(
    throwIfRead,
    (e) =>
      assert.deepEqual(
        e.reads.map((r) => r.what),
        [
          "Dimensions.get('window')",
          "Dimensions.get('screen')",
          'PixelRatio.get()',
          'PixelRatio.getPixelSizeForLayoutSize()',
          'PixelRatio.roundToNearestPixel()',
        ],
      ) ?? true,
  );
});

test('StyleSheet.hairlineWidth is not a first-screen read', () => {
  const { StyleSheet } = createStyleEngine(false);
  baking(() => assert.ok(StyleSheet.hairlineWidth > 0));
  throwIfRead();
});

test('caught error reporter captures ErrorBoundary details during baking/preview and is disabled in live runtime or prefetch probe', () => {
  assert.equal(shouldCaptureCaughtErrors({}), false);
  assert.equal(shouldCaptureCaughtErrors({ __bakeBaking: true }), true);
  assert.equal(shouldCaptureCaughtErrors({ __bakeBakePreview: true }), true);
  assert.equal(shouldCaptureCaughtErrors({ __bakeCaptureCaughtErrors: true }), true);
  assert.equal(shouldCaptureCaughtErrors({ __bakeCaptureCaughtErrors: true, __bakePrefetchProbe: true }), false);

  class MyBoundary {}
  const serialized = serializeCaughtError(new Error('widget boom'), {
    componentStack: '\n    at BrokenWidget\n    at MyBoundary',
    errorBoundary: new MyBoundary(),
  });
  assert.equal(serialized.message, 'widget boom');
  assert.match(serialized.stack, /widget boom/);
  assert.equal(serialized.boundary, 'MyBoundary');
  assert.equal(serialized.componentStack, '\n    at BrokenWidget\n    at MyBoundary');

  // Plain object or missing errorBoundary omits boundary cleanly.
  assert.equal(serializeCaughtError('string throw', { errorBoundary: {} }).boundary, undefined);
  assert.equal(serializeCaughtError('string throw', undefined).message, 'string throw');

  const posted: Array<[string, string]> = [];
  assert.equal(
    createCaughtErrorReporter({}, () => {}),
    undefined,
  );
  const reporter = createCaughtErrorReporter({ __bakeCaptureCaughtErrors: true }, (ch, json) =>
    posted.push([ch, json]),
  );
  assert.equal(typeof reporter, 'function');
  reporter!(new Error('boundary caught'), { errorBoundary: new MyBoundary() });
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], 'caughtError');
  const payload = JSON.parse(posted[0][1]);
  assert.equal(payload.message, 'boundary caught');
  assert.equal(payload.boundary, 'MyBoundary');
});
