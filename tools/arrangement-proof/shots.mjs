// shots.mjs <clone> web|mac : pictures and layout dumps of both builds (A before, B after).
import { execFileSync } from 'node:child_process'; import { mkdirSync, readFileSync } from 'node:fs'; import { join } from 'node:path';
// The builds and the pictures lie in PROOF, outside the checkout. A third argument draws one cell of A only.
const P = process.env.PROOF, M = P, [repo, target, only] = process.argv.slice(2), p5 = join(repo, 'tests/e2e/parity5');
const { variantOf } = await import(join(p5, 'cell.ts')), { chromiumSnap } = await import(join(p5, 'web.ts'));
const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] };
const cells = [];
for (const v of ['pair', 'chat', 'settings', 'preview', 'editor'].map((x) => `codex-relay-${x}`)) {
  for (const scheme of ['light', 'dark']) for (const [size, wh] of Object.entries(SIZES)) cells.push({ name: `${v}-${scheme}-${size}`, app: v, wh, scheme, scale: 1, as: 'mac', ready: variantOf(v).readyText });
  if (target === 'web') cells.push({ name: `${v}-light-ios`, app: v, wh: [402, 874], scheme: 'light', scale: 3, as: 'ios', ready: variantOf(v).readyText });   // the size of the saved iOS dumps
}
const states = { overlay: ['fold-demo'], preview: ['fold-demo', 'fold-switch'], split: ['fold-demo', 'fold-mode'] };
for (const r of ['octane', 'react']) for (const [s, taps] of Object.entries(states)) for (const size of ['phone', 'desktop'])
  cells.push({ name: `module-app-${r}-${s}-${size}`, app: `module-app-${r}`, wh: SIZES[size], scheme: 'light', scale: 1, open: true, actions: taps.map((tap) => ({ tap })) });
let failed = 0;
// PROOF_CELLS: only the cells whose name starts so (a run without the host has no pages of codex-relay).
const start = process.env.PROOF_CELLS; if (start) cells.splice(0, cells.length, ...cells.filter((c) => c.name.startsWith(start)));
if (only) cells.splice(0, cells.length, ...cells.filter((c) => c.name === only));
for (const c of cells) for (const k of only ? ['A'] : ['A', 'B']) {
  const dir = join(target === 'mac' ? M : P, 'shots', target, k, c.name); mkdirSync(dir, { recursive: true });
  try {
    if (target === 'web') await chromiumSnap({ webDir: join(P, k, c.app, 'web'), width: c.wh[0], height: c.wh[1], scale: c.scale, scheme: c.scheme, target: c.as, readyText: c.ready, actions: c.actions, json: join(dir, 'layout.json'), png: join(dir, 'picture.png'), pngNoText: join(dir, 'notext.png') });
    else execFileSync(join(M, 'bakenative-parity5'), ['--bundle', join(M, k, c.app, 'mac'), '--size', c.wh.join('x'), '--scheme', c.scheme, '--out', dir, ...(c.ready ? ['--ready-text', c.ready] : []), ...(c.actions ? ['--actions', JSON.stringify(c.actions)] : [])], { cwd: M, stdio: ['ignore', 'ignore', 'pipe'], timeout: 60000 });
    // A host that could not start the app still draws the baked first screen, and a tap there does nothing.
    const dump = JSON.parse(readFileSync(join(dir, target === 'web' ? 'layout.json' : 'hydrated.json'), 'utf8')), texts = (dump.nodes ?? dump.tree.nodes).map((n) => n.text);
    if (dump.errors?.length) throw new Error(`errors in the app: ${dump.errors.join(' ; ')}`);
    if (c.open && !texts.includes('Close panes')) throw new Error('the taps did not open the panes');
  } catch (e) { failed++; console.log('NO RESULT', target, k, c.name, String(e.stderr?.toString() || e.message).slice(0, 400)); }
}
console.log(`${target}: ${cells.length} cells in ${only ? 1 : 2} builds, ${failed} without a result`); process.exit(failed ? 1 : 0);
