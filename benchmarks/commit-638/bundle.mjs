// node bundle.mjs CHECKOUT NAME: `case.js` with the driver of CHECKOUT, as NAME.hbc beside this file.
// HERMESC names the compiler of the pinned Hermes.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [checkout, name] = process.argv.slice(2);
const here = import.meta.dirname;
const repo = resolve(here, '../..');
const [esbuild] = globSync('node_modules/.pnpm/esbuild@*/node_modules/esbuild', { cwd: repo });
const driver = resolve(checkout, 'packages/core/src/signal/signal-driver.js').replaceAll('\\', '/');
const dir = mkdtempSync(join(tmpdir(), 'commit-638-'));
try {
  await createRequire(import.meta.url)(join(repo, esbuild)).build({
    stdin: { contents: readFileSync(join(here, 'case.js'), 'utf8').replace('DRIVER', () => driver), resolveDir: repo },
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2020',
    outfile: join(dir, 'app.js'),
    define: { 'process.env.NODE_ENV': '"production"', __BAKE_DEV__: 'false' },
  });
  const out = join(here, name + '.hbc');
  execFileSync(process.env.HERMESC, ['-Xes6-block-scoping', '-O', '-w', '-emit-binary', '-out', out, 'app.js'], {
    cwd: dir,
    stdio: 'inherit',
  });
  console.log(createHash('sha256').update(readFileSync(out)).digest('hex'), name + '.hbc');
} finally {
  rmSync(dir, { recursive: true });
}
