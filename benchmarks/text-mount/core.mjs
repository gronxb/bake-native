// The Rust part of the text rows: core/text_scroll_counts.rs in one checkout. See README.md.
//   core.mjs count <checkout>        the counts, on this side
//   core.mjs mutations <checkout>    two faults in the core, each of which one count has to catch
//   core.mjs build <checkout> <out>  the release binary for `run.py core-visit`
// The checkout must be clean. The test and the faults are taken out again.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NAME = 'text_scroll_counts';
const CRATE = 'native/rust/crates/bake-core';
const COMMIT = `${CRATE}/src/doc/commit.rs`;
export const TESTS = [
  'a_row_mounted_alone_has_the_calls_of_a_row_in_a_full_page',
  'a_scroll_step_without_a_new_row_does_nothing',
  'a_slot_bound_to_another_row_leaves_the_others_alone',
];

/** Each fault with the only test that it turns red. `at` is in commit.rs once, and `fault` goes in front of it. */
export const MUTATIONS = [
  {
    name: 'one more measure in each scroll step',
    red: TESTS[1],
    at: '            if self.host.has_pending_commit() {\n',
    fault:
      '            self.host.measure_text(&bake_host::TextMeasureReq { text_ptr: b"x".as_ptr(), text_len: 1, ..Default::default() });\n',
  },
  {
    name: 'one more host call for a row that is mounted alone',
    red: TESTS[0],
    at: '        self.host.on_commit_end();\n        stats\n',
    // A page of 12 rows makes far more than 40 calls.
    fault: '        if (1..40).contains(&stats.host_calls) {\n            self.host.request_frame();\n        }\n',
  },
];

export function mutated(source, { at, fault }) {
  const count = source.split(at).length - 1;
  if (count !== 1) throw new Error(`commit.rs has this place ${count} times, not once: ${at}`);
  return source.replace(at, () => fault + at);
}

/** { test: "ok" | "FAILED" } from the summary lines of a run. */
export function results(said) {
  const found = {};
  for (const test of TESTS) {
    const [, result] = new RegExp(`^test ${test} \\.\\.\\. (ok|FAILED)$`, 'm').exec(said) ?? [];
    if (result) found[test] = result;
  }
  return found;
}

/** Says why a run is not what it has to be, or undefined. `red`: the one test that has to fail. */
export function wrong(found, red) {
  const other = TESTS.filter((test) => found[test] !== (test === red ? 'FAILED' : 'ok'));
  return other.length ? other.map((test) => `${test}: ${found[test] ?? 'did not run'}`).join(', ') : undefined;
}

function main([action, checkout, out]) {
  if (!['count', 'mutations', 'build'].includes(action) || !checkout || (action === 'build') !== Boolean(out))
    throw new Error('count <checkout> | mutations <checkout> | build <checkout> <out>');
  const cwd = resolve(checkout);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error(`${cwd} is not clean`);
  const test = `${cwd}/${CRATE}/tests/${NAME}.rs`;
  if (existsSync(test)) throw new Error(`${test} is there already`);
  const cargo = (...args) =>
    spawnSync('cargo', ['test', '-p', 'bake-core', '--features', 'url-ffi', '--test', NAME, ...args], {
      cwd: `${cwd}/native/rust`,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  const run = (...args) => {
    const { stdout } = cargo('--', '--test-threads=1', ...args);
    return stdout;
  };
  console.log(`${cwd} is ${git('rev-parse', 'HEAD')}`);
  copyFileSync(`${dirname(fileURLToPath(import.meta.url))}/core/${NAME}.rs`, test);
  try {
    if (action === 'count') {
      const said = run('--nocapture');
      console.log(said);
      // Judged without the printed lines between a name and its result.
      const why = wrong(results(run()));
      if (why) throw new Error(why);
      console.log(`${TESTS.length} of ${TESTS.length} counts are green, and time_of_a_visit is ignored`);
    } else if (action === 'mutations') {
      const source = readFileSync(`${cwd}/${COMMIT}`, 'utf8');
      for (const mutation of MUTATIONS) {
        writeFileSync(`${cwd}/${COMMIT}`, mutated(source, mutation));
        const said = run();
        const why = wrong(results(said), mutation.red);
        if (why) throw new Error(`${mutation.name}: ${why}\n${said}`);
        console.log(`${mutation.name}: caught by ${mutation.red}, and by no other`);
      }
    } else {
      const { status, stdout } = cargo('--release', '--no-run', '--message-format=json');
      const built = stdout
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line));
      const file = built.find(({ target, executable }) => target?.name === NAME && executable)?.executable;
      if (status || !file) throw new Error('the test did not build');
      mkdirSync(out, { recursive: true });
      copyFileSync(file, `${out}/text-visit`);
      writeFileSync(`${out}/commit`, `${git('rev-parse', 'HEAD')}\n`);
      console.log(`built ${out}/text-visit`);
    }
  } finally {
    rmSync(test);
    git('checkout', '-q', '--', COMMIT);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
