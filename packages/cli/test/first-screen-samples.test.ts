import assert from 'node:assert/strict';
import { test } from 'vitest';
import { ZONES, compareSamples, type OpenRead, readKey, type Sample } from '../src/first-screen-samples.ts';

const read = (what: string, kind: OpenRead['kind'] = 'value'): OpenRead => ({ what, stack: `at ${what}`, kind });
const CLOCK = read('Date.now()');
const RANDOM = read('Math.random()');
const HOURS = read('getHours()', 'zone');

/** Whether a sample changes a read. */
const changed = (s: Sample, r: OpenRead) =>
  (r.kind === 'zone' ? s.zone !== undefined : !!s.value) && (!s.only || s.only === readKey(r));

function run(reads: OpenRead[], screen: (s: Sample) => string) {
  const samples: Sample[] = [];
  const result = compareSamples(reads, screen({}), (s) => {
    samples.push(s);
    return screen(s);
  });
  return { result, samples };
}

test('without a read nothing is evaluated again', () => {
  assert.deepEqual(
    run([], () => 'a'),
    { result: { screen: 'same' }, samples: [] },
  );
});

test('a value that is not on the screen costs the control and one evaluation per other value', () => {
  const { result, samples } = run([CLOCK, RANDOM, CLOCK], () => 'a');
  assert.deepEqual(result, { screen: 'same' });
  assert.deepEqual(samples, [{}, { value: 1 }, { value: 2 }]);
});

test('only the read that reached the screen is named', () => {
  const { result } = run([CLOCK, RANDOM, HOURS], (s) => (changed(s, RANDOM) ? 'b' : 'a'));
  assert.deepEqual(result, { screen: 'differs', reads: [RANDOM] });
});

test('reads that show only together are all named', () => {
  const { result } = run([CLOCK, RANDOM], (s) => (changed(s, CLOCK) && changed(s, RANDOM) ? 'b' : 'a'));
  assert.deepEqual(result, { screen: 'differs', reads: [CLOCK, RANDOM] });
});

test('a time zone that changes the screen at one end only is found, and apart from the clock', () => {
  for (const end of [-1, 1]) {
    const { result } = run([CLOCK, HOURS], (s) => (changed(s, HOURS) && Math.sign(s.zone!) === end ? 'b' : 'a'));
    assert.deepEqual(result, { screen: 'differs', reads: [HOURS] });
  }
});

test('a screen that differs with the same values cannot be compared', () => {
  let n = 0;
  assert.deepEqual(run([CLOCK], () => `${n++}`).result, { screen: 'unstable' });
});

test('what a real time zone changes of a moment, one of the samples changes too', () => {
  // The furthest zones with people, and minutes that are neither 0 nor 30: Asia/Kathmandu is UTC+5:45.
  const names = ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kathmandu', 'Asia/Kolkata', 'Asia/Seoul'];
  const parts = {
    year: (d: Date) => d.getUTCFullYear(),
    month: (d: Date) => d.getUTCMonth(),
    date: (d: Date) => d.getUTCDate(),
    weekday: (d: Date) => d.getUTCDay(),
    hour: (d: Date) => d.getUTCHours(),
    minutes: (d: Date) => d.getUTCMinutes(),
  };
  const offsetOf = (name: string, at: number) => {
    const local = new Date(at).toLocaleString('sv-SE', { timeZone: name }).replace(' ', 'T');
    return (Date.parse(`${local}Z`) - at) / 60_000;
  };
  const offsets = names.map((name) => offsetOf(name, Date.UTC(2026, 0, 1)));
  assert.deepEqual(offsets, [840, -660, 345, 330, 540]);
  const changes = new Map(Object.keys(parts).map((part) => [part, 0]));
  // Every minute of the three days around a year's end.
  for (let at = Date.UTC(2025, 11, 31); at < Date.UTC(2026, 0, 3); at += 60_000) {
    for (const [part, of] of Object.entries(parts)) {
      const differs = (minutes: number) => of(new Date(at + minutes * 60_000)) !== of(new Date(at));
      if (!offsets.some(differs)) continue;
      changes.set(part, changes.get(part)! + 1);
      assert.ok(ZONES.some(differs), `${part} at ${new Date(at).toISOString()}`);
    }
  }
  assert.ok(
    [...changes.values()].every((n) => n > 0),
    JSON.stringify([...changes]),
  );
});
