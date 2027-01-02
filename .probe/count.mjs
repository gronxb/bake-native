// count.mjs <old tool> <new tool> <folder>: how many recorded screens each tool calls empty
import { spawnSync } from 'node:child_process'; import { readdirSync, readFileSync } from 'node:fs'; import { join } from 'node:path';
const [old, now, dir, fixtures] = process.argv.slice(2); let n = 0, a = 0, c = 0;
const run = (tool, input) => { const r = spawnSync(tool, ['--first-screens'], { input, maxBuffer: 1 << 28 }); if (r.status) throw new Error(String(r.stderr)); return JSON.parse(r.stdout); };
const tell = (name, i, x) => console.log('now passes:', name, i, JSON.stringify(x.toString('utf8').replace(/[\x00-\x1f\ufffd]+/g, '|').slice(-200)));
for (const f of readdirSync(dir).sort()) {
  const b = readFileSync(join(dir, f)), end = b.indexOf(10), { screens } = JSON.parse(b.subarray(0, end)); let at = end + 1;
  const sheets = [], keys = new Map(), files = [], list = [];
  for (const { bytes } of screens) { const x = b.subarray(at, (at += bytes)), o = x.readUInt32LE(60), l = x.readUInt32LE(64), css = x.subarray(o, o + l), k = css.toString('latin1'); if (!keys.has(k)) { keys.set(k, sheets.length); sheets.push(css); } files.push(x); list.push([bytes, keys.get(k)]); }
  const input = Buffer.concat([Buffer.from(JSON.stringify([sheets.map((s) => s.length), list]) + '\n'), ...sheets, ...files]), p = run(old, input), q = run(now, input);
  p.forEach((e, i) => { n++; a += e; c += q[i]; if (e && !q[i]) tell(f, i, files[i].subarray(files[i].readUInt32LE(52), files[i].readUInt32LE(60))); if (!e && q[i]) console.log('NOW REFUSED', f, i); });
}
console.log('recorded screens', n, 'refused before', a, 'after', c);
for (const k of ['empty', 'could', 'shows']) { const b = readFileSync(join(fixtures, k + '.first-screens')), e = b.indexOf(10) + 1, input = Buffer.concat([b.subarray(0, e), readFileSync(join(fixtures, 'first-screens.css')), b.subarray(e)]); const s = (t) => run(t, input).filter(Boolean).length; console.log('fixtures', k, 'refused before', s(old), 'after', s(now)); }
