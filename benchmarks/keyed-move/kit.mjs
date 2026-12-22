// bundle CHECKOUT OUT.js same|moves move|reinsert [check]: case.js with the driver of CHECKOUT.
// ESBUILD names the directory of the esbuild package.
// run BAKE_HEADLESS BUNDLE.js: one process, one JSON object, as `paired-runs.mjs json` expects.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [action, ...args] = process.argv.slice(2);
if (action === 'bundle') {
  const [checkout, outfile, set, how, check] = args;
  const driver = resolve(checkout, 'packages/core/src/signal/signal-driver.js').replaceAll('\\', '/');
  const source = readFileSync(new URL('case.js', import.meta.url), 'utf8');
  await createRequire(import.meta.url)(resolve(process.env.ESBUILD)).build({
    stdin: { contents: source.replace('DRIVER', () => driver), resolveDir: resolve(checkout) },
    bundle: true,
    format: 'iife',
    target: 'es2020',
    outfile,
    define: {
      SET: JSON.stringify(set),
      HOW: JSON.stringify(how),
      CHECK: String(check === 'check'),
      'process.env.NODE_ENV': '"production"',
      __BAKE_DEV__: 'false',
    },
  });
} else if (action === 'run') {
  const [exe, bundle] = args;
  const result = spawnSync(exe, ['--bundle', bundle], { encoding: 'utf8' });
  const output = result.stdout + result.stderr;
  const found = /BENCH (\{.*?\})/.exec(output);
  if (!found) throw new Error(output.slice(0, 800) || String(result.error));
  console.log(found[1]);
} else throw new Error('expected bundle or run');
