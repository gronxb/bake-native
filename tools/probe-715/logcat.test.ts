import assert from 'node:assert/strict';
import { test } from 'vitest';
import { crashOf, noteOf, pidOf } from './logcat.ts';

const at = '12-24 12:41:00.123';
const report = (writer: number, pid: number, frame: string) => [
  `${at}  ${writer}  ${writer} F DEBUG   : *** *** ***`,
  `${at}  ${writer}  ${writer} F DEBUG   : pid: ${pid}, tid: ${pid}, name: akenative.test  >>> com.bakenative.test <<<`,
  `${at}  ${writer}  ${writer} F DEBUG   : signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x8`,
  `${at}  ${writer}  ${writer} F DEBUG   :     #00 pc 0001  libbakenative.so (${frame})`,
];
const own = (pid: number, text: string) => `${at}  ${pid}  ${pid + 1} I PROBE715: ${text}`;
const log = [
  own(100, 'TRY press-0'),
  own(100, 'PROBE press-0 answersAfter=0 logs=[old]'),
  ...report(900, 100, 'old'),
  own(200, 'TRY press-1'),
  ...report(901, 200, 'new'),
].join('\n');

test('a try gets its own crash and note, not those of the try before', () => {
  assert.equal(pidOf(log, 'press-1'), '200');
  assert.equal(noteOf(log, '200', 'press-1'), undefined);
  assert.deepEqual(crashOf(log, '200'), [
    'signal 11 (SIGSEGV), code 1 (SEGV_MAPERR), fault addr 0x8',
    '    #00 pc 0001  libbakenative.so (new)',
  ]);
  assert.match(noteOf(log, '100', 'press-0')!, /logs=\[old\]/);
  assert.match(crashOf(log, '100').join(), /\(old\)/);
});

test('without lines of the try there is nothing to report', () => {
  assert.equal(pidOf(log, 'press-2'), undefined);
  assert.equal(pidOf(log, 'press'), undefined);
  assert.deepEqual(crashOf(log, '20'), []);
});
