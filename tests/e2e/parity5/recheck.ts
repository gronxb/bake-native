// Read-only replay of the structure verdict. Pixel, accessibility and mutation verdicts are separate.
// node tests/e2e/parity5/recheck.ts <report directory> [...]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateTree, zeroLineNodes } from './measurements.ts';
import { withoutArticleBox } from './article-box.ts';
import { paintTree, variantOf } from './cell.ts';
import { compareTrees, platformMasks, platformRolesFor } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';

export function recheck(roots: string[], print = console.log) {
  const seen = new Set<string>();
  let cells = 0,
    changed = 0,
    errors = 0,
    failed = 0,
    notCompared = 0,
    incomplete = 0;
  // By name, for the reader of a capture: `<cell> <side> <node>`.
  const zeroLines: string[] = [];
  const maskedFields: string[] = [];
  // Cells with a text whose host does not say how many lines it drew, per platform.
  const linesNotCompared: Record<string, number> = {};
  // Cells with a text whose weight the host does not report, per platform.
  const weightsNotCompared: Record<string, number> = {};
  // Texts that no pixel shows, per platform (measurements.ts `textCoverage`).
  const textCoverage: Record<string, { clipped: number; outside: number; outsidePicture: number; hidden: number }> = {};
  // Per cell with a box that is not exactly Chromium's: boxes off by more than 0.5 px, and by less.
  const boxes: Record<string, { over: number; under: number }> = {};
  function scan(dir: string) {
    if (seen.has(dir)) return;
    seen.add(dir);
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const e of entries)
      if (e.isDirectory() && !['node_modules', '.git', 'vendor'].includes(e.name)) scan(join(dir, e.name));
    const file = (name: string) => join(dir, name + '.json');
    if (!existsSync(file('report'))) return;
    const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
    let before = 'unknown';
    try {
      const r = read('report');
      if (!r.structure && !existsSync(file('chromium'))) return;
      if (
        typeof r.structure?.ok !== 'boolean' ||
        !existsSync(file('chromium')) ||
        !existsSync(file(r.platform ?? 'native'))
      ) {
        incomplete++;
        print(dir, 'incomplete, recapture');
        return;
      }
      cells++;
      before = r.structure.ok ? 'pass' : 'fail';
      const dump = read(r.platform ?? 'native');
      const platform = r.platform ?? dump.platform;
      const web = read('chromium');
      const scale = r.platform ? r.scale : 1;
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('invalid scale');
      validateTree(dump.tree, 'native');
      dump.tree = { ...dump.tree, nodes: withoutArticleBox(dump.tree.nodes, web.nodes) };
      const native = r.platform ? paintTree(dump.tree, scale) : dump.tree;
      const tr = compareTrees(native, web, { platform, scale, fonts: variantOf(r.variant).fonts });
      if (tr.linesNotCompared.length) linesNotCompared[platform] = (linesNotCompared[platform] ?? 0) + 1;
      if (tr.weightsNotCompared.length) weightsNotCompared[platform] = (weightsNotCompared[platform] ?? 0) + 1;
      const covered = (textCoverage[platform] ??= { clipped: 0, outside: 0, outsidePicture: 0, hidden: 0 });
      for (const kind of ['clipped', 'outside', 'outsidePicture', 'hidden'] as const)
        covered[kind] += tr.textCoverage[kind].length;
      for (const [side, tree] of [
        ['native', dump.tree],
        ['web', web],
      ])
        zeroLines.push(...zeroLineNodes(tree).map((name) => `${dir} ${side} ${name}`));
      const tags = new Map(web.nodes.map((n) => [n.path, n.tag]));
      for (const { id } of platformMasks(native, [], platform, web)) {
        const [role, path] = id.split(' ');
        if (role === 'input') maskedFields.push(`${dir} ${path} ${tags.get(path) ?? ''}`.trim());
      }
      const exact = r.geometry && exactGeometry(dump.tree.nodes, web.nodes, platformRolesFor(platform));
      const geometry = !exact || exact.ok;
      if (exact && !exact.ok) boxes[dir] = { over: exact.boxes.over.length, under: exact.boxes.under.length };
      if (tr.different || !geometry) failed++;
      if (tr.notCompared.length) {
        notCompared++;
        print(
          dir,
          before,
          tr.different || !geometry ? '-> fail + not compared, measure again' : '-> not compared, measure again',
          tr.notCompared.join(', '),
        );
        return;
      }
      const after = tr.ok && geometry ? 'pass' : 'fail';
      if (before !== after) {
        changed++;
        print(dir, before, '->', after);
      }
    } catch (e) {
      errors++;
      print(dir, before, '-> error', String(e));
    }
  }
  roots.forEach((root) => scan(resolve(root)));
  return {
    cells,
    changed,
    failed,
    errors,
    notCompared,
    incomplete,
    linesNotCompared,
    weightsNotCompared,
    textCoverage,
    boxes,
    zeroLines,
    maskedFields,
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length < 3) throw new Error('Pass one or more report directories');
  const { zeroLines, maskedFields, boxes: offBoxes, ...result } = recheck(process.argv.slice(2));
  // An element that is not rendered (a closed menu) measures 0 x 0.
  const boxes = zeroLines.filter((name) => !name.endsWith(' 0 x 0'));
  console.log(`${boxes.length} nodes with text and 0 lines, too small to show half a line`);
  for (const name of boxes) console.log('  ' + name);
  console.log(`${zeroLines.length - boxes.length} more have no box at all (0 x 0)`);
  console.log(`${maskedFields.length} text fields whose pixels are masked: only box, text and line count are compared`);
  for (const name of maskedFields) console.log('  ' + name);
  const off = Object.entries(offBoxes);
  console.log(`${off.length} cells with a box that is not exactly Chromium's (off by more than 0.5 px / by less)`);
  for (const [cell, { over, under }] of off) console.log(`  ${cell} ${over} / ${under}`);
  console.log(result);
  if (result.errors || result.notCompared || result.incomplete || !result.cells) process.exitCode = 1;
}
