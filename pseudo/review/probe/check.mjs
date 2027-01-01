// node check.mjs <out.jsonl of rv_pages>: each case of data/cases.json against Chromium (names) or the tree values.
import { readFileSync } from 'node:fs';
const J = JSON.stringify, ws = (s) => (s ?? '').replace(/\s+/g, ' ').trim(); const cases = JSON.parse(readFileSync(new URL('../data/cases.json', import.meta.url)));
const got = new Map(readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.id, r])); let bad = 0;
for (const c of cases) for (const variant of ['own', 'child']) { const e = got.get(c.page)[variant][c.state].v.e[c.element]; const tree = c.defect[0] === '2'; const [want, have] = tree ? [J(c.headTreeTextInChild), J(e.a)] : [J(c.chromiumName), J(ws(e.h?.[3]))]; const ok = want === have; bad += !ok; console.log(`${ok ? 'ok   ' : 'WRONG'} defect ${c.defect}, page ${c.page}/${c.state}/${c.element}, text ${variant === 'own' ? 'on the element' : 'in a child'}: want ${want} got ${have}`); }
console.log(`${bad} wrong`);
