// The stale-bundle fixtures of first-frame/stale-snapshot.e2e.ts, built by first-frame/build.ts.
// The Android app has no stale rows yet (#665).
//   staleSource(out)                   build B's sources: examples/app opening on Stats
//   assembleStale(bundles, { app, stale, staleHbc })  after both are built into `bundles`
//                                      (<bundles>/<name>/app.hbc ...): `stale` gets build A's
//                                      frame.baked, `staleHbc` becomes A's folder with B's app.hbc and chunks
// Catalog rows (name | title), the titles the test taps:
//   stale      Stale snapshot (frame.baked of another build)
//   stale-hbc  Stale app.hbc (another build's manifest)   (built from examples/app, then patched)
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleFrame } from '../support/bundle-frame.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');

export const STALE_ROWS = {
  stale: {
    title: 'Stale snapshot (frame.baked of another build)',
    subtitle: "app.hbc opens on Stats, frame.baked is the Starter screen's",
  },
  'stale-hbc': {
    title: "Stale app.hbc (another build's manifest)",
    subtitle: "app.hbc opens on Stats; manifest, app.css and frame.baked are the Starter build's",
  },
};

/** Writes build B's sources (examples/app opening on Stats instead of Starter) to `out`. */
export function staleSource(out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(repo, 'examples/app/src'), join(out, 'src'), { recursive: true });
  cpSync(join(repo, 'examples/app/package.json'), join(out, 'package.json'));
  const app = join(out, 'src/App.tsrx');
  const before = readFileSync(app, 'utf8');
  const after = before.replace("const DEFAULT_DEMO = 'starter';", "const DEFAULT_DEMO = 'stats';");
  if (after === before)
    throw new Error(`${app}: no DEFAULT_DEMO = 'starter' to change (examples/app moved on: update stale-fixture.ts)`);
  writeFileSync(app, after);
  return out;
}

/**
 * The updates that replaced one part only, in a folder of built bundles (`<bundles>/<name>/`):
 * `stale` (build B, from `staleSource`) gets build A's snapshot (`app`, examples/app); `staleHbc`
 * becomes a copy of build A with build B's app.hbc and the chunks that it loads by hash. So all three
 * hold the same frame.baked, and `app` shows that the root adopts it beside its own code.
 */
export function assembleStale(bundles: string, { app = 'app', stale = 'stale', staleHbc = 'stale-hbc' } = {}) {
  const [a, b, mixed] = [app, stale, staleHbc].map((name) => join(bundles, name));
  const snapshot = (bundle: string) => {
    const file = bundleFrame(bundle);
    if (!file) throw new Error(`${bundle}: manifest.json names no first-screen snapshot`);
    return join(bundle, file);
  };
  copyFileSync(snapshot(a), snapshot(b));
  rmSync(mixed, { recursive: true, force: true });
  cpSync(a, mixed, { recursive: true });
  copyFileSync(join(b, 'app.hbc'), join(mixed, 'app.hbc'));
  if (existsSync(join(b, 'chunks'))) cpSync(join(b, 'chunks'), join(mixed, 'chunks'), { recursive: true });
}
