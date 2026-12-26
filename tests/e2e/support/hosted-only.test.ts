import assert from 'node:assert/strict';
import { test } from 'vitest';
import { webTarget } from '../targets/web.ts';
import { HOSTED_ONLY, hostedOnly, notesHeaded } from './hosted-only.ts';
import { PLATFORMS } from './platform.ts';

const keys = Object.keys(HOSTED_ONLY) as (keyof typeof HOSTED_ONLY)[];

test('on a desktop such a test fails, unless the runner is hosted', () => {
  for (const what of keys)
    for (const platform of PLATFORMS) {
      const run = (value?: string) => () =>
        hostedOnly(platform, what, { E2E_HOSTED_DESKTOP: value, E2E_BROWSER_HEADED: '0' });
      assert.doesNotThrow(run('1'));
      for (const value of [undefined, '', '0', 'true']) {
        if (platform === 'macos' || platform === 'windows')
          assert.throws(
            run(value),
            new RegExp(`^Error: uses the ${what} of the person at this computer; runs hosted only`),
          );
        else assert.doesNotThrow(run(value));
      }
    }
});

test('a browser with a window, or one nobody asked about, is refused what reaches the clipboard', async () => {
  const asks = async (headed: boolean | undefined, what: (typeof keys)[number], hosted?: string) => {
    const env: NodeJS.ProcessEnv = { E2E_HOSTED_DESKTOP: hosted };
    let started = 0;
    const engine = notesHeaded({ init: async (_: { headed: boolean }) => void started++ }, env);
    if (headed !== undefined) await engine.init({ headed });
    assert.equal(started, headed === undefined ? 0 : 1);
    return () => hostedOnly('web', what, env);
  };
  for (const what of keys) {
    assert.doesNotThrow(await asks(false, what), what);
    assert.doesNotThrow(await asks(true, what, '1'), what);
    for (const headed of [true, undefined]) {
      const run = await asks(headed, what);
      if (what.includes('clipboard'))
        assert.throws(run, /of the person at this computer; runs headless or hosted only/);
      else assert.doesNotThrow(run, what); // a page has a store of its own for these
    }
  }
});

test('the web target is such a browser', () => {
  assert.match(String(webTarget().engine.init), /headed/);
});
