// settle.mjs <webrand output> <settle-head.jsonl> <settle-parent.jsonl> [live]: for each height that is right at main and wrong at
// the new commit: does main give the height of the new commit too, after a change that is none for the page (another height of
// the window, another width and back), and on a page drawn from the start with its container answers as plain rules?
import { readFileSync } from 'node:fs';
const [list, h, p, live] = process.argv.slice(2), rows = (f) => new Map(readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.seed, r.page]));
const head = rows(h), main = rows(p), sum = {}, high = (page, key, id) => page?.[key]?.find((t) => t.id === id)?.high, same = (a, b) => Math.abs(a - b) <= 0.05, [a, b, c] = live ? ['live', 'liveHeight', 'liveWidth'] : ['fresh', 'height', 'width'];
for (const line of readFileSync(list, 'utf8').split('\n').filter((l) => l.startsWith('HEIGHT '))) {
  const [, seed, id, , web] = line.split(' '), m = main.get(+seed), n = head.get(+seed), now = high(n, a, +id), v = { main: high(m, a, +id), height: high(m, b, +id), width: high(m, c, +id), plain: high(m, 'plain', +id), right: high(m, 'chromium', +id) };
  const told = [now, v.height, v.width, v.plain].every((x) => x !== undefined), group = !told ? 'not told' : same(v.height, now) && same(v.width, now) && same(v.plain, now) ? 'same' : same(v.right, now) ? 'same with the answers of Chromium' : 'different';
  sum[group] = (sum[group] ?? 0) + 1; console.log(`SETTLE ${group}: ${seed} ${id} Chromium ${web}, new ${now}, main ${v.main}, main after another height ${v.height}, after another width ${v.width}, drawn from the start ${v.plain}, drawn with the answers of Chromium ${v.right}`);
}
console.log('SETTLE', live ? 'after the commits' : 'first screen', sum);
