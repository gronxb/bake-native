// mutants.mjs <native/rust>: wrong rules in src/paint_order.rs; which of the 35 tests turn red.
import { execFileSync, spawnSync } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs';
const root = process.argv[2], file = `${root}/crates/bake-core/src/paint_order.rs`, src = readFileSync(file, 'utf8'), tests = readFileSync(`${root}/crates/bake-core/tests/paint_order.rs`, 'utf8');
const old = new Set((process.env.OLD ? readFileSync(process.env.OLD, 'utf8') : '').match(/^fn \w+/gm) ?? []);
const M = [
  ['a layer box without position is lifted', '        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n    )\n}', '        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n    ) || paints_above_flow(node)\n}'],
  ['a filter box without position is lifted', '        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n    )\n}', '        POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n    ) || node.css_computed.as_ref().is_some_and(|css| !css.fx.filter.is_empty())\n}'],
  ['a relative box is not lifted', 'POSITION_FIXED | POSITION_ABSOLUTE | POSITION_RELATIVE\n', 'POSITION_FIXED | POSITION_ABSOLUTE\n'],
  ['a link lets boxes out', 'Some(crate::a11y::AxRole::Button | crate::a11y::AxRole::Link)', 'Some(crate::a11y::AxRole::Button)'],
  ['a scroll view lets boxes out', '                || n.effective_view_kind() == VIEW_KIND_SCROLL\n', ''],
  ['overflow lets boxes out', '            && (style.overflow_x != 0\n                || style.overflow_y != 0\n                || n', '            && (n'],
  ['a KeyboardAvoidingView lets boxes out', 'KeyboardCarries::Contained | KeyboardCarries::Scrolled)', 'KeyboardCarries::Scrolled)'],
  ['a row of a native List lets boxes out', "        || (!n.parent.is_null() && (*n.parent).effective_view_kind() == VIEW_KIND_LIST)\n", ''],
  ['a native view lets boxes out', '                | VIEW_KIND_CUSTOM\n                | VIEW_KIND_HEADER', '                | VIEW_KIND_HEADER'],
  ['z-index of a flex item is no layer', '(z, z == 0 && positioned)', '(z, z == 0 && paints_above_flow(&*c))'],
];
for (const [name, a, b] of M) {
  if (src.split(a).length !== 2) { console.log(`MUTANT ${name}: does not apply (${src.split(a).length - 1})`); process.exitCode = 1; continue; }
  if (process.argv[3] === 'check') continue;
  writeFileSync(file, src.replace(a, () => b));
  const r = spawnSync('cargo', ['test', '--locked', '-p', 'bake-core', '--test', 'paint_order'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const red = [...r.stdout.matchAll(/^test (\w+) \.\.\. FAILED/gm)].map((m) => m[1]), fresh = red.filter((t) => !old.has(`fn ${t}`));
  console.log(`MUTANT ${name}: ${/error(\[|:) /.test(r.stderr) && !red.length ? 'DOES NOT COMPILE' : `new tests red ${fresh.length}, old tests red ${red.length - fresh.length}`} ${fresh.join(' ')}`);
}
writeFileSync(file, src);
