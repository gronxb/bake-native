// The structure and coverage gate of the five-platform E2E suite. It lists e2e.config.ts with
// the runner (no device, no browser) and reads the spec sources:
//   scenarios/**   a common test: runs on all five targets, declares no platform.
//   platform/**    a test bound to some platforms: declared with only([...], reason), runs on at
//                  least one target and not on all.
//   every catalog screen has a functional test on each target, unless its scenario says where
//   the screen cannot exist (`unavailable`) or KNOWN_GAPS below admits the missing test.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { list } from 'e2e/runner';
import { beforeEach, test, vi } from 'vitest';
import { load } from '../../examples/brownfield-catalog.ts';
import { SCENARIOS, type ScenarioSpec } from './scenarios.ts';
import { HOSTED_ONLY } from './support/hosted-only.ts';
import { PLATFORMS, type Platform } from './support/platform.ts';

/**
 * TEMPORARY: catalog screens without a functional test on a target where the screen exists.
 * Each entry is a test somebody still has to write; the gate fails as soon as an entry is no
 * longer true, so the list only shrinks. Empty it, then delete it.
 */
const KNOWN_GAPS: Record<string, { targets: Platform[]; reason: string }> = {};

const cwd = import.meta.dirname;
const scenarios: ScenarioSpec[] = Object.values(SCENARIOS);

beforeEach(() => {
  // The gate describes the suite, not this machine: no device, session, layer or opt-in from the
  // developer's shell reaches the config. With nothing set it loads and leases nothing.
  for (const name of [
    'E2E_CONTROL',
    'E2E_AGENT_QA',
    'E2E_HOSTED_DESKTOP',
    'E2E_WORKERS',
    'E2E_IOS_CLOUD_SESSIONS',
    'E2E_IOS_CLOUD',
    'E2E_IOS_DEVICE',
    'E2E_IOS_SESSION',
    'E2E_ANDROID_CLOUD_SESSIONS',
    'E2E_ANDROID_CLOUD',
    'E2E_ANDROID_SERIAL',
    'E2E_ANDROID_DEVICE',
    'E2E_ANDROID_SESSION',
  ]) {
    vi.stubEnv(name, '');
  }
  return () => {
    vi.unstubAllEnvs();
  };
});

type Pair = Awaited<ReturnType<typeof list>>['pairs'][number];

function collect(options: { tags?: string[]; excludeTags?: string[] } = {}) {
  return list({ cwd, config: 'e2e.config.ts', ...options });
}

const label = (pair: Pair) => `${pair.file} › ${pair.titlePath.join(' › ')}`;
const runs = (pair: Pair) => pair.disposition === 'run';
const root = (pair: Pair) => pair.file.split('/')[0];

/** The tests of a root, each with its pair on every target. */
function byTest(pairs: readonly Pair[], dir: string) {
  const tests = new Map<string, Pair[]>();
  for (const pair of pairs.filter((p) => root(p) === dir)) {
    const key = label(pair);
    tests.set(key, [...(tests.get(key) ?? []), pair]);
  }
  for (const [key, test] of tests) {
    const targets = test.map((pair) => pair.target).sort();
    assert.deepEqual(targets, [...PLATFORMS].sort(), `${key}: one test per title in a file, listed once per target`);
  }
  return [...tests.values()];
}

function specSources(dir: string) {
  return (readdirSync(join(cwd, dir), { recursive: true }) as string[])
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.e2e.ts'))
    .map((file) => ({ file: `${dir}/${file}`, source: readFileSync(join(cwd, dir, file), 'utf8') }));
}

test('each Brownfield screen, including the embedded gallery, has one scenario with its own web build', () => {
  const expected = load()
    .rows.filter((row) => !row.e2e)
    .flatMap((row) => {
      const paths = [`${row.renderer}/${row.id}`];
      if (row.gallery) paths.push('gallery');
      return paths.map((screen) => [screen, row.category, `/${row.example}/dist/web/`, row.example]);
    });
  const actual = scenarios.map(({ screen, category, webPath, example }) => [screen, category, webPath, example]);
  assert.deepEqual(actual.sort(), expected.sort());
});

test('the config has the five targets, named after their platforms', async () => {
  const { targets } = await collect();
  assert.deepEqual(targets, [...PLATFORMS]);
});

test('a failed test is not run again, so passing on a second try is a failure', async () => {
  const { default: config } = await import('./e2e.config.ts');
  assert.equal(config.retries, 0);
});

test('only scenarios/ and platform/ are collected, and every spec file there is', async () => {
  const { pairs } = await collect();
  assert.deepEqual([...new Set(pairs.map(root))].sort(), ['platform', 'scenarios']);
  const collected = new Set(pairs.map((pair) => pair.file));
  for (const { file } of [...specSources('scenarios'), ...specSources('platform')]) {
    assert.ok(collected.has(file), `${file} declares no test`);
  }
});

test('a test under scenarios/ runs on all five targets', async () => {
  const { pairs } = await collect();
  const tests = byTest(pairs, 'scenarios');
  assert.ok(tests.length > 0);
  for (const test of tests) {
    const missing = PLATFORMS.filter((target) => !test.some((pair) => pair.target === target && runs(pair)));
    assert.deepEqual(missing, [], `${label(test[0])} does not run on ${missing.join(', ')}`);
  }
});

test('a test under platform/ runs on some targets and not on all', async () => {
  const { pairs } = await collect();
  const tests = byTest(pairs, 'platform');
  assert.ok(tests.length > 0);
  for (const test of tests) {
    const on = test.filter(runs).map((pair) => pair.target);
    assert.ok(on.length >= 1, `${label(test[0])} runs nowhere`);
    assert.ok(on.length < PLATFORMS.length, `${label(test[0])} runs on all five targets: move it to scenarios/`);
  }
});

test('a common spec declares no platform, a bound spec declares it through only()', () => {
  // `test.only(`, `describe.only(`; not the `...only(` of support/platform.ts.
  const focused = /[\w)]\.only\s*\(/;
  const skipped = /\.(skip|fixme)\s*\(/;
  for (const { file, source } of specSources('scenarios')) {
    assert.doesNotMatch(source, /\bplatforms\s*:/, `${file}: a common test has no platforms option`);
    assert.doesNotMatch(source, /\bonly\s*\(/, `${file}: only() belongs under platform/`);
    assert.doesNotMatch(source, /\.(skipIf|runIf)\s*\(/, `${file}: a common test is not skipped at run time`);
    assert.doesNotMatch(source, skipped, `${file}: no skipped tests`);
    assert.doesNotMatch(source, focused, `${file}: no focused tests`);
  }
  for (const { file, source } of specSources('platform')) {
    assert.doesNotMatch(source, /\bplatforms\s*:/, `${file}: declare platforms with only([...], reason)`);
    assert.match(source, /\bonly\(\s*\[/, `${file}: a bound test declares only([...], reason)`);
    assert.doesNotMatch(source, skipped, `${file}: no skipped tests`);
    assert.doesNotMatch(source, focused, `${file}: no focused tests`);
  }
});

test('each test of HOSTED_ONLY exists once and asks hostedOnly before anything else', async () => {
  const { pairs } = await collect();
  const sources = [...specSources('scenarios'), ...specSources('platform')];
  for (const [what, { test, why }] of Object.entries(HOSTED_ONLY)) {
    assert.ok(why.trim(), what);
    const found = new Set(pairs.filter((pair) => pair.titlePath.at(-1) === test).map(label));
    assert.equal(found.size, 1, `${what}: no one test is named ${JSON.stringify(test)}`);
    const { source } = sources.find(({ source }) => source.includes(`test('${test}'`))!;
    const body = source.slice(source.indexOf(`test('${test}'`)).split('=> {')[1]!;
    assert.ok(body.trimStart().startsWith(`hostedOnly(platform, '${what}');`), `${test}: hostedOnly is its first line`);
  }
  const calls = sources.flatMap(({ source }) => source.match(/hostedOnly\(/g) ?? []);
  assert.equal(calls.length, Object.keys(HOSTED_ONLY).length, 'each call belongs to one entry');
});

test('every runnable test belongs to one catalog screen, with no model steps', async () => {
  const { pairs } = await collect();
  for (const pair of pairs.filter(runs)) {
    assert.ok(!pair.tags.includes('agent'), `${label(pair)} is model QA: it belongs under agent-qa/`);
    const screens = scenarios.filter((s) => pair.tags.includes(s.screen) && pair.tags.includes(s.category));
    assert.equal(screens.length, 1, `${label(pair)} needs the tags of one scenario: scenarioTags(id)`);
  }
});

test('a screen is unavailable only where it cannot exist', () => {
  for (const { screen, category, unavailable } of scenarios) {
    if (!unavailable) continue;
    // Only an embedded row is a native screen of the Brownfield host; anything else is a gap.
    assert.equal(category, 'embedded', `${screen}: unavailable is for the embedded screens only`);
    for (const [platform, reason] of Object.entries(unavailable)) {
      assert.ok((PLATFORMS as readonly string[]).includes(platform), `${screen}: unknown platform ${platform}`);
      assert.ok(reason.trim(), `${screen}: say why it is unavailable on ${platform}`);
    }
  }
});

test('every catalog screen has a functional test on each of the five targets', async () => {
  const { pairs } = await collect();
  const screens = new Set(scenarios.map((s) => s.screen));
  for (const [screen, gap] of Object.entries(KNOWN_GAPS)) {
    assert.ok(screens.has(screen), `KNOWN_GAPS: ${screen} is not a catalog screen`);
    assert.ok(gap.targets.length > 0 && gap.reason.trim(), `KNOWN_GAPS: ${screen} needs targets and a reason`);
  }
  for (const target of PLATFORMS) {
    const onTarget = pairs.filter((pair) => pair.target === target && runs(pair));
    const runnable = new Set(onTarget.flatMap((pair) => pair.tags));
    // A pixel or model check tagged parity is not functional coverage.
    const functional = new Set(onTarget.filter((pair) => !pair.tags.includes('parity')).flatMap((pair) => pair.tags));
    const missing: string[] = [];
    for (const { screen, unavailable } of scenarios) {
      const gap = KNOWN_GAPS[screen]?.targets.includes(target);
      if (unavailable?.[target]) {
        assert.ok(!runnable.has(screen), `${screen} is declared unavailable on ${target} but a test runs there`);
        assert.ok(!gap, `KNOWN_GAPS: ${screen} is unavailable on ${target}, not a gap`);
      } else if (gap) {
        assert.ok(!functional.has(screen), `KNOWN_GAPS: ${screen} is covered on ${target} now: remove the entry`);
      } else if (!functional.has(screen)) {
        missing.push(screen);
      }
    }
    assert.deepEqual(missing, [], `${target} screens without a functional E2E: ${missing.join(', ')}`);
  }
});

test('accessibility includes roles, image labels and dialog focus across both renderers on every target', async () => {
  const { pairs } = await collect({ tags: ['a11y'], excludeTags: ['parity'] });
  for (const target of PLATFORMS) {
    const tests = pairs.filter((pair) => pair.target === target && runs(pair));
    const tags = new Set(tests.flatMap((pair) => pair.tags));
    for (const renderer of ['react', 'octane']) {
      for (const screen of ['a11y-overlays', 'images', 'element-api']) {
        assert.ok(
          tags.has(`${renderer}/${screen}`),
          `${target} is missing accessibility coverage for ${renderer}/${screen}`,
        );
      }
    }
    assert.ok(tests.every((pair) => pair.tags.includes('a11y') && !pair.tags.includes('parity')));
  }
});
