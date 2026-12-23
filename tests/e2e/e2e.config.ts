// The only E2E config: one scenario set on five targets, each run through its own command at
// the repository root (extra arguments pass through to `e2e run`):
//   pnpm e2e:ios | e2e:android | e2e:web | e2e:macos | e2e:windows
//
//   scenarios/**   common tests: no `platforms`, so each runs on all five targets and fails
//                  where a platform is not respected.
//   platform/**    the tests bound to some platforms, each declared with only([...], reason)
//                  from support/platform.ts.
//   agent-qa/**    model QA, collected only with E2E_AGENT_QA=1 (agent-qa/agents.ts).
//
// Where a mobile device comes from is the control layer's business (control/, E2E_CONTROL);
// `node tests/e2e/prepare.ts <platform>` builds what a platform runs against. scenarios.test.ts
// checks the structure and the coverage of the suite without a device.
import { defineConfig } from 'e2e';
import { controlLayer } from './control/index.ts';
import { singleSimulator } from './control/ios-policy.ts';
import { workerCount } from './control/workers.ts';
import { requireNamedPaths } from './named-paths.ts';
import { deviceMotionReporter } from './support/device-motion.ts';
import { perfTraceReporter, resolveTraceMode } from './support/perf-trace/index.ts';
import { androidTarget } from './targets/android.ts';
import { iosTarget } from './targets/ios.ts';
import { macosTarget } from './targets/macos.ts';
import { webTarget } from './targets/web.ts';
import { windowsTarget } from './targets/windows.ts';

const tests = [
  'scenarios/**/*.e2e.ts',
  'platform/**/*.e2e.ts',
  ...(process.env.E2E_AGENT_QA === '1' ? ['agent-qa/**/*.e2e.ts'] : []),
];
// First, before anything takes a device: a path on the command that matches no test ends the run.
await requireNamedPaths(import.meta.dirname, tests);

const control = controlLayer();
// The main process reserves the simulator host before the mobile engine can lease any devices.
await control.prepareRun();

const ios = iosTarget(control.ios);
const android = androidTarget(control.android);
const agentQa =
  process.env.E2E_AGENT_QA === '1'
    ? (await import('./agent-qa/agents.ts')).agentQa([ios.engine, android.engine])
    : undefined;

// Cap this engine even under --workers. Agent tools above need the original mobile handle.
const simulator = control.name === 'local' && process.env.E2E_IOS_PHYSICAL !== '1';

export default defineConfig({
  tests,
  targets: [simulator ? singleSimulator(ios) : ios, android, webTarget(), macosTarget(), windowsTarget()],
  ...(agentQa ? { agents: agentQa.agents } : {}),
  assertionTimeout: 15000,
  actionTimeout: 45000,
  workers: workerCount(process.env, control),
  fullyParallel: process.env.E2E_FULLY_PARALLEL === '1',
  // As the runner does in CI: one retry, and a test that passes only on it is reported as flaky.
  retries: 1,
  trace: resolveTraceMode(process.env),
  reporters: ['list', perfTraceReporter(), deviceMotionReporter()],
});
