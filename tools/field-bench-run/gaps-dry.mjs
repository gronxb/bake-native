// node gaps-dry.mjs   No program starts. The real plan (`inGaps`) with a clock of its own: from every second of the task's period and with several round lengths.
import { inGaps, overlaps, phase, readTask } from './gaps.mjs';
const real = readTask(), clock = (t) => new Date(t).toTimeString().slice(0, 8), begun = Date.now();
console.log(`task: next ${clock(real.next)}, every ${real.period / 1000} s`);
async function plan(from, length, count) {
  let t = from; const all = [], n = { task: 0, warm: 0, armed: false };
  const next = () => ({ period: real.period, next: real.next + Math.ceil((t - real.next) / real.period) * real.period });
  await inGaps({ now: () => t, sleep: (ms) => { t += ms; }, readTask: () => { n.task++; t += 300; return next(); }, arm: () => { n.armed = true; }, disarm: () => { n.armed = false; },
    warmUp: () => { n.warm++; all.push(['warm-up', t, (t += (length * 3) / 4)]); }, round: () => { if (!n.armed) throw new Error('a round without the watch'); all.push(['round', t, (t += length)]); return all.filter(([k]) => k === 'round').length === count; } });
  return { all, n, end: t };
}
let rounds = 0, bad = 0, near = Infinity, unwarmed = 0;
for (let from = 0; from < real.period; from += 2000) for (const length of [29000, 31000, 34000, 38700]) { const { all } = await plan(begun + from, length, 120);
  all.forEach(([k, a, b], i) => { if (overlaps(real, a, b)) bad++; near = Math.min(near, phase(real, a), real.period / 1000 - phase(real, b)); if (k === 'round') { rounds++; if (all[i - 1][0] === 'round' && a - all[i - 1][2] > 1000) unwarmed++; } }); }
console.log(`${rounds} planned rounds of 29 to 38.7 s, from ${real.period / 2000} start times: ${bad} rounds or warm-ups overlap the task, ${unwarmed} rounds follow a pause without a warm-up; the nearest is ${near.toFixed(1)} s away from the task`);
let seen = 'NOT SEEN'; try { await plan(begun, 60000, 120); } catch (e) { seen = e.message; } console.log(`rounds of 60 s, which are too long: ${seen}`);
for (const count of [30, 45, 60, 75, 90, 105, 120]) { const m = []; for (const length of [29000, 34000]) for (let from = 0; from < real.period; from += 5000) m.push(((await plan(begun + from, length, count)).end - begun - from) / 60000); console.log(`${count} rounds: ${Math.min(...m).toFixed(1)} to ${Math.max(...m).toFixed(1)} min`); }
const { all } = await plan(begun, 31000, 30); console.log('if it started now: ' + all.map(([k, a, b]) => `${k === 'round' ? '' : 'WARM-UP '}${clock(a)}-${clock(b)}`).join(' '));
