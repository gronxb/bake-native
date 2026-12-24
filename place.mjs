// Read only: judge stored cells with today's compareTrees, then check the place of every box that it
// puts down to a platform control. node place.mjs <repo> <folder with cells>...
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo, ...roots] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(join(repo, 'tests/e2e/parity5', f)));
const { compareTrees } = await load('compare.ts');
const { variantOf, paintTree } = await load('cell.ts');
const TOL = 0.5;
const parent = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
for (const root of roots) {
  const n = { cells: 0, notRead: 0, treeOk: 0, treeOkWithControl: 0, turnsRed: 0, redAlready: 0 };
  const lines = [];
  for (const cell of readdirSync(root)) {
    const f = (x) => join(root, cell, x);
    if (cell.includes('+') || !existsSync(f('report.json'))) continue;
    const r = read(f('report.json'));
    if (!existsSync(f(`${r.platform}.json`)) || !existsSync(f('chromium.json'))) { n.notRead++; continue; }
    n.cells++;
    const native = paintTree(read(f(`${r.platform}.json`)).tree, r.scale), web = read(f('chromium.json'));
    let tr;
    try { tr = compareTrees(native, web, { scale: r.scale, fonts: variantOf(r.variant)?.fonts, platform: r.platform }); }
    catch (e) { n.notRead++; lines.push(`${cell}: ${e.message}`); continue; }
    const treeOk = !tr.different;
    if (treeOk) n.treeOk++;
    const accepted = tr.rects.filter((x) => x.platform || x.byPlatformControl);
    if (!accepted.length) continue;
    if (treeOk) n.treeOkWithControl++;
    const snap = (v) => Math.round(v * r.scale) / r.scale;
    const box = ([x, y, w, h]) => [snap(x), snap(y), snap(x + w) - snap(x), snap(y + h) - snap(y)];
    const W = new Map(web.nodes.map((x) => [x.path, x.transformed ? x.rect : box(x.rect)]));
    const d = new Map(native.nodes.filter((x) => W.has(x.path)).map((x) => [x.path, x.rect.map((v, i) => v - W.get(x.path)[i])]));
    const zero = [0, 0, 0, 0];
    const bad = [];
    for (const a of accepted) {
      const p = parent(a.path), up = d.get(p) ?? zero, own = d.get(a.path) ?? a.native.map((v, i) => v - a.web[i]);
      // Only a box that a resized control accounts for may push another one.
      const kids = accepted.map((x) => x.path).filter((k) => d.has(k) && parent(k) === p);
      const at = Number(a.path.split('/').at(-1));
      for (const i of [0, 1]) {
        const rel = own[i] - up[i];
        const before = kids.filter((k) => Number(k.split('/').at(-1)) < at).reduce((s, k) => s + d.get(k)[i + 2], 0);
        const all = kids.reduce((s, k) => s + d.get(k)[i + 2], 0);
        // Start, center or end, alone on the axis or in a line with its siblings.
        const ok = [0, 0.5, 1].some((k) =>
          [k * (up[i + 2] - own[i + 2]), before + k * (up[i + 2] - all)].some((x) => Math.abs(rel - x) <= TOL));
        if (!ok) bad.push(`${a.platform ? 'control' : 'box'} ${a.path} ${'xy'[i]} ${rel.toFixed(2)} px (size change ${own[2].toFixed(1)}x${own[3].toFixed(1)})`);
      }
    }
    if (!bad.length) continue;
    n[treeOk ? 'turnsRed' : 'redAlready']++;
    lines.push(`${treeOk ? 'PASS -> FAIL' : 'red already '} ${r.platform} ${cell} pixels ${r.pixels.hydrated.ok ? 'ok' : 'red'}: ${bad.join('; ')}`);
  }
  console.log(root, JSON.stringify(n));
  for (const l of lines) console.log('  ' + l);
}
