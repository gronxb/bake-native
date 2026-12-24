// node --test test/counts.test.mjs : counts.mjs on real old results, and on broken copies of them.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { bytesProblems, caretProblems, emulatorRetries, summary } from '../counts.mjs';
const E = join(homedir(), 'bn-evidence');
function run(stage, { exit = '0', src, change, commit } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'counts-'));
  const file = stage.kind === 'device' ? 'run.log' : 'report.json';
  if (src) { cpSync(join(E, src), join(dir, file)); if (change) writeFileSync(join(dir, file), change(readFileSync(join(dir, file), 'utf8'))); }
  if (exit !== null) writeFileSync(join(dir, 'x.exit'), exit + '\n');
  writeFileSync(join(dir, 'expected.json'), JSON.stringify({ api: 34, commit, stages: [{ name: 's', files: [file], exit: 'x.exit', ...stage }] }));
  return summary(dir);
}
const green = { src: 'lease34d-1224/859-out/report.json' }, e2e = (n, o) => ({ kind: 'e2e', passed: n, ...o });
const dev = { src: 'lease34d-1224/dev844-run.log' }, device = { kind: 'device', passed: 23, skipped: 9 };
const red = (s, re) => { assert.equal(s.ok, false, s.text); assert.match(s.text, re); };
test('a green E2E run', () => assert.equal(run(e2e(15), green).ok, true));
test('one test fewer than expected', () => red(run(e2e(16), green), /15 passed, expected 16/));
test('red tests, with the failing line', () => red(run(e2e(4), { src: 'lease34c-1224/844-base-out/report.json', exit: '1' }), /4 failed[\s\S]*red: scenarios\/text-onchange\/long-text.*expect\.toHaveValue failed/));
test('three red, three green', () => red(run(e2e(6), { src: 'lease34-1224/801-red-out/report.json', exit: '1' }), /\| 3 \/ 3 \/ 0 \|/));
test('exit 0 without a test', () => red(run(e2e(0), { ...green, change: (t) => { const j = JSON.parse(t); j.run.results = []; return JSON.stringify(j); } }), /no test ran/));
test('no report', () => red(run(e2e(15), {}), /no report\.json/));
test('no exit code', () => red(run(e2e(15), { ...green, exit: null }), /did not end/));
test('a cut report', () => red(run(e2e(15), { ...green, change: (t) => t.slice(0, 5000) }), /not readable/));
test('another commit', () => red(run(e2e(15), { ...green, commit: 'a'.repeat(40) }), /expected a{40}/));
test('a second attempt', () => red(run(e2e(15), { ...green, change: (t) => { const j = JSON.parse(t); const r = j.run.results.find((x) => x.status === 'passed'); r.attempts.push(r.attempts[0]); return JSON.stringify(j); } }), /2 attempts, 1 allowed/));
test('a test of the list that did not run', () => red(run(e2e(15, { tests: [{ id: 'x', name: 'a::b' }] }), green), /did not run: a::b[\s\S]*not in the list/));
test('the device suite', () => assert.equal(run(device, dev).ok, true));
test('the device suite, cut off', () => red(run(device, { ...dev, change: (t) => t.slice(0, 1500) }), /did not end/));
test('the device suite, one red', () => red(run(device, { ...dev, exit: '1', change: (t) => t.replace('passed  DialogHosted', 'failed  DialogHosted').replace('23 passed, 0 failed', '22 passed, 1 failed') + '\n✗ DialogHostedAlertTest.alertOpens: failed: x' }), /red: DialogHostedAlertTest/));
test('an emulator retry is listed', () => assert.equal(emulatorRetries('[parity5 android] a-light-phone: emulator fault (adb gone); waiting for the system, then again\nok').length, 1));

test('result folders are counted', () => red(run(e2e(15, { cells: { dir: 'none', count: 2 } }), green), /0 result folders, expected 2/));

const KEY = 'aKeyInAFieldHigherThanTheRoomAboveTheKeyboard', WHY = 'java.lang.AssertionError: the caret line has to end above the keyboard and stay there';
const instrument = (red) => [KEY, 'two', 'three'].map((t) => `INSTRUMENTATION_STATUS: test=${t}\nINSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS: test=${t}\n${red[t] ? `INSTRUMENTATION_STATUS: stack=${red[t]}\n` : ''}INSTRUMENTATION_STATUS_CODE: ${red[t] ? -2 : 0}`).join('\n');
test('caret: red without the fix, green with it', () => assert.deepEqual(caretProblems(instrument({ [KEY]: WHY }), instrument({})), []));
test('caret: green without the fix proves nothing', () => assert.match(caretProblems(instrument({}), instrument({})).join(), /PROVES NOTHING.*green/));
test('caret: another message proves nothing', () => assert.match(caretProblems(instrument({ [KEY]: 'no keyboard' }), instrument({})).join(), /PROVES NOTHING.*no keyboard/));
test('caret: red with the fix', () => assert.match(caretProblems(instrument({ [KEY]: WHY }), instrument({ two: 'x' })).join(), /red WITH the fix: two/));
test('caret: a run that ended early', () => assert.match(caretProblems(instrument({ [KEY]: WHY }), '').join(), /with the fix 0 tests/));
const lines = (n, extra = '') => Array.from({ length: n }, (_, i) => `before run 1 meter:line:${i} sdk=34 bytes=5 letters=200 ${i ? '' : extra}`).join('\n');
test('bytes: 24 lines per app', () => assert.deepEqual(bytesProblems([lines(24), lines(24)]), []));
test('bytes: a line is missing or not valid', () => assert.equal(bytesProblems([lines(23), lines(24, 'NOT VALID')]).length, 2));

test('a stage that did not start is not run, not red', () => red(run(e2e(15), { exit: '89' }), /NOT RUN: English[\s\S]*/));

// Two reports of one stage: phone cells a and b, wide cells c, and the check that makes no folder (s).
function mini({ phone = ['a', 'b', 's'], wide = ['c'], folders = ['a', 'b', 'c'], exits = ['phone', 'wide'], bad } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mini-'));
  for (const [part, ids] of [['phone', phone], ['wide', wide]]) {
    mkdirSync(join(dir, `parity5-out-${part}`));
    const results = ids.map((id) => ({ id, testId: `f::${id}`, targetId: 'android', status: id === bad ? 'failed' : 'passed', attempts: [{ error: { message: 'x' } }] }));
    writeFileSync(join(dir, `parity5-out-${part}/report.json`), JSON.stringify({ run: { vcs: { commit: 'x' }, errors: [], results } }));
    if (exits.includes(part)) writeFileSync(join(dir, `parity5-${part}.exit`), bad && ids.includes(bad) ? '1\n' : '0\n');
  }
  for (const c of folders) { mkdirSync(join(dir, 'cells', c), { recursive: true }); writeFileSync(join(dir, 'cells', c, 'report.json'), '{}'); }
  writeFileSync(join(dir, 'expected.json'), JSON.stringify({ api: 34, commit: 'x', stages: [{ name: 'mini', kind: 'e2e', passed: 4, once: 's', tests: ['a', 'b', 'c', 's'].map((id) => ({ id, name: id })),
    files: ['parity5-out-phone/report.json', 'parity5-out-wide/report.json'], exit: ['parity5-phone.exit', 'parity5-wide.exit'], cells: { dir: 'cells', count: 3, names: ['a', 'b', 'c'] } }] }));
  return summary(dir);
}
test('two reports add up', () => { const s = mini(); assert.equal(s.ok, true, s.text); assert.match(s.text, /3 result folders, as expected/); });
test('the check without a folder may be in both', () => assert.equal(mini({ wide: ['c', 's'] }).ok, true));
test('the check without a folder in neither', () => red(mini({ phone: ['a', 'b'] }), /did not run: s/));
test('another test in both reports', () => red(mini({ wide: ['c', 'a'] }), /ran 2 times: a/));
test('a cell in neither report', () => red(mini({ wide: [] }), /did not run: c/));
test('a missing result folder', () => red(mini({ folders: ['a', 'b'] }), /no result folder: c/));
test('one of the two runs did not end', () => red(mini({ exits: ['phone'] }), /no parity5-wide\.exit/));
test('red in the second report', () => red(mini({ bad: 'c' }), /3 \/ 1 \/ 0[\s\S]*red: f::c/));
