// Read only. Rule 2 on stored cells: native boxes with an area where Chromium has no box, because the
// element or an ancestor is `display: none`. node nobox.mjs <repo> <folder with cells>...
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [repo, ...roots] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(join(repo, 'tests/e2e/parity5', f)));
const { compareTrees } = await load('compare.ts');
const { variantOf, paintTree } = await load('cell.ts');
const parent = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
for (const root of roots) {
  const n = { cells: 0, notRead: 0, noDisplay: 0, treeOk: 0, turnsRed: 0, redAlready: 0, emptyBox: 0 };
  const lines = [];
  for (const cell of readdirSync(root).sort()) {
    const f = (x) => join(root, cell, x);
    if (cell.includes('+') || !existsSync(f('report.json'))) continue;
    try {
      const r = read(f('report.json'));
      if (!existsSync(f(`${r.platform}.json`)) || !existsSync(f('chromium.json'))) { n.notRead++; continue; }
      const native = paintTree(read(f(`${r.platform}.json`)).tree, r.scale), web = read(f('chromium.json'));
      n.cells++;
      if (!web.nodes.some((x) => x.display)) { n.noDisplay++; continue; }
      const treeOk = !compareTrees(native, web, { scale: r.scale, fonts: variantOf(r.variant)?.fonts, platform: r.platform }).different;
      if (treeOk) n.treeOk++;
      const display = new Map(web.nodes.map((x) => [x.path, x.display]));
      // The path of the element that is not displayed: the node itself or an ancestor.
      const hiddenBy = (path) => { for (let p = path; p; p = parent(p)) if (display.get(p) === 'none') return p; return null; };
      const boxes = [], empty = [];
      for (const x of native.nodes) {
        const by = hiddenBy(x.path);
        if (by === null) continue;
        const area = x.rect[2] > 0 && x.rect[3] > 0;
        if (!area && !x.rect.some((v) => v !== 0)) continue;
        (area ? boxes : empty).push(`${x.path} ${x.tag} (${x.role}) ${x.rect.map((v) => +v.toFixed(2)).join(' ')}${x.onScreen === false ? ' off screen' : ''}${by === x.path ? '' : ` in ${by}`}`);
      }
      if (empty.length) n.emptyBox++;
      if (!boxes.length && !empty.length) continue;
      if (boxes.length) n[treeOk ? 'turnsRed' : 'redAlready']++;
      const state = !boxes.length ? 'empty box only' : treeOk ? 'PASS -> FAIL' : 'red already';
      lines.push(`${state} ${r.platform} ${cell} pixels ${r.pixels?.hydrated?.ok ? 'ok' : 'red'}: ${boxes.length} with an area: ${boxes.slice(0, 4).join('; ') || '-'} | ${empty.length} empty: ${empty.slice(0, 3).join('; ') || '-'}`);
    } catch (e) { n.notRead++; lines.push(`${cell}: ${e.message}`); }
  }
  console.log(root, JSON.stringify(n));
  for (const l of lines) console.log('  ' + l);
}
