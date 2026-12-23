import { defineConfig, type Reporter } from 'e2e';
import { renderAll } from '../../benchmarks/render-results.ts';
import {
  detectConnectedAndroidDevices,
  detectConnectedIosDevices,
  type ConnectedBenchDevice,
} from './bench/device-detect';
import { benchDeviceEngine } from './bench/engine';
import { benchBuild } from './bench/services';
import { checkAndroidRun } from './support/device-motion.ts';

// A measurement pipeline, not E2E (E2E is `pnpm e2e:<platform>`, e2e.config.ts): the benchmarks
// (bench/*.e2e.ts: frame times, cold start, first interaction) on the attached physical devices,
// against the race apps of benchmarks/. Run it through `pnpm bench:run` (benchmarks/run.ts), which
// passes this config to the runner; its numbers land in benchmarks/results/latest.json.

/**
 * Custom `e2e` Reporter that mechanically regenerates `benchmarks/results/README.md`
 * and `docs/content/docs/concepts/comparison.mdx` from `benchmarks/results/latest.json`
 * at the end of every passing benchmark run.
 */
function resultsRenderReporter(): Reporter {
  return {
    name: 'bench-results-renderer',
    async onRunFinished(run: any) {
      if (process.env.BENCH_SKIP_RENDER === '1') return;
      if (run?.exitCode !== 0 && run?.status !== 'passed') return;
      const res = renderAll({ check: false });
      return [
        {
          label: 'Benchmark Docs',
          text: res.updated
            ? 'Regenerated benchmarks/results/README.md + docs/content/docs/concepts/comparison.mdx'
            : 'Already up to date',
        },
      ];
    },
  };
}

const iosDevice: ConnectedBenchDevice | undefined = detectConnectedIosDevices()[0];
const androidDevice: ConnectedBenchDevice | undefined = detectConnectedAndroidDevices()[0];

const targets = [];
if (iosDevice) {
  targets.push({
    name: 'ios',
    engine: benchDeviceEngine({ ...iosDevice, targetName: 'ios' }),
    app: {},
  });
}
if (androidDevice) {
  checkAndroidRun('android', { serial: androidDevice.deviceId });
  targets.push({
    name: 'android',
    engine: benchDeviceEngine({ ...androidDevice, targetName: 'android' }),
    app: {},
  });
}

// Keep target names discoverable when no device is attached (e.g. `e2e list` or CI dry-check).
if (targets.length === 0) {
  targets.push(
    {
      name: 'ios',
      engine: benchDeviceEngine({
        targetName: 'ios',
        deviceKey: 'disconnected-ios',
        platform: 'ios',
        deviceId: '',
        name: 'No connected iOS device',
        model: 'none',
        os: 'disconnected',
        refreshHz: 60,
      }),
      app: {},
    },
    {
      name: 'android',
      engine: benchDeviceEngine({
        targetName: 'android',
        deviceKey: 'disconnected-android',
        platform: 'android',
        deviceId: '',
        name: 'No connected Android device',
        model: 'none',
        os: 'disconnected',
        refreshHz: 60,
      }),
      app: {},
    },
  );
}

export default defineConfig({
  tests: ['bench/**/*.e2e.ts'],
  services: { benchBuild },
  targets,
  reporters: ['list', 'markdown', resultsRenderReporter()],
  workers: 1,
  retries: 0,
  // The iOS sweep includes cooldowns between launches and majority votes near capacity.
  timeout: 5_400_000,
});
