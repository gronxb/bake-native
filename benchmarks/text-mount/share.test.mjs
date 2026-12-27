import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { watcher, look, lanesOf, marksOf, besideLine } from './beside.mjs';
import { patternsOf } from './host-processes.mjs';

const line = (pid, command, ticks) =>
  pid+' 1 test Mon Dec 21 01:02:03 2026 0:'+(ticks/100).toFixed(2).padStart(5,'0')+' '+command;
function run(loads, agent = false, busy = 1800) {
  let at = 0;
  const clock = { now: () => at, sleep: ms => { at += ms; } };
  const state = () => look({
    lanes: lanesOf('lane agent'), user: 'test', self: 12,
    patterns: patternsOf('/sample/worker # agent: test'),
    ps: () => [line(12,'node sampler',0), ...loads.map((n,i) =>
      line(50+i,'/sample/private'+i+' hidden',500+(at ? n : 0))),
      ...(agent ? [line(71,'/sample/worker',0)] : [])].join('\n'),
    sample: () => ({ at: at ? 10000 : 0, busy: at ? busy : 0 }),
  });
  return watcher('',state,clock);
}
test('quiet unlisted programs pass, including exactly 2% each and 10% total', () => {
  assert.deepEqual(run([20,20,20,20,20])(),[]);
});
test('a single program over 2% blocks the baseline with only a numeric summary', () => {
  assert.throws(run([21]), /^Error: NOT STARTED: CPU count=1 peak=2.100% sum=2.100%/);
});
test('six individually quiet programs over 10% combined block the baseline', () => {
  assert.throws(run([17,17,17,17,17,17]), /^Error: NOT STARTED: CPU count=6 peak=1.700% sum=10.200%/);
});
test('a zero-CPU agent still blocks the baseline and its count is reported', () => {
  assert.throws(run([],true), /^Error: NOT STARTED: an agent still runs.*count=1/);
});
