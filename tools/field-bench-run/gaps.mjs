// Rounds only in the gaps of the scheduled task DevDiskLRU, which opens a window every 5 minutes. Only reads the task.
import { execFileSync } from 'node:child_process';
export const AFTER = 20, BEFORE = 40; // Seconds: a round starts from 20 s after a start of the task until 40 s before the next.
/** The task's next start and its period, in ms. Read by the Task Scheduler's own interface: here `Get-ScheduledTaskInfo` prints the minutes again as the seconds. */
export function readTask() {
  const ps = "$s=New-Object -ComObject Schedule.Service; $s.Connect(); $t=$s.GetFolder('\\').GetTask('DevDiskLRU'); $x=[xml]$t.Xml; $e=@($x.Task.Triggers.TimeTrigger.Repetition.Interval)[0]; $p=[Xml.XmlConvert]::ToTimeSpan($e).TotalMilliseconds; \"$([DateTimeOffset]::new([DateTime]::SpecifyKind($t.NextRunTime,'Local')).ToUnixTimeMilliseconds()) $p $($t.Enabled) $($t.State)\"";
  const [next, period, on, state] = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true }).trim().split(' ');
  if (!(+next > Date.now() - 2000) || !(+period >= 60000) || on !== 'True') throw new Error(`the task cannot be read: ${next} ${period} ${on}`);
  return { next: +next, period: +period, runs: state === '4' };
}
/** Seconds since the last start of the task at the time `now` (ms). */
export const phase = ({ next, period }, now) => ((((now - next) % period) + period) % period) / 1000;
/** How many ms a round has to wait. 0: it may start now. */
export function wait(task, now) {
  const p = phase(task, now), last = task.period / 1000 - BEFORE;
  if (p < AFTER) return Math.ceil((AFTER - p) * 1000);
  return p <= last ? 0 : Math.ceil((task.period / 1000 - p + AFTER) * 1000);
}
/** Whether a start of the task lies between two times. */
export const overlaps = (task, from, to) => Math.floor((from - task.next) / task.period) !== Math.floor((to - task.next) / task.period);
/**
 * Runs rounds until `round` returns true. At the start and after each pause it reads the task again, arms the watch of the front window and does one
 * warm-up round that is never counted. `io` has: now, sleep, readTask, arm, disarm, warmUp, round.
 */
export async function inGaps(io) {
  for (let task = null; ; ) {
    if (!task || wait(task, io.now()) > 0) {
      io.disarm();
      do { task = await io.readTask(); const ms = wait(task, io.now()); if (ms) await io.sleep(ms); task = await io.readTask(); if (task.runs) await io.sleep(5000); } while (task.runs || wait(task, io.now()) > 0);
      await io.arm();
      const from = io.now(); await io.warmUp();
      if (overlaps(task, from, io.now())) throw new Error('the task started during the warm-up');
      continue;
    }
    const from = io.now(), done = await io.round();
    if (overlaps(task, from, io.now())) throw new Error('the task started during a round');
    if (done) { io.disarm(); return; }
  }
}
