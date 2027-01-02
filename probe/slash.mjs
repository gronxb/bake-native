// Linux: an app without bake.config.ts in a folder with a backslash in its name, so that the build gets past the config.
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { APPS, WORK, app, bake, log, phase, same } from './lib.mjs';
const rows = new Map();
for (const name of ['parent', 'head']) {
  phase(name);
  for (const id of ['plain', 'clipWeb', 'clipOnly', 'clipWrong', 'plainWrong']) for (const folder of ['plainfolder', 'a\\b']) {
    const first = join(WORK, 'Slash', id, 'App'), R = join(WORK, 'Slash', id, folder);
    const want = app(first, APPS[id], 'linked'); rmSync(join(first, 'bake.config.ts'));
    rmSync(R, { recursive: true, force: true }); mkdirSync(dirname(R), { recursive: true }); renameSync(first, R);
    const r = await bake(R, 'linked', 'web', { root: R, out: join(R, 'dist'), realOut: join(R, 'dist') });
    const k = `${id} ${folder}`; rows.set(k, { ...rows.get(k), [name]: r }); log({ kind: 'slash', k, phase: name, want, ...r });
    console.log(name, k, '| want', want.join(', ') || 'a build', '| status', r.status, r.found?.join(', '), Object.keys(r.files).length, 'files', r.lines.join(' / ').slice(0, 500), r.tail.slice(-500));
  }
}
for (const [k, { parent: p, head: h }] of rows) console.log(p.status === h.status && same(p.found, h.found) && same(p.lines, h.lines) && same(p.files, h.files) ? 'equal' : 'DIFFERENT', k);
