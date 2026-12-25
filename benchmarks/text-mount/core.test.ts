import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { asked, forSide, MUTATIONS, mutated, REACHED, results, TESTS, wrong } from './core.mjs';
import { counting, share, upper, visitsOnMain, worst } from './share.mjs';
import { CHANGES, changed } from './texts_patch.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, ROOT), 'utf8').replaceAll('\r\n', '\n');

test('each fault fits the core of this checkout', () => {
  const source = read('native/rust/crates/bake-core/src/doc/commit.rs');
  for (const mutation of MUTATIONS) {
    expect(mutated(source, mutation).length).toBe(source.length + mutation.fault.length);
    expect(TESTS).toContain(mutation.red);
  }
  expect(() => mutated('', MUTATIONS[0])).toThrow('0 times');
});

test('the counts of the kit are the tests of the Rust file', () => {
  const source = read('benchmarks/text-mount/core/text_scroll_counts.rs');
  expect([...source.matchAll(/^#\[test\]\nfn (\w+)/gm)].map(([, name]) => name).toSorted()).toEqual(TESTS);
  expect(source).toContain('fn time_of_a_visit()');
  expect(source).toContain(`fn ${REACHED}()`);
});

test('a side without the call for the characters of a word gets the counts without that host', () => {
  const source = read('benchmarks/text-mount/core/text_scroll_counts.rs');
  expect(source).toContain('doc.word_advances = Some(');
  expect(forSide(source, true)).toBe(source);
  const without = forSide(source, false);
  expect(without).not.toContain('word_advances');
  expect(without).toContain('doc.run_advances = Some(');
  // As in the source, where one `{` stands in quotes.
  const open = (text: string) => text.split('{').length - text.split('}').length;
  expect(open(without)).toBe(open(source));
  expect(() => forSide(source.replace('// <words>', ''), false)).toThrow('not where they were');
});

test('the measures of the core row are read from its own lines', () => {
  expect(asked('\nCOUNT fits 1001 1001\nCOUNT wrapped 2003 2003\ntest probe ... ok')).toEqual({ fits: 1001, wrapped: 2003 });
  expect(() => asked('COUNT fits 1001 1001')).toThrow('no counts');
});

test('a run counts only when every test ran, and only the wanted one is red', () => {
  const said = (states: string[]) => TESTS.map((name, i) => `test ${name} ... ${states[i]}`).join('\n');
  expect(wrong(results(said(['ok', 'ok', 'ok'])), undefined)).toBeUndefined();
  expect(wrong(results(said(['ok', 'FAILED', 'ok'])), TESTS[1])).toBeUndefined();
  expect(wrong(results(said(['ok', 'ok', 'ok'])), TESTS[1])).toBe(`${TESTS[1]}: ok`);
  expect(wrong(results(said(['FAILED', 'FAILED', 'ok'])), TESTS[1])).toBe(`${TESTS[0]}: FAILED`);
  expect(wrong(results(''), undefined)).toContain('did not run');
});

test('the lines for the number of texts fit this checkout', () => {
  for (const [file, changes] of Object.entries(CHANGES.android))
    expect(changed(file, read(file), changes)).toContain('gateTexts');
  for (const file of ['BakeUIKitHost.swift', 'BakeUIKitHostViewsAndHierarchy.swift'].map(
    (name) => `native/uikit/Sources/${name}`,
  ))
    expect(changed(file, read(file), (CHANGES.ios as Record<string, string[][]>)[file])).toContain('gateTexts');
  // The other three stand behind lines that scroll_patch.py adds.
  const gate = read('benchmarks/gate/scroll_patch.py').replaceAll('\\n', '\n').replaceAll('\\"', '"');
  for (const line of ['  public var gateCommits = 0\n', '      self.metrics.gateCommits += 1\n'])
    expect(gate).toContain(line);
  expect(gate).toContain(
    '"hostCalls=\\\\(gateAfter.gateHostCalls - gateBefore.gateHostCalls)")\n'.replaceAll('\\\\', '\\'.repeat(2)),
  );
  expect(() => changed('a', 'x', [['y', 'z']])).toThrow('found 0');
});

const start = (cpu: number, rows: string, texts: number) =>
  `x\ntext-address-scroll mainCpuMs=${cpu} rows=${rows} texts=${texts}\ny`;

test('of the starts of main the values that count most against us are taken', () => {
  const starts = [start(300, '10,11', 20), start(280, '10,10', 22), start(290, '9,9', 20), start(310, '9,9', 20)];
  expect(worst('android', 'address', starts)).toEqual({ cpuMs: 280, rows: 21, texts: 22 });
  expect(() => worst('android', 'address', starts.slice(1))).toThrow('3 starts');
  expect(() => worst('android', 'address', [...starts, 'text-address-scroll mainCpuMs=3'])).toThrow('too little');
  const ios =
    'text-wrapped-scroll 1 GATE_SCROLL steps=480 distance=9600 mainCpuMs=200.5 commits=7 hostCalls=9 texts=30';
  expect(worst('ios', 'wrapped', [ios, ios, ios, ios])).toEqual({ cpuMs: 200.5, rows: 200, texts: 30 });
});

test('only the starts that the run let through are taken', () => {
  const lines = ['a', 'b', 'c'];
  expect(counting(lines, undefined)).toEqual(lines);
  expect(counting(lines, { closed: null, used: [1, 3] })).toEqual(['a', 'c']);
  expect(() => counting(lines, { closed: 'CANNOT ANSWER: x', used: [1] })).toThrow('CANNOT ANSWER');
  expect(() => counting(lines, { closed: null, used: [1, 4] })).toThrow('not those');
});

test('the share is the mounts of the rows and the visits of all texts for each row', () => {
  // The page: +5 ms at the upper end over 500 rows = 10 µs a row. 100 rows = 1 ms of 100 ms.
  const mount = { base: 100e6, high: 5 };
  // +100 ns a visit, 20 texts, 100 rows = 0.2 ms.
  const visit = { base: 1000, high: 10 };
  const page = { text: 'address', cpuMs: 100, rows: 100, texts: 20 };
  const of = (more: object) => share({ mount, visit, bind: 1, ...page, ...more });
  expect(of({}).work).toBeCloseTo(1);
  expect(of({}).visits).toBeCloseTo(0.2);
  expect(of({ bind: 1.5 }).work).toBeCloseTo(1.5);
  expect(of({ bind: 0.5 }).work).toBeCloseTo(1); // fewer calls than a mount give nothing back
  expect(upper({ base: 100, high: -2 })).toBe(0);
  expect(of({ visit: { base: 1000, high: -5 } }).visits).toBe(0);
  expect(() => of({ bind: Number('') })).toThrow('calls');
  expect(visitsOnMain(visit, page)).toBeCloseTo(2);
});
