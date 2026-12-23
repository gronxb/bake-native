// node cost746.mjs <old repo> <new repo>     12 pairs, fixed before the run; the order alternates
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const [a, b, mode] = process.argv.slice(2);
if (a === '--one') {
  globalThis.__BAKE_DEV__ = mode === 'dev'; globalThis.__BAKE_TARGET__ = 'ios';
  // The device's CSS check is native code; this measures the JavaScript around it.
  if (mode === 'dev') globalThis.__bn = { lintInlineStyle: () => null };
  const u = (p) => import(pathToFileURL(b + '/packages/core/src/' + p));
  const { createStyleEngine } = await u('style.js');
  const { encodePropsStyles, encodeExtraInlineCss } = await u('signal/style-keys.js');
  const checked = mode === 'dev';
  const { StyleSheet, styleKind, hostStyle } = createStyleEngine(checked);
  const view = styleKind('View'), text = styleKind('Text');
  const sheet = StyleSheet.create({ label: { fontSize: 14, color: '#111' } });
  const cases = {
    numbers: (i) => [view, { width: (i % 997) + 1, height: 40, padding: 8, flex: 1, opacity: (i % 100) / 100 }],
    textSeen: (i) => [view, { width: (i % 97) + '%', backgroundColor: i & 1 ? '#fff' : '#000', flexDirection: 'row', alignItems: 'center' }],
    textNew: (i) => [view, { width: i / 1000 + '%', backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center' }],
    label: (i) => [text, { fontSize: 10 + (i % 20), lineHeight: 20 + (i % 20), color: 'red' }],
    patch: (i) => [text, [sheet.label, { fontSize: 10 + (i % 700) }]],
  };
  const meta = { mayHaveExtra: false, checked }, out = {}, n = checked ? 200000 : 1000000;
  let sink = 0, at = 0;
  const run = (make, count) => { for (const end = at + count; at < end; at++) { const [k, s] = make(at); const style = hostStyle(k, s); meta.mayHaveExtra = false; sink += encodePropsStyles({ style }, meta).size; if (meta.mayHaveExtra) sink += encodeExtraInlineCss(style).length; } };
  for (const [name, make] of Object.entries(cases)) { at = 0; run(make, n / 5); const t = process.hrtime.bigint(); run(make, n); out[name] = Number(process.hrtime.bigint() - t) / n; }
  console.log(JSON.stringify({ out, sink: sink > 0 }));
} else {
  const med = (v) => [...v].sort((p, q) => p - q)[v.length >> 1];
  for (const m of ['release', 'dev']) {
    const one = (dir) => JSON.parse(execFileSync(process.execPath, [import.meta.filename, '--one', dir, m], { encoding: 'utf8' })).out;
    const rows = [];
    for (let i = 0; i < 12; i++) { if (i % 2) { const n = one(b); rows.push([one(a), n]); } else { const o = one(a); rows.push([o, one(b)]); } }
    for (const k of Object.keys(rows[0][0])) { const r = rows.map(([o, n]) => n[k] / o[k]); console.log(m.padEnd(8), k.padEnd(9), 'old', med(rows.map((x) => x[0][k])).toFixed(1), 'ns  new', med(rows.map((x) => x[1][k])).toFixed(1), 'ns  median ratio', med(r).toFixed(3), ' range', Math.min(...r).toFixed(3), Math.max(...r).toFixed(3)); }
  }
}
