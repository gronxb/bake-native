// The Rust part of the text rows: core/text_scroll_counts.rs in one checkout. See README.md.
//   core.mjs count <checkout>        the counts, on this side
//   core.mjs mutations <checkout>    two faults in the core, each of which one count has to catch
//   core.mjs reach <checkout>        #980 only: a measure planted in its new code is seen once for each text of the pages that are timed
//   core.mjs build <checkout> <out>  the release binary for `run.py core-visit`
// The checkout must be clean. The test and the faults are taken out again.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NAME = 'text_scroll_counts';
const CRATE = 'native/rust/crates/bake-core';
const COMMIT = `${CRATE}/src/doc/commit.rs`;
const NARROW = `${CRATE}/src/doc/narrow_text.rs`;
const ROW = '../core-row';
export const REACHED = 'the_planted_measure_is_asked_once_for_each_text';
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

/** In front of the look at each word (`settle`), which only #980 has. Each text has its own words, so no kept size hides it. */
export const PLANTED = {
  at: '    let mut words = Vec::new();\n    each_token(text, false, i.word_break == 2, |word| {\n',
  fault: '    measure(metrics, &format!("planted {text}"), f32::INFINITY, 1);\n',
};

/** The counts for a side. `words`: its core has the call of a host that tells the characters of a word (#980). */
export function forSide(source, words) {
  if (words) return source;
  const without = source
    .replace('const WORDS: bool = true;', 'const WORDS: bool = false;')
    .replace(/^ *\/\/ <words>\n[^]*?\/\/ <\/words>\n/m, '');
  if (without.includes('word_advances') || !without.includes('WORDS: bool = false'))
    throw new Error('the lines of the words are not where they were');
  return without;
}

/** The measures of 1,000 texts in the commit that the core row times: { fits, wrapped }. */
export function asked(said) {
  const found = Object.fromEntries([...said.matchAll(/^COUNT (\S+) (\d+) \d+$/gm)].map(([, page, n]) => [page, Number(n)]));
  if (!(found.fits >= 1000 && found.wrapped >= 1000)) throw new Error(`no counts of the core row: ${said.slice(-500)}`);
  return found;
}

export function mutated(source, { at, fault }) {
  const count = source.split(at).length - 1;
  if (count !== 1) throw new Error(`the source has this place ${count} times, not once: ${at}`);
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
  if (!['count', 'mutations', 'reach', 'build'].includes(action) || !checkout || (action === 'build') !== Boolean(out))
    throw new Error('count <checkout> | mutations <checkout> | reach <checkout> | build <checkout> <out>');
  const cwd = resolve(checkout);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error(`${cwd} is not clean`);
  const test = `${cwd}/${CRATE}/tests/${NAME}.rs`;
  if (existsSync(test)) throw new Error(`${test} is there already`);
  const row = [`${cwd}/${CRATE}/tests/core_row.rs`, `${cwd}/${CRATE}/tests/core_row`];
  if (row.some((file) => existsSync(file))) throw new Error(`${row[0]} is there already`);
  const words = existsSync(`${cwd}/${NARROW}`);
  if (action === 'reach' && !words) throw new Error('this side does not look at the words of a text');
  const cargoOf = (name, env, ...args) =>
    spawnSync('cargo', ['test', '-p', 'bake-core', '--features', 'url-ffi', '--test', name, ...args], {
      cwd: `${cwd}/native/rust`,
      encoding: 'utf8',
      env: { ...process.env, ...env },
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  const cargo = (...args) => cargoOf(NAME, {}, ...args);
  const run = (...args) => {
    const { stdout } = cargo('--', '--test-threads=1', ...args);
    return stdout;
  };
  console.log(`${cwd} is ${git('rev-parse', 'HEAD')}`);
  const kit = dirname(fileURLToPath(import.meta.url));
  writeFileSync(test, forSide(readFileSync(`${kit}/core/${NAME}.rs`, 'utf8'), words));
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
    } else if (action === 'reach') {
      mkdirSync(row[1]);
      copyFileSync(`${kit}/${ROW}/core_row.rs`, row[0]);
      copyFileSync(`${kit}/${ROW}/980/pages.rs`, `${row[1]}/pages.rs`);
      const source = readFileSync(`${cwd}/${NARROW}`, 'utf8');
      const counts = {};
      for (const planted of [false, true]) {
        writeFileSync(`${cwd}/${NARROW}`, planted ? mutated(source, PLANTED) : source);
        const said = run('--ignored', '--exact', REACHED, '--nocapture');
        const seen = [...said.matchAll(/^PLANTED .*: (\d+) of (\d+)$/gm)];
        console.log(`${planted ? 'with' : 'without'} the planted measure\n${seen.map(([line]) => line).join('\n')}`);
        // 3 hosts, 2 scales, 3 pages.
        if (seen.length !== 18 || seen.some(([, n, all]) => n !== (planted ? all : '0')))
          throw new Error(`the planted measure is not seen ${planted ? 'once for each text' : 'as missing'}\n${said}`);
        counts[planted] = asked(cargoOf('core_row', { PROBE: 'count' }, '--', '--nocapture').stdout);
        for (const [page, n] of Object.entries(counts[planted])) console.log(`the core row, ${page}: ${n} measures for 1,000 texts`);
      }
      for (const page of ['fits', 'wrapped'])
        if (counts.true[page] - counts.false[page] !== 1000)
          throw new Error(`the core row, ${page}: ${counts.true[page] - counts.false[page]} more measures, not 1,000`);
      console.log('the new code runs once for each text, in the pages of the mount and of the core row');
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
    for (const file of row) rmSync(file, { recursive: true, force: true }); // copied above: they were not there before
    git('checkout', '-q', '--', COMMIT, ...(words ? [NARROW] : []));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
