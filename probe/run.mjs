// node run.mjs <tree> <cases.json> <out.json> [shard/of]  -> many `bake check|build --json|text` in ONE process (dist/bake.js imported again with a query)
import { mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync, readdirSync } from 'node:fs'; import { join, dirname } from 'node:path'; import { spawnSync } from 'node:child_process'; import { pathToFileURL } from 'node:url';
const [tree, casesFile, out, shard = '0/1'] = process.argv.slice(2); const [s, of] = shard.split('/').map(Number);
const RB = process.env.RB ?? '/w1744', T = `${RB}/${tree}`, all = JSON.parse(readFileSync(casesFile)).filter((_, i) => i % of === s), part = process.env.PART?.split('-').map(Number), cases = part ? all.slice(part[0], part[1]) : all, res = part && existsSync(out) ? JSON.parse(readFileSync(out)) : {};
if (!part) { // a fresh process for every few cases; a run that did not end is written as such and ends its process, so its late output never reaches the next row
  rmSync(out, { force: true }); const step = +(process.env.STEP ?? 6); let i = 0; while (i < all.length) { const r = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, PART: `${i}-${i + step}` } }); const have = existsSync(out) ? JSON.parse(readFileSync(out)) : {}; let j = i; while (j < Math.min(i + step, all.length) && have[all[j].name]) j++; if (j < Math.min(i + step, all.length)) { if (j === i || !have[all[j - 1].name]?.timeout) { have[all[j].name] = { crashed: r.status ?? r.signal }; writeFileSync(out, JSON.stringify(have)); j++; } } i = j; }
  console.log(tree, shard, 'cases', all.length); process.exit(0); }
const W = `${RB}/apps/${tree}-${s}-${process.pid}`; const so = process.stdout.write.bind(process.stdout), se = process.stderr.write.bind(process.stderr);
let n = 0; const real = process.exit; 
export async function bake(args) {
  let o = '', e = '', done = false; const cl = console.log, ce = console.error, cw = console.warn; process.exitCode = undefined;
  process.stdout.write = (x) => ((o += x), true); process.stderr.write = (x) => ((e += x), true);
  const argv = process.argv; process.argv = ['node', T + '/packages/cli/dist/bake.js', ...args];
  try { await import(`${pathToFileURL(T + '/packages/cli/dist/bake.js').href}?n=${n++}`); const json = args.includes('--json'), t0 = Date.now();
    while (Date.now() - t0 < 110000) { await new Promise((r) => setTimeout(r, 15)); if (process.exitCode !== undefined && (!json || /\n$/.test(o) || /\n$/.test(e))) { done = true; break; } }
    await new Promise((r) => setTimeout(r, 40));
  } finally { process.stdout.write = so; process.stderr.write = se; process.argv = argv; }
  const code = process.exitCode; process.exitCode = 0; return { code, o, e, done };
}
for (const c of cases) {
  const root = join(W, c.name); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'src'), { recursive: true }); if (!Object.keys(c.files).some((f) => f.startsWith('node_modules/'))) symlinkSync(T + '/node_modules', join(root, 'node_modules'), 'junction'); else { const M = join(T, 'node_modules'); mkdirSync(join(root, 'node_modules')); for (const d of readdirSync(M)) if (d[0] !== '.' ) symlinkSync(join(M, d), join(root, 'node_modules', d)); }
  for (const [f, t] of Object.entries(c.files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), t); }
  const t0 = Date.now(), r = await bake([c.cmd ?? 'check', '--root', root, '-t', c.targets.join(), ...(c.text ? [] : ['--json']), ...(c.args ?? [])]);
  if (!r.done) { res[c.name] = { timeout: true, ms: Date.now() - t0 }; writeFileSync(out, JSON.stringify(res, null, 1)); real(3); }
  const clean = (x) => x.replaceAll(root, '$ROOT').replaceAll(root.replaceAll('\\', '/'), '$ROOT').replaceAll('$ROOT\\src\\', '$ROOT/src/');
  let rep = null; if (!c.text) try { rep = JSON.parse(r.o || r.e); } catch {}
  res[c.name] = { code: r.code, ms: Date.now() - t0, dist: existsSync(join(root, 'dist')) ? readdirSync(join(root, 'dist')) : null, ...(rep ? { ok: rep.ok, diag: rep.diagnostics?.map(clean), targets: Object.fromEntries(Object.entries(rep.targets).map(([t, x]) => [t, { ok: x.ok, errors: x.errors?.map((e) => ({ ...e, message: clean(e.message) })), diagnostics: x.diagnostics?.map(clean), warnings: x.warnings?.map(clean) }])) } : { o: clean(r.o).slice(0, 6000), e: clean(r.e).slice(0, 6000) }) };
  writeFileSync(out, JSON.stringify(res, null, 1)); if (process.env.V) so(c.name + ' ' + res[c.name].ms + '\n');
  if (!process.env.KEEP) rmSync(root, { recursive: true, force: true });
}
writeFileSync(out, JSON.stringify(res, null, 1)); real(0);
