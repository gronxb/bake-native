import { join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { APPS, EXTRA, REPO, WORK, app, bake, log, phase, pool, same } from './lib.mjs';
const rows = new Map();
for (const name of ['parent', 'head']) {
  phase(name);
  const put = (k, r) => { const o = rows.get(k) ?? {}; o[name] = r; rows.set(k, o); log({ kind: 'linux', k, phase: name, ...r }); };
  const jobs = [];
  for (const mode of ['linked', 'npm']) for (const [id, a] of Object.entries({ ...APPS, query: EXTRA.query })) for (const folder of ['App', 'a\\b']) {
    if (a.outside || (folder !== 'App' && mode === 'npm' && id === 'query')) continue;
    jobs.push(async () => {
      const R = join(WORK, 'Apps-' + mode, id, folder); let want;
      const targets = id.startsWith('plain') ? ['web', 'ios', 'android', 'mac', 'windows'] : ['web'];
      try { want = app(R, { ...a, targets: id.startsWith('plain') ? targets : a.targets }, mode); } catch (e) { put(`${mode} ${id} ${folder} prepare`, { status: 'prepare', found: [String(e).slice(-300)], files: {} }); return; }
      for (const t of targets) { if (t !== 'web' && mode === 'linked' && !process.env.BAKE_HERMESC) continue; put(`${mode} ${id} ${folder} ${t}`, { want, ...(await bake(R, mode, t, { root: R, out: join(R, 'dist'), realOut: join(R, 'dist') })) }); }
    });
  }
  for (const ex of ['rn-migration', 'codex-relay', 'streaming-chat/react', 'react-shadcn-base']) { const R = join(REPO, 'examples', ex); if (existsSync(R)) jobs.push(async () => { const out = join(WORK, 'ex', ex); put(`example ${ex} web`, await bake(R, 'linked', 'web', { root: R, out, realOut: out })); rmSync(join(R, '.bake'), { recursive: true, force: true }); }); }
  await pool(jobs);
}
let eq = 0, files = 0, answers = 0, bad = 0;
for (const [k, { parent: p, head: h }] of rows) {
  const ok = p.status === h.status && same(p.found, h.found) && same(p.files, h.files); ok ? answers++ : bad++;
  if (ok && h.status === 0) { eq++; files += Object.keys(h.files).length; }
  const right = h.want ? (h.want.length ? same(h.found, h.want) : h.status === 0) : '';
  console.log(`${ok ? 'equal' : 'DIFFERENT'} ${k} | right: ${right} | head ${h.status} ${h.found?.join(', ')} ${Object.keys(h.files).length} files | parent ${p.status} ${p.found?.join(', ')}`, h.status === 0 ? '' : h.tail.slice(-400));
}
console.log(`TOTAL ${rows.size} pairs: equal answers ${answers}, different ${bad}; builds with equal bytes ${eq} (${files} files)`);
