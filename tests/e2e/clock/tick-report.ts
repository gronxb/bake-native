// The showcase's live tick on Apple (setInterval 100 ms on the Markets tab, live clock), as the
// Windows host's `--tick-report` measures it: the core's `bake inspect timing` counters (timer
// lateness against the scheduled clock time, commits per frame slot, core <-> main hand-offs per
// tick) over N seconds once the app is hydrated. This measures time: run it when nothing else
// times anything on the machine.
//
//   node tests/e2e/clock/tick-report.ts --target macos [--seconds 10] [--out report.json]
//   node tests/e2e/clock/tick-report.ts --target ios-sim --device <UDID> [--seconds 10]
// macOS: tests/e2e/parity5/mac Parity5Mac --serve with examples/showcase/dist/mac
// (tests/e2e/clock/build.ts); iOS: examples/ios-brownfield with the showcase installed
// (-BakeE2EOpen showcase).
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { simulatorStart, windowsApp } from '@bake-native/testing';
import { missingMessage, PARITY5_MAC } from '../support/missing-host.ts';

const here = dirname(fileURLToPath(import.meta.url));
const e2e = resolve(here, '..');
const { values: o } = parseArgs({
  options: {
    target: { type: 'string', default: 'macos' },
    device: { type: 'string' },
    seconds: { type: 'string', default: '10' },
    out: { type: 'string' },
    exe: { type: 'string', default: join(e2e, '.e2e/parity5/mac-build/debug/Parity5Mac') },
  },
});
if (o.target === 'macos' && !existsSync(o.exe)) throw new Error(missingMessage(PARITY5_MAC));
const seconds = Number(o.seconds);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const app =
  o.target === 'ios-sim'
    ? windowsApp({
        name: 'tick-report',
        target: 'ios-sim',
        device: o.device,
        driven: false,
        args: ['-BakeE2EOpen', 'showcase'],
        start: simulatorStart({ udid: o.device, bundleId: 'com.bakenative.examples.brownfield' }),
      })
    : windowsApp({
        name: 'tick-report',
        target: 'macos',
        driven: false,
        exe: o.exe,
        cwd: e2e,
        args: [
          '--bundle',
          resolve(e2e, '../../examples/showcase/dist/mac'),
          '--size',
          '430x932',
          '--scheme',
          'dark',
          '--out',
          join(e2e, '.e2e/clock-mac'),
          '--serve',
        ],
      });
try {
  await app.launch();
  // Hydrated and ticking: the first ticks after adoption are not the steady state.
  await sleep(1500);
  await app.ask({ query: 'timing', reset: true });
  const t0 = performance.now();
  await sleep(seconds * 1000);
  const core = await app.ask({ query: 'timing' });
  const elapsed = (performance.now() - t0) / 1000;
  const report = { target: o.target, seconds: elapsed, core };
  const late = core.timer_late_us;
  console.log(
    `${o.target} live tick ${elapsed.toFixed(1)} s: ${core.timer_fires} fires, lateness mean ${(late.mean / 1000).toFixed(2)} ms p50 ${(late.p50 / 1000).toFixed(2)} p90 ${(late.p90 / 1000).toFixed(2)} max ${(late.max / 1000).toFixed(2)}, commits/frame ${core.commits_per_frame.toFixed(2)} (max ${core.max_commits_per_frame}), core->main ${core.main_requests_per_fire.toFixed(2)}/tick, core wakes ${core.core_wakes_per_fire.toFixed(2)}/tick, core msgs ${core.core_msgs_per_fire.toFixed(2)}/tick`,
  );
  if (o.out) writeFileSync(o.out, JSON.stringify(report, null, 2));
} finally {
  await app.stop();
}
