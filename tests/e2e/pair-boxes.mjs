// node pair-boxes.mjs <checkout>/tests/e2e/parity5/compare.ts <saved cell folder>...
// Which "different element" failures come from one native box that Chromium does not have? Takes each native box with one
// child out of the dump in turn, compares the rest with the judge's own compareTrees, and reports the best one. Reads only.
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [judge, ...cells] = process.argv.slice(2);
const { compareTrees } = await import(pathToFileURL(resolve(judge)).href);
const read = (dir, ...names) => { const f = names.map((n) => join(dir, n)).find((p) => existsSync(p)); if (!f) throw new Error(`none of ${names} in ${dir}`); return JSON.parse(readFileSync(f, 'utf8')); };
/** The dump without the box at `path`: its only child takes its place. */
const without = (nodes, path) => nodes.filter((n) => n.path !== path).map((n) => (n.path === `${path}/0` || n.path.startsWith(`${path}/0/`) ? { ...n, path: path + n.path.slice(path.length + 2) } : n));
const size = (r) => r.shape.length + r.rects.length + r.paint.length;
for (const dir of cells) {
  const report = read(dir, 'report.json');
  const dump = read(dir, 'hydrated.json', 'raw/hydrated.json', 'android.json', 'ios.json', 'mac.json');
  const web = read(dir, 'chromium.json');
  const tree = Array.isArray(dump.tree) ? { nodes: dump.tree } : (dump.tree ?? dump);
  const platform = report.platform, scale = report.scale ?? dump.scale ?? web.scale;
  const judged = (nodes) => compareTrees({ ...dump, ...tree, nodes, source: platform }, web, { scale, platform });
  const kinds = (r) => Object.entries(Object.groupBy(r.shape, (s) => s.kind)).map(([k, v]) => `${v.length} ${k}`).join(', ') || 'none';
  const before = judged(tree.nodes);
  const children = (p) => tree.nodes.filter((n) => n.path.startsWith(`${p}/`) && !n.path.slice(p.length + 1).includes('/'));
  const tries = tree.nodes.filter((n) => { const c = children(n.path); return c.length === 1 && c[0].path === `${n.path}/0`; }).map((n) => ({ n, r: judged(without(tree.nodes, n.path)) })).sort((a, b) => size(a.r) - size(b.r));
  const best = tries[0];
  const near = best ? tries.filter((t) => size(t.r) === size(best.r)).map((t) => `${t.n.path} ${t.n.tag} ${t.n.background ?? ''}`) : [];
  console.log(`\n## ${basename(dir)} (${platform}, ${scale}x)\nas judged:   elements: ${kinds(before)}; boxes ${before.rects.length}, colours ${before.paint.length}`);
  for (const s of before.shape) console.log(`   ${s.path}  ${s.kind}: native ${s.native}, web ${s.web}`);
  if (!best) { console.log('no box to take out'); continue; }
  console.log(`one native box taken out: elements: ${kinds(best.r)}; boxes ${best.r.rects.length}, colours ${best.r.paint.length}`);
  console.log(`   equally good: ${near.join(' | ')}`);
  for (const s of best.r.shape) console.log(`   LEFT ${s.path}  ${s.kind}: native ${s.native}, web ${s.web}`);
  for (const s of best.r.rects) console.log(`   LEFT ${s.path}  box ${s.props}: native ${s.native}, web ${s.web}  "${s.text}"`);
  for (const s of best.r.paint) console.log(`   LEFT ${s.path}  ${s.prop}: native ${s.native}, web ${s.web}  "${s.text}"`);
}
