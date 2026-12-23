// Every path named on an `e2e run` command must match a test. The runner drops one that matches
// none without a message when another path matches, so a run looks green with tests missing.
import { defineEngine, ENGINE_SPI_VERSION } from 'e2e/engine';
import { list } from 'e2e/runner';

/** `e2e run` options followed by a value (named-paths.test.ts compares them with `e2e run --help`). */
const TAKES_VALUE = new Set(
  (
    '--config --target --tag --tag-mode --exclude-tag --grep --grep-invert --changed-since --shard --device ' +
    '--agent --workers --retries --action-timeout --assertion-timeout --max-failures --max-duration ' +
    '--repeat-each --reporter --output --cache-dir --timings --step-serve --artifacts'
  ).split(' '),
);
/** Options whose value may be left out: a next word that starts with `-` is not the value. */
const MAY_TAKE_VALUE = new Set(['--trace', '--video']);
/** `e2e run --step next` drives a run that has already started; the word is not a path. */
const STEP_WORDS = new Set(['next', 'rest', 'stop']);

/** The paths an `e2e run` command names, as typed. Empty for every other command. */
export function namedPaths(argv: readonly string[] = process.argv): string[] {
  const words = argv.slice(2);
  if (words[0] !== 'run') return [];
  const names: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const word = words[i]!;
    if (word === '--') {
      names.push(...words.slice(i + 1));
      break;
    }
    if (TAKES_VALUE.has(word)) i++;
    else if (MAY_TAKE_VALUE.has(word)) {
      if (words[i + 1] !== undefined && !words[i + 1]!.startsWith('-')) i++;
    } else if (!word.startsWith('-') || word === '-') names.push(word);
  }
  return words.includes('--step') && names.some((name) => STEP_WORDS.has(name)) ? [] : names;
}

/** The two questions the runner answers about typed paths. */
export interface Runner {
  /** The names that select no file. */
  unmatched(names: readonly string[]): Promise<readonly string[]>;
  /** Whether one name selects a test, one the author skips included. */
  selectsTest(name: string): Promise<boolean>;
}

/** The names that match no test: no file, or for `file:line` no test declared at that line. */
export async function pathsWithoutTest(names: readonly string[], runner: Runner): Promise<string[]> {
  if (!names.length) return [];
  const missing = new Set(await runner.unmatched(names));
  // The runner does not list a wrong line as unmatched, so each path with a line is asked alone.
  for (const name of new Set(names)) {
    if (!missing.has(name) && /:\d+$/.test(name) && !(await runner.selectsTest(name))) missing.add(name);
  }
  return [...new Set(names)].filter((name) => missing.has(name));
}

/** The runner's own `list`, over one stand-in target per platform: it starts no app or device. */
export function listRunner(root: string, tests: readonly string[]): Runner {
  const targets = ['ios', 'android', 'web', 'macos', 'windows'].map((platform) => ({
    name: platform,
    engine: defineEngine({ name: platform, version: '0', spiVersion: ENGINE_SPI_VERSION, platform }),
  }));
  const config = { tests: [...tests], targets };
  return {
    // A title pattern that matches nothing: this question is about files only.
    unmatched: async (names) =>
      (await list({ cwd: root, config, files: names, grep: [/(?!)/], passWithNoTests: true })).unmatched,
    selectsTest: async (name) => {
      try {
        const { pairs } = await list({ cwd: root, config, files: [name], passWithNoTests: true });
        return pairs.some((pair) => pair.disposition !== 'filtered');
      } catch (error) {
        // A selected test asked for a fixture (`device`) that a stand-in engine does not have.
        if ((error as { code?: string }).code === 'COLLECTION_ERROR') return true;
        throw error;
      }
    },
  };
}

/** Ends an `e2e run` that names a path without a test. Only the main process has the typed paths. */
export async function requireNamedPaths(root: string, tests: readonly string[], argv = process.argv): Promise<void> {
  if (typeof process.send === 'function') return;
  const missing = await pathsWithoutTest(namedPaths(argv), listRunner(root, tests));
  if (!missing.length) return;
  throw new Error(
    `no test matches ${missing.map((name) => `"${name}"`).join(', ')}. ` +
      'Name a folder, a file with its ending (.e2e.ts), or file:line of a test.',
  );
}
