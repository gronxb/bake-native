// compare.mjs <clone> web|mac : same pixels? And which boxes are new in B; every other box has to be in the same place.
import { existsSync, readFileSync, readdirSync } from 'node:fs'; import { join } from 'node:path'; import { createRequire } from 'node:module';
const P = process.env.PROOF, [repo, target] = process.argv.slice(2);
const { PNG } = createRequire(join(repo, 'node_modules/.pnpm/pngjs@7.0.0/node_modules/pngjs/'))('pngjs');
const files = target === 'web' ? [['picture.png'], 'layout.json'] : [['hydrated.png', 'snapshot.png'], 'hydrated.json'];
const nodes = (f) => { const j = JSON.parse(readFileSync(f, 'utf8')); return (j.nodes ?? j.tree.nodes).map((n) => ({ path: n.path, tag: n.tag, rect: n.rect, text: n.text ?? '' })); };
const key = (n) => `${n.tag}|${n.rect}|${n.text}`;
let bad = 0, same = 0;
const root = join(P, 'shots', target);
for (const c of readdirSync(join(root, 'A'))) {
  const a = join(root, 'A', c), b = join(root, 'B', c), out = [];
  for (const f of files[0]) {
    if (!existsSync(join(a, f)) && !existsSync(join(b, f))) { if (f !== 'snapshot.png') out.push(`no ${f}`); continue; }
    if (!existsSync(join(a, f)) || !existsSync(join(b, f))) { out.push(`${f} in one build only`); continue; }
    const x = PNG.sync.read(readFileSync(join(a, f))), y = PNG.sync.read(readFileSync(join(b, f)));
    if (x.width !== y.width || x.height !== y.height) { out.push(`${f}: other size`); continue; }
    // A picture of one colour shows nothing, so it proves nothing.
    const colours = new Set(); for (let i = 0; i < x.data.length && colours.size < 50; i += 4) colours.add(x.data.readUInt32BE(i)); if (colours.size < 2) out.push(`${f}: one colour`); out.push(`(${f} ${x.width}x${x.height}, ${colours.size === 50 ? '50 or more' : colours.size} colours)`);
    let d = 0, top = 1e9, bottom = -1; for (let i = 0; i < x.data.length; i += 4) if (x.data[i] !== y.data[i] || x.data[i + 1] !== y.data[i + 1] || x.data[i + 2] !== y.data[i + 2]) { d++; const r = Math.floor(i / 4 / x.width); top = Math.min(top, r); bottom = Math.max(bottom, r); }
    if (d) out.push(`${f}: ${d} pixels differ, rows ${top}-${bottom}`);
  }
  if (!existsSync(join(a, files[1])) || !existsSync(join(b, files[1]))) { console.log('✗', c, 'no layout'); bad++; continue; }
  const x = nodes(join(a, files[1])), y = nodes(join(b, files[1])), left = new Map(); for (const n of x) left.set(key(n), (left.get(key(n)) ?? 0) + 1);
  const added = y.filter((n) => { const k = key(n), m = left.get(k) ?? 0; if (m) left.set(k, m - 1); return !m; }), gone = [...left].filter(([, m]) => m).map(([k]) => k);
  const more = y.length - x.length, at = new Map(y.map((n) => [n.path, n]));
  // A new box as large as a neighbour has the same key, so it is looked for by its path: the first place where the two trees part.
  const shape = (l) => new Set(l.map((n) => n.path)), px = shape(x), fresh = y.filter((n) => !px.has(n.path)).slice(0, 1);
  if (gone.length) out.push(`moved or gone: ${gone.slice(0, 3).join(' ; ')}`);
  if (added.length > more) out.push(`${added.length} boxes that A does not have: ${added.slice(0, 3).map(key).join(' ; ')}`);
  const kids = (l, p) => l.filter((n) => n.path.startsWith(p + '/') && !n.path.slice(p.length + 1).includes('/'));
  const wrap = y.filter((n) => { const q = n.path.slice(0, n.path.lastIndexOf('/')), was = kids(x, q), now = kids(y, q); return n.path.endsWith('/0') && was.length === 2 && now.length === 1 && kids(y, n.path).length === 2; });
  for (const w of wrap) { const p = at.get(w.path.slice(0, w.path.lastIndexOf('/'))); out.push(`${String(w.rect) === String(p.rect) ? '' : 'NOT THE SIZE OF ITS PARENT '}(new box ${w.path} ${w.rect}, parent ${p.rect})`); }
  // Each state of the module app and these two pages show an ArrangementView.
  if (/^(module-app|codex-relay-(chat|pair))/.test(c) && (more !== 1 || !wrap.length)) out.push('NO NEW BOX');
  const wrong = out.filter((t) => !t.startsWith('(')); if (wrong.length) bad++; else same++;
  console.log(wrong.length ? '✗' : '✓', c, `boxes ${x.length} -> ${y.length}`, out.join(' | '));
}
console.log(`${target}: ${same} the same, ${bad} not`); process.exit(bad ? 1 : 0);
