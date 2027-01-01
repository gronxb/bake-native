// node prepare.mjs <tree>... : only for this probe, a Linux branch in build.rs and the probe test
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const q = new URL('.', import.meta.url); const rows = JSON.parse(r(new URL('rows.json', q)));
w(process.env.RV_JS + '/rows.tsv', rows.map(([a, b, c]) => [a, b, JSON.stringify(c)].join('\t')).join('\n'));
for (const t of process.argv.slice(2)) {
  const d = t + '/native/rust/crates/bake-jsi/'; const at = '    // Apple targets (macOS, iOS, iOS Simulator)\n'; let b = r(d + 'build.rs', 'utf8');
  const art = 'let artifacts = find_hermes_artifacts(&native_dir);';
  if (b.split(at).length !== 2 || b.split(art).length !== 2) throw new Error('build.rs changed');
  b = b.replace(at, () => r(new URL('linux_build.txt', q), 'utf8') + at); w(d + 'build.rs', b); w(d + 'tests/rv_probe.rs', r(new URL('rv_probe.rs', q)));
}
