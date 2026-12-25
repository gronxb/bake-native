// node small.mjs <checkout>/tests/e2e/parity5 <cell folder>... : geometry differences left without the native box 0/0, largest first. Reads only.
import { existsSync, readFileSync } from 'node:fs'; import { basename, join, resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
const [p5, ...cells] = process.argv.slice(2), mod = (f) => import(pathToFileURL(resolve(p5, f)).href);
const { exactGeometry } = await mod('exact-geometry.ts'), { platformRolesFor } = await mod('compare.ts');
for (const d of cells) {
  const read = (...n) => JSON.parse(readFileSync(n.map((f) => join(d, f)).find(existsSync), 'utf8'));
  const n = read('hydrated.json', 'raw/hydrated.json', 'android.json', 'ios.json'), w = read('chromium.json'), r = read('report.json'), scale = r.scale ?? n.scale ?? w.scale;
  const nodes = (Array.isArray(n.tree) ? n.tree : (n.tree ?? n).nodes).filter((x) => x.path !== '0/0').map((x) => (/^0\/0\/0(\/|$)/.test(x.path) ? { ...x, path: '0/0' + x.path.slice(5) } : x));
  const at = new Map(nodes.map((x) => [x.path, x])), web = new Map(w.nodes.map((x) => [x.path, x]));
  const all = exactGeometry(nodes, w.nodes, platformRolesFor(r.platform)).differences.map((x) => ({ ...x, by: x.native - x.web })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  console.log(`\n## ${basename(d)}, scale ${scale}: ${all.length} differences; over 0.02 px: ${all.filter((x) => Math.abs(x.by) > 0.02).length}`);
  for (const x of all.slice(0, 10)) {
    const a = at.get(x.path), b = web.get(x.path);
    console.log(`${x.by.toFixed(5)} ${x.field} ${x.path} ${a?.tag} "${(a?.text ?? b?.text ?? '').slice(0, 30)}": native ${x.native}, Chromium ${x.web}; x64 native ${(x.native * 64).toFixed(3)}, Chromium ${(x.web * 64).toFixed(3)}; device px ${(x.native * scale).toFixed(3)}, ${(x.web * scale).toFixed(3)}; font ${a?.fontSize ?? '?'} / ${b?.fontSize ?? '?'}, line ${a?.lineHeight ?? '?'} / ${b?.lineHeight ?? '?'}`);
    console.log(`    box native ${a?.rect}, Chromium ${b?.rect}`);
  }
}
