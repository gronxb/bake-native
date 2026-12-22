// The repeated bake-core rows of #498 (native/rust/crates/bake-core/src/doc/perf/commit_rows.rs).
// build OUTPUT: build this checkout's release test binary and copy it to OUTPUT.
// run BINARY: print only the TSV rows, as `paired-runs.mjs run` expects them.
// names: print the expected row names for `paired-runs.mjs init`.
import { copyFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runChecked } from './paired-runs.mjs';

export const ROWS = [
  'idle-commit-after-text-1x',
  'idle-commit-after-scroll-1x',
  'idle-commit-after-text-2.625x',
  'idle-commit-after-scroll-2.625x',
  'idle-commit-after-text-3x',
  'idle-commit-after-scroll-3x',
  'text-edit-2.625x',
  'scroll-edit-2.625x',
  'color-2.625x',
  'balance-five-words',
];

export function testBinary(output) {
  const found = output
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
    .filter((m) => m.reason === 'compiler-artifact' && m.profile.test && m.executable)
    .map((m) => m.executable);
  if (found.length !== 1) throw new Error('expected one test binary, found ' + found.length);
  return found[0];
}

/** libtest prints its own lines too, so keep only the marked ones. */
export function benchRows(output) {
  const rows = output
    .split(/\r?\n/)
    .filter((line) => line.startsWith('BENCH\t'))
    .map((line) => line.slice(6));
  const names = rows.map((row) => row.split('\t')[0]);
  if (names.join() !== ROWS.join()) throw new Error('unexpected rows: ' + names.join());
  return rows;
}

function main([action, path]) {
  if (action === 'names') return console.log(ROWS.join(' '));
  if (!path) throw new Error('expected build OUTPUT, run BINARY or names');
  if (action === 'build') {
    // Checkouts must not share a build directory: cargo would take one's crates as fresh in the other.
    for (const name of ['CARGO_TARGET_DIR', 'CARGO_BUILD_BUILD_DIR'])
      if (!process.env[name]) throw new Error('set ' + name + ' to a directory of this checkout');
    const manifest = fileURLToPath(new URL('../native/rust/Cargo.toml', import.meta.url));
    const args = ['test', '--release', '--locked', '-p', 'bake-core', '--lib', '--no-run'];
    copyFileSync(
      testBinary(runChecked('cargo', [...args, '--manifest-path', manifest, '--message-format=json-render-diagnostics'])),
      path,
    );
  } else if (action === 'run') {
    const test = ['doc::perf::commit_rows::rows', '--exact', '--ignored', '--nocapture', '--test-threads=1'];
    console.log(benchRows(runChecked(path, test)).join('\n'));
  } else throw new Error('unknown action ' + action);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
