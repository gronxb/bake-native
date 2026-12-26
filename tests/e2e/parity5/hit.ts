// Hit order against Chromium: for each variant with `hitProbes` (variants.ts), the
// element a click hits at the middle of where two elements (data-testid) overlap. Chromium's
// answer is `elementFromPoint` (the innermost element with a data-testid around it); the macOS
// host's is a real hit test of its views (Parity5Mac --hit-check). Overlapping flex / grid items
// hit-test in paint order (`order`); positioned boxes (sticky, fixed, absolute, relative) above
// in-flow siblings, in document order among themselves.
//   node tests/e2e/parity5/hit.ts            (after build.ts --targets web,mac)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../parity/lib/serve.ts';
import { missingMessage, PARITY5_MAC } from '../support/missing-host.ts';
import { requireSameSources } from './inputs.ts';
import { VARIANTS, out } from './variants.ts';
import { launchReference } from '../support/reference-browser.ts';
import { CHROMIUM_ARGS } from './web.ts';

if (!existsSync(join(dirname(fileURLToPath(import.meta.url)), 'mac'))) throw new Error(missingMessage(PARITY5_MAC));
const here = dirname(fileURLToPath(import.meta.url));
// A phone width, tall enough that every probe of app-layout is on screen at scroll 0
// (elementFromPoint answers only inside the viewport).
const SIZE = [390, 1100];
const variants = Object.entries(VARIANTS).filter(([, v]) => v.hitProbes);
execFileSync('swift', ['build', '--package-path', join(here, 'mac'), '--scratch-path', join(out, 'mac-build')], {
  stdio: 'ignore',
});
const bin = execFileSync(
  'swift',
  ['build', '--package-path', join(here, 'mac'), '--scratch-path', join(out, 'mac-build'), '--show-bin-path'],
  { encoding: 'utf8' },
).trim();
const host = join(bin, 'Parity5Mac');
if (!existsSync(host)) throw new Error(`${host} missing: node tests/e2e/parity5/build.ts --targets web,mac`);

async function chromiumHits(webDir, pairs) {
  const server = await serve(webDir);
  const browser = await launchReference({ args: CHROMIUM_ARGS }, 'mouse');
  try {
    const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } });
    await page.goto(server.url + 'index.html', { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('root')?.children.length > 0, null, { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    return await page.evaluate(
      (pairs) =>
        Object.fromEntries(
          pairs.map(([a, b]) => {
            // Document order of the test ids among the pair's siblings (focus and accessibility order).
            const order = [
              ...document.querySelector(`[data-testid="${a}"]`).parentElement.querySelectorAll('[data-testid]'),
            ].map((e) => e.dataset.testid);
            const r = (id) => document.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
            const [ra, rb] = [r(a), r(b)];
            const x = (Math.max(ra.left, rb.left) + Math.min(ra.right, rb.right)) / 2;
            const y = (Math.max(ra.top, rb.top) + Math.min(ra.bottom, rb.bottom)) / 2;
            const hit = document.elementFromPoint(x, y)?.closest('[data-testid]')?.dataset.testid ?? null;
            return [`${a}/${b}`, { point: [x, y], hit, order }];
          }),
        ),
      pairs,
    );
  } finally {
    await browser.close();
    await server.close();
  }
}

let failed = 0;
for (const [name, v] of variants) {
  requireSameSources(join(out, 'variants', name, 'dist/mac'), join(out, 'variants', name, 'dist/web'));
  const web = await chromiumHits(join(out, 'variants', name, 'dist/web'), v.hitProbes);
  const mac = JSON.parse(
    execFileSync(
      host,
      [
        '--bundle',
        join(out, 'variants', name, 'dist/mac'),
        '--size',
        SIZE.join('x'),
        '--scheme',
        'light',
        '--out',
        join(here, '../.e2e/parity5/hit', name),
        '--hit-check',
        v.hitProbes.map((p) => p.join('/')).join(';'),
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 },
    ),
  );
  for (const [pair, w] of Object.entries(web)) {
    const m = mac[pair];
    const ok = m?.hit === w.hit;
    if (!ok) failed++;
    console.log(
      `${ok ? '✓' : '✗'} mac ${name} ${pair}: Chromium hits ${w.hit} at ${w.point.map((n) => n.toFixed(1))}, macOS ${m?.hit} at ${m?.point?.map((n) => n.toFixed(1))}`,
    );
    // VoiceOver keeps document order although the views paint in `order`.
    const ax = (m?.accessibility ?? []).join(',');
    const axOk = ax === w.order.join(',');
    if (!axOk) failed++;
    console.log(
      `${axOk ? '✓' : '✗'} mac ${name} ${pair}: accessibility order ${ax} (document order ${w.order.join(',')})`,
    );
  }
}
process.exit(failed ? 1 : 0);
