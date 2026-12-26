import assert from 'node:assert/strict';
import { test } from 'vitest';
import { scenarioLaunchPlan } from './scenario-launch.ts';

const spec = {
  screen: 'react/scheme-auth',
  webPath: '/examples/scheme-auth/dist/web/',
  example: 'examples/scheme-auth',
  iosArgs: ['-AppleLanguages', '(en)'],
};

test('a plain open names the catalog screen on mobile and the example elsewhere', () => {
  const plan = scenarioLaunchPlan(spec);
  assert.deepEqual(plan.web(), { path: '/examples/scheme-auth/dist/web/', clearState: false });
  assert.deepEqual(plan.ios(), ['-BakeE2EOpen', 'react/scheme-auth', '-AppleLanguages', '(en)']);
  assert.deepEqual(plan.android(), ['--es', 'BakeE2ENoTransitions', '1', '--es', 'open', 'react/scheme-auth']);
  assert.deepEqual(plan.desktop(), {
    example: 'examples/scheme-auth',
    screen: undefined,
    params: undefined,
    clearState: false,
  });
});

test('a screen override and its parameters reach every target', () => {
  const plan = scenarioLaunchPlan(spec, { screen: '/thread/42', screenParams: { tab: 'files', q: 'a b&c' } });
  assert.equal(plan.web().path, '/examples/scheme-auth/dist/web/?screen=%2Fthread%2F42&tab=files&q=a%20b%26c');
  const encoded = '%7B%22tab%22%3A%22files%22%2C%22q%22%3A%22a%20b%26c%22%7D';
  assert.deepEqual(plan.ios().slice(4), ['-BakeE2EScreen', '/thread/42', '-BakeE2EScreenParamsEncoded', encoded]);
  assert.deepEqual(plan.android().slice(6), [
    '--es',
    'BakeE2EScreen',
    '/thread/42',
    '--es',
    'BakeE2EScreenParamsEncoded',
    encoded,
  ]);
  assert.deepEqual(plan.desktop(), {
    example: 'examples/scheme-auth',
    screen: '/thread/42',
    params: { tab: 'files', q: 'a b&c' },
    clearState: false,
  });
});

test("mobile parameters are one plain word of the device CLI: !'()* are escaped too", () => {
  const plan = scenarioLaunchPlan(spec, { screenParams: { title: "it's (ok)!*" } });
  const word = plan.ios().at(-1);
  assert.match(word, /^[A-Za-z0-9%._~-]+$/);
  assert.deepEqual(JSON.parse(decodeURIComponent(word)), { title: "it's (ok)!*" });
  assert.equal(plan.android().at(-1), word);
});

test('root props reach the web query and the Brownfield host, and the desktop host opens without them', () => {
  const plan = scenarioLaunchPlan(spec, { props: { clock: '0.125' } });
  assert.equal(plan.web().path, '/examples/scheme-auth/dist/web/?clock=0.125');
  const encoded = '%7B%22clock%22%3A%220.125%22%7D';
  assert.deepEqual(plan.ios().slice(-2), ['-BakeE2EProps', encoded]);
  assert.deepEqual(plan.android().slice(-3), ['--es', 'BakeE2EProps', encoded]);
  assert.deepEqual(JSON.parse(decodeURIComponent(encoded)), { clock: '0.125' });
  assert.deepEqual(plan.desktop(), {
    example: 'examples/scheme-auth',
    screen: undefined,
    params: undefined,
    clearState: false,
  });
});

test('clearScreen clears state on every target', () => {
  const plan = scenarioLaunchPlan(spec, { clearScreen: true });
  assert.equal(plan.web().clearState, true);
  assert.deepEqual(plan.ios().slice(-2), ['-BakeE2EClearScreen', '1']);
  assert.deepEqual(plan.android().slice(-3), ['--es', 'BakeE2EClearScreen', '1']);
  assert.equal(plan.desktop().clearState, true);
});

test('holdHydration is a switch of the mobile hosts', () => {
  const plan = scenarioLaunchPlan(spec, { holdHydration: true });
  assert.deepEqual(plan.ios().slice(-2), ['-BakeHydration', 'manual']);
  assert.deepEqual(plan.android().slice(-3), ['--es', 'BakeHydration', 'manual']);
  // The web has no Hermes to hold, as before.
  assert.deepEqual(plan.web(), { path: '/examples/scheme-auth/dist/web/', clearState: false });
});

test('holdHydration on the desktop host is an error that says what to do', () => {
  const plan = scenarioLaunchPlan(spec, { holdHydration: true });
  assert.throws(
    () => plan.desktop(),
    /^Error: holdHydration is not supported by the desktop host; declare the test with only\(\[\.\.\.\]\)$/,
  );
});

test('a scenario without iOS arguments adds none', () => {
  const plan = scenarioLaunchPlan({ ...spec, iosArgs: undefined });
  assert.deepEqual(plan.ios(), ['-BakeE2EOpen', 'react/scheme-auth']);
});

test('fontScale reaches mobile hosts and the desktop host', () => {
  const plan = scenarioLaunchPlan(spec, { fontScale: 1.5 });
  assert.deepEqual(plan.ios().slice(-2), ['-BakeE2EFontScale', '1.5']);
  assert.deepEqual(plan.android().slice(-3), ['--es', 'BakeE2EFontScale', '1.5']);
  assert.equal(plan.desktop().fontScale, 1.5);
});

test('colorScheme reaches the desktop host', () => {
  assert.equal(scenarioLaunchPlan(spec, { colorScheme: 'dark' }).desktop().colorScheme, 'dark');
  assert.equal('colorScheme' in scenarioLaunchPlan(spec).desktop(), false);
});
