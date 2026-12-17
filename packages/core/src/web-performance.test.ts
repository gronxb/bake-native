// Conformance tests for BakeNative's Web Performance API (packages/core/src/web-performance.js),
// ported from Deno's performance.test.ts and Bun's performance.test.js & performance-entries.test.ts.
import { describe, expect, test } from 'vitest';
import {
  BakePerformance,
  BakePerformanceEntry,
  BakePerformanceMark,
  BakePerformanceMeasure,
  BakePerformanceObserver,
  BakePerformanceObserverEntryList,
  createPerformance,
  installWebPerformance,
} from './web-performance.js';

describe('Performance: timeOrigin, monotonic now(), illegal constructors, EventTarget', () => {
  test('performance.now() advances monotonically and is not a constructor (Bun performance.test.js)', async () => {
    let t = 10;
    const { performance } = createPerformance({ now: () => t });
    const first = performance.now();
    t = 12.5;
    const second = performance.now();
    // Backwards jump from clock source is clamped to remain monotonic
    t = 5;
    const third = performance.now();
    t = 20;
    const fourth = performance.now();

    expect(first).toBeLessThanOrEqual(second);
    expect(second).toBeLessThanOrEqual(third);
    expect(third).toBe(12.5);
    expect(third).toBeLessThanOrEqual(fourth);
    expect(fourth).toBe(20);

    // performance.now is not a constructor
    expect(() => new (performance.now as any)()).toThrow(TypeError);
    expect(() => Reflect.construct(performance.now as any, [])).toThrow(TypeError);
    expect(typeof performance.now()).toBe('number');
  });

  test('performance.now() advances over real setTimeout (Deno performanceNow)', async () => {
    const { performance } = createPerformance();
    const start = performance.now();
    await new Promise((r) => setTimeout(r, 15));
    const end = performance.now();
    expect(Math.ceil(end - start)).toBeGreaterThanOrEqual(10);
  });

  test('timeOrigin & toJSON() (Deno timeOrigin / performanceToJSON)', () => {
    const { performance } = createPerformance();
    expect(performance.timeOrigin).toBeGreaterThan(0);
    expect(Date.now()).toBeGreaterThanOrEqual(performance.timeOrigin);
    expect(Math.abs(performance.timeOrigin + performance.now() - Date.now())).toBeLessThan(1000);

    const json = performance.toJSON();
    expect(json).toEqual({ timeOrigin: performance.timeOrigin });
    expect(Object.prototype.toString.call(performance)).toBe('[object Performance]');
  });

  test('illegal constructors throw TypeError (Deno performanceIllegalConstructor)', () => {
    expect(() => new (BakePerformance as any)()).toThrow(new TypeError('Illegal constructor'));
    expect(BakePerformance.length).toBe(0);

    expect(() => new (BakePerformanceEntry as any)()).toThrow(new TypeError('Illegal constructor'));
    expect(BakePerformanceEntry.length).toBe(0);

    expect(() => new (BakePerformanceMeasure as any)()).toThrow(new TypeError('Illegal constructor'));
    expect(BakePerformanceMeasure.length).toBe(0);

    expect(() => new (BakePerformanceObserverEntryList as any)()).toThrow(new TypeError('Illegal constructor'));
    expect(BakePerformanceObserverEntryList.length).toBe(0);
  });

  test('performance is an EventTarget (Deno performanceIsEventTarget)', async () => {
    const { performance } = createPerformance();
    expect(performance).toBeInstanceOf(EventTarget);
    let fired = false;
    performance.addEventListener(
      'test',
      () => {
        fired = true;
      },
      { once: true },
    );
    performance.dispatchEvent(new Event('test'));
    expect(fired).toBe(true);
  });

  test('resource timing compatibility stubs (Bun performance.test.js)', () => {
    const { performance } = createPerformance();
    expect(() => performance.clearResourceTimings()).not.toThrow();
    expect(() => performance.setResourceTimingBufferSize(10)).not.toThrow();
    let called = false;
    performance.onresourcetimingbufferfull = () => {
      called = true;
    };
    performance.onresourcetimingbufferfull();
    expect(called).toBe(true);
  });
});

describe('PerformanceMark & performance.mark() / clearMarks()', () => {
  test('performance.mark() creates entry with detail=null, duration=0, and records it (Deno)', () => {
    let clock = 42.5;
    const { performance, PerformanceMark, PerformanceEntry } = createPerformance({ now: () => clock });
    const mark = performance.mark('test');
    expect(mark).toBeInstanceOf(PerformanceMark);
    expect(mark).toBeInstanceOf(BakePerformanceMark);
    expect(mark).toBeInstanceOf(PerformanceEntry);
    expect(mark.detail).toBeNull();
    expect(mark.name).toBe('test');
    expect(mark.entryType).toBe('mark');
    expect(mark.startTime).toBe(42.5);
    expect(mark.duration).toBe(0);
    expect(mark.toJSON()).toEqual({
      name: 'test',
      entryType: 'mark',
      startTime: 42.5,
      duration: 0,
      detail: null,
    });
    expect(Object.prototype.toString.call(mark)).toBe('[object PerformanceMark]');

    const entries = performance.getEntries();
    expect(entries[entries.length - 1]).toBe(mark);
    const byName = performance.getEntriesByName('test', 'mark');
    expect(byName[byName.length - 1]).toBe(mark);
  });

  test('performance.mark() structured-clones detail (plain object, ArrayBuffer, SubUint8Array - Deno)', () => {
    const { performance, PerformanceMark } = createPerformance({ now: () => 5 });

    const detailObj = { foo: 'foo' };
    const mark1 = performance.mark('obj', { detail: detailObj });
    expect(mark1).toBeInstanceOf(PerformanceMark);
    expect(mark1.detail).toEqual({ foo: 'foo' });
    expect(mark1.detail).not.toBe(detailObj);

    const detailBuf = new ArrayBuffer(10);
    new Uint8Array(detailBuf)[0] = 7;
    const mark2 = performance.mark('buf', { detail: detailBuf });
    expect(mark2.detail).toBeInstanceOf(ArrayBuffer);
    expect(mark2.detail).not.toBe(detailBuf);
    expect(new Uint8Array(mark2.detail)[0]).toBe(7);

    class SubUint8Array extends Uint8Array {}
    const detailSub = new SubUint8Array([1, 2]);
    const mark3 = performance.mark('sub', { detail: detailSub });
    expect(mark3.detail).toBeInstanceOf(Uint8Array);
    expect(mark3.detail).not.toBeInstanceOf(SubUint8Array);
    expect(mark3.detail).not.toBe(detailSub);
    expect([...mark3.detail]).toEqual([1, 2]);
  });

  test('new PerformanceMark() validates arguments and negative startTime, does not buffer', () => {
    const { performance, PerformanceMark } = createPerformance({ now: () => 12 });
    expect(() => new (PerformanceMark as any)()).toThrow(TypeError);
    expect(() => new PerformanceMark('neg', { startTime: -1 })).toThrow(TypeError);
    expect(() => new PerformanceMark('nan', { startTime: NaN })).toThrow(TypeError);
    expect(() => new PerformanceMark('inf', { startTime: Infinity })).toThrow(TypeError);

    const standalone = new PerformanceMark('standalone', { startTime: 3, detail: { ok: true } });
    expect(standalone.startTime).toBe(3);
    expect(standalone.detail).toEqual({ ok: true });
    expect(performance.getEntries()).toEqual([]);

    const defaultTime = new PerformanceMark('now-mark');
    expect(defaultTime.startTime).toBe(12);
  });

  test('mark with empty name keeps it (Bun performance-entries.test.ts)', () => {
    const { performance } = createPerformance({ now: () => 1 });
    for (let i = 0; i < 20; i++) performance.mark('');
    expect(performance.getEntriesByType('mark').map((it: any) => it.name)).toEqual(Array(20).fill(''));
    performance.clearMarks();
    expect(performance.getEntriesByType('mark')).toEqual([]);
  });
});

describe('PerformanceMeasure & performance.measure() / clearMeasures()', () => {
  test('measure with startMark, endMark, and undefined start (Deno performanceMeasure)', () => {
    let clock = 50;
    const { performance, PerformanceMeasure } = createPerformance({ now: () => clock });
    const mark1 = performance.mark('mark1');
    clock = 175;
    const measure1 = performance.measure('measure1', 'mark1');
    const measure2 = performance.measure('measure2', undefined, 'mark1');

    expect(measure1).toBeInstanceOf(PerformanceMeasure);
    expect(measure1).toBeInstanceOf(BakePerformanceMeasure);
    expect(measure1.detail).toBeNull();
    expect(measure1.name).toBe('measure1');
    expect(measure1.entryType).toBe('measure');
    expect(measure1.startTime).toBe(50);
    expect(measure1.duration).toBe(125);

    expect(measure2.startTime).toBe(0);
    expect(measure2.duration).toBe(mark1.startTime);
    expect(Object.prototype.toString.call(measure1)).toBe('[object PerformanceMeasure]');
    expect(measure1.toJSON()).toEqual({
      name: 'measure1',
      entryType: 'measure',
      startTime: 50,
      duration: 125,
      detail: null,
    });
  });

  test('measure with options object { start, duration, end, detail } and numeric timestamps', () => {
    let clock = 200;
    const { performance } = createPerformance({ now: () => clock });
    performance.mark('a', { startTime: 10 });
    performance.mark('a', { startTime: 30 }); // latest mark wins!
    performance.mark('b', { startTime: 90 });

    const m1 = performance.measure('from-marks', { start: 'a', end: 'b', detail: { tag: 1 } });
    expect(m1.startTime).toBe(30);
    expect(m1.duration).toBe(60);
    expect(m1.detail).toEqual({ tag: 1 });

    const m2 = performance.measure('start-dur', { start: 15, duration: 25 });
    expect(m2.startTime).toBe(15);
    expect(m2.duration).toBe(25);

    const m3 = performance.measure('end-dur', { end: 100, duration: 40 });
    expect(m3.startTime).toBe(60);
    expect(m3.duration).toBe(40);

    const m4 = performance.measure('start-only', { start: 50 });
    expect(m4.startTime).toBe(50);
    expect(m4.duration).toBe(150);

    const m5 = performance.measure('end-only', { end: 80 });
    expect(m5.startTime).toBe(0);
    expect(m5.duration).toBe(80);

    // Reverse marks produce negative duration
    const m6 = performance.measure('reverse', 'b', 'a');
    expect(m6.startTime).toBe(90);
    expect(m6.duration).toBe(-60);
  });

  test('measure validation: TypeError for invalid option combos, SyntaxError DOMException for missing mark', () => {
    const { performance } = createPerformance({ now: () => 50 });
    performance.mark('m1', { startTime: 10 });

    expect(() => (performance.measure as any)()).toThrow(TypeError);
    // All 3 of start + duration + end
    expect(() => performance.measure('bad', { start: 1, duration: 2, end: 3 })).toThrow(TypeError);
    // duration/detail without start or end
    expect(() => performance.measure('bad', { duration: 10 })).toThrow(TypeError);
    expect(() => performance.measure('bad', { detail: 'x' })).toThrow(TypeError);
    // options object + endMark
    expect(() => performance.measure('bad', { start: 1 }, 'm1')).toThrow(TypeError);
    // Negative timestamp
    expect(() => performance.measure('bad', { start: -5 })).toThrow(TypeError);
    expect(() => performance.measure('bad', { end: -1 })).toThrow(TypeError);

    // Missing mark throws DOMException with name === 'SyntaxError'
    let err: any;
    try {
      performance.measure('missing', 'no-such-mark');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('SyntaxError');
  });

  test('getEntries() omits entries removed by clearMarks(name) and clearMeasures(name) (Bun)', () => {
    let clock = 1;
    const { performance } = createPerformance({ now: () => clock++ });

    performance.mark('kept-mark');
    performance.mark('dropped-mark');
    performance.mark('dropped-mark');
    performance.clearMarks('dropped-mark');
    performance.clearMarks('missing-mark');

    performance.measure('kept-measure');
    performance.measure('dropped-measure');
    performance.measure('dropped-measure');
    performance.clearMeasures('dropped-measure');
    performance.clearMeasures('missing-measure');

    const names = (entries: any[]) => entries.map((e) => `${e.entryType}:${e.name}`).sort();
    expect(names(performance.getEntries())).toEqual(['mark:kept-mark', 'measure:kept-measure']);
    expect(names(performance.getEntriesByType('mark'))).toEqual(['mark:kept-mark']);
    expect(names(performance.getEntriesByType('measure'))).toEqual(['measure:kept-measure']);

    performance.mark('kept-mark');
    performance.measure('kept-measure');
    expect(names(performance.getEntries())).toEqual([
      'mark:kept-mark',
      'mark:kept-mark',
      'measure:kept-measure',
      'measure:kept-measure',
    ]);

    performance.clearMarks();
    performance.clearMeasures();
    expect(performance.getEntries()).toEqual([]);
  });

  test('entries with equal startTime come in creation order, marks first (Bun performance-entries.test.ts)', async () => {
    const { performance, PerformanceObserver } = createPerformance({ now: () => 5 });
    const marks = Array.from({ length: 40 }, (_, i) => `mark-${i}`);
    const measures = marks.map((name) => name.replace('mark', 'measure'));

    for (const name of measures) performance.measure(name, { start: 5, end: 6 });
    for (const name of marks) performance.mark(name, { startTime: 5 });

    const names = (entries: any[]) => entries.map((e) => e.name);
    expect(names(performance.getEntries())).toEqual([...marks, ...measures]);
    expect(names(performance.getEntriesByType('mark'))).toEqual(marks);
    expect(names(performance.getEntriesByType('measure'))).toEqual(measures);

    const bufferedEntries = await new Promise<any[]>((resolve) => {
      const observer = new PerformanceObserver((list: any) => {
        resolve(list.getEntries());
        observer.disconnect();
      });
      observer.observe({ type: 'mark', buffered: true });
    });
    expect(names(bufferedEntries)).toEqual(marks);
  });
});

describe('PerformanceObserver & PerformanceObserverEntryList', () => {
  test('supportedEntryTypes is frozen ["mark", "measure"]', () => {
    expect(BakePerformanceObserver.supportedEntryTypes).toEqual(['mark', 'measure']);
    expect(Object.isFrozen(BakePerformanceObserver.supportedEntryTypes)).toBe(true);
  });

  test('batches entries via microtask and supports entryList filtering', async () => {
    let clock = 10;
    const { performance, PerformanceObserver, PerformanceObserverEntryList } = createPerformance({
      now: () => clock++,
    });

    const batches: any[] = [];
    const observer = new PerformanceObserver((list: any, obs: any) => {
      expect(list).toBeInstanceOf(PerformanceObserverEntryList);
      expect(list).toBeInstanceOf(BakePerformanceObserverEntryList);
      expect(obs).toBe(observer);
      batches.push({
        all: list.getEntries().map((e: any) => e.name),
        marks: list.getEntriesByType('mark').map((e: any) => e.name),
        byName: list.getEntriesByName('m1', 'mark').map((e: any) => e.name),
      });
    });
    observer.observe({ entryTypes: ['mark', 'measure'] });

    performance.mark('m1');
    performance.measure('meas1', 'm1');
    expect(batches.length).toBe(0); // async microtask delivery

    await Promise.resolve();
    expect(batches).toEqual([
      {
        all: ['m1', 'meas1'],
        marks: ['m1'],
        byName: ['m1'],
      },
    ]);

    // takeRecords drains synchronously before microtask fires
    performance.mark('m2');
    const taken = observer.takeRecords();
    expect(taken.map((e: any) => e.name)).toEqual(['m2']);
    await Promise.resolve();
    expect(batches.length).toBe(1);

    observer.disconnect();
    performance.mark('m3');
    await Promise.resolve();
    expect(batches.length).toBe(1);
  });

  test('observe() validation: TypeError & InvalidModificationError', () => {
    const { PerformanceObserver } = createPerformance();
    expect(() => new (PerformanceObserver as any)()).toThrow(TypeError);
    expect(() => new (PerformanceObserver as any)(123)).toThrow(TypeError);

    const obs = new PerformanceObserver(() => {});
    expect(() => (obs.observe as any)()).toThrow(TypeError);
    expect(() => obs.observe({} as any)).toThrow(TypeError);
    expect(() => obs.observe({ entryTypes: ['mark'], type: 'mark' } as any)).toThrow(TypeError);
    expect(() => obs.observe({ entryTypes: ['mark'], buffered: true } as any)).toThrow(TypeError);

    obs.observe({ entryTypes: ['mark'] });
    expect(() => obs.observe({ type: 'measure' })).toThrow(DOMException);
    obs.disconnect();

    // After disconnect, can switch modes cleanly
    obs.observe({ type: 'mark' });
    obs.observe({ type: 'measure' });
    expect(() => obs.observe({ entryTypes: ['mark'] })).toThrow(DOMException);
    obs.disconnect();
  });
});

describe('installWebPerformance', () => {
  test('wraps minimal Hermes-style g.performance.now() and installs full API & classes', () => {
    let ticks = 100;
    const g: Record<string, any> = {
      performance: {
        now() {
          return ticks;
        },
      },
    };
    const perf = installWebPerformance(g);
    expect(perf).toBe(g.performance);
    expect(g.performance.now()).toBe(100);
    ticks = 142.5;
    expect(g.performance.now()).toBe(142.5);
    expect(typeof g.performance.timeOrigin).toBe('number');
    expect(Math.abs(g.performance.timeOrigin + 142.5 - Date.now())).toBeLessThan(1000);

    expect(typeof g.Performance).toBe('function');
    expect(typeof g.PerformanceEntry).toBe('function');
    expect(typeof g.PerformanceMark).toBe('function');
    expect(typeof g.PerformanceMeasure).toBe('function');
    expect(typeof g.PerformanceObserver).toBe('function');
    expect(typeof g.PerformanceObserverEntryList).toBe('function');

    const mark = g.performance.mark('boot');
    expect(mark).toBeInstanceOf(g.PerformanceMark);
    expect(mark.startTime).toBe(142.5);

    // Second install without force returns existing upgraded performance
    expect(installWebPerformance(g)).toBe(perf);
  });
});
