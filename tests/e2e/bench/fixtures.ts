import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test as base, describe, expect } from 'e2e';
import { checkAndroidApks, ensureAndroidApkInstalled } from '../../../benchmarks/android-arms.ts';
import { ballEffectiveRate, isBallCountSustained, recommendedBallsVideoCount } from '../../../benchmarks/ranking.ts';
import {
  type BenchmarkTrace,
  buildTraceFromLaunchCapture,
  deriveBallsTrialFromTrace,
  deriveCoinListRunFromTrace,
  deriveColdStartTrialFromTrace,
  deriveFirstInteractionTrialFromTrace,
  extractTraceSummary,
  pickMedianTrace,
  traceSlug,
  writeTraceFile,
} from '../../../benchmarks/trace.ts';
import { captureAndComposeSection } from '../../../benchmarks/video/capture.ts';
import type config from '../pipeline.bench.config';
import type { ConnectedBenchDevice } from './device-detect';
import {
  type BenchArmSpec,
  type BenchMarker,
  currentCommitSha,
  IOS_ARMS,
  launchAndroidAndCapture,
  launchIosAndCapture,
  median,
  mergeBenchmarkSlice,
  resolveTracesDir,
  round2,
} from './bench-lib';

export interface BallsSweepOptions {
  /** Binary-search refinement step in balls (default 50 on iOS, 25 on Android; 0 disables refinement). */
  refineStep?: number;
  /** Auto-extend above the highest coarse count while any arm still sustains. */
  autoExtend?: boolean;
  /** Upper ceiling for auto-extension (default 8000). */
  maxBalls?: number;
  /** Step size for auto-extension above the coarse counts (default 500). */
  extendStep?: number;
  /** Base thermal cooldown pause between consecutive ball launches in ms (default 10000 iOS / 6000 Android). */
  cooldownMs?: number;
  /** Max trials for majority voting on borderline & refinement probes (default 3). */
  confirmRuns?: number;
}

export interface BenchRunner {
  readonly device: ConnectedBenchDevice;
  runCoinList20Hz(arms: BenchArmSpec[], runs: number): Promise<unknown[]>;
  runBallsSweep(
    counts: number[],
    armsForCount: (count: number) => BenchArmSpec[],
    options?: BallsSweepOptions,
  ): Promise<Record<string, unknown[]>>;
  runColdStart(
    workloadKey: 'norrow',
    arms: BenchArmSpec[],
    options: { runs: number; minMatched: number },
  ): Promise<unknown[]>;
  runFirstInteraction(
    armsForDelay: (tapDelayMs: number) => BenchArmSpec[],
    options: { tapDelaysMs: number[]; runs: number },
  ): Promise<unknown[]>;
  runLarge20(arms: BenchArmSpec[], options: { runs: number }): Promise<unknown[]>;
}

/**
 * Shared typed `e2e` fixtures (`test.extend<..., {}, typeof config>` per e2e.com/docs/fixtures):
 *   - `benchDevice`: connected physical iOS or Android device descriptor (fails fast if disconnected)
 *   - `benchRunner`: unified iOS + Android runner that measures, asserts, atomically updates
 *                    `benchmarks/results/latest.json`, and captures 4-way side-by-side videos
 */
export const test = base.extend<{ benchDevice: ConnectedBenchDevice; benchRunner: BenchRunner }, {}, typeof config>({
  benchDevice: async ({ device }: any, use) => {
    const info: ConnectedBenchDevice = await device.info();
    if (!info.deviceId) {
      throw new Error(
        `No physical ${info.platform} device connected to this computer. Plug in a real ${info.platform} phone and re-run \`pnpm bench:run --target ${info.platform}\`.`,
      );
    }
    await use(info);
  },

  benchRunner: async ({ benchDevice }, use) => {
    const isAndroid = benchDevice.platform === 'android';

    const requireAndroidApks = (arms: BenchArmSpec[]) => {
      if (isAndroid) checkAndroidApks(arms);
    };
    const launchArm = async (arm: BenchArmSpec, waitFor: BenchMarker[], timeoutMs: number) => {
      if (isAndroid) {
        ensureAndroidApkInstalled(benchDevice.deviceId, arm);
        try {
          return await launchAndroidAndCapture({
            serial: benchDevice.deviceId,
            pkg: arm.bundleId,
            activity: arm.androidActivity || '.MainActivity',
            extras: arm.launchArgs,
            waitFor,
            timeoutMs,
          });
        } finally {
          // Stop only after telemetry and PSS have been collected, before the next cooldown.
          execFileSync('adb', ['-s', benchDevice.deviceId, 'shell', 'am', 'force-stop', arm.bundleId], {
            timeout: 10000,
          });
        }
      }
      return await launchIosAndCapture({
        device: benchDevice.deviceId,
        bundleId: arm.bundleId,
        args: arm.launchArgs,
        waitFor,
        timeoutMs,
      });
    };

    const persistTrace = (trace: BenchmarkTrace, slugParts: Array<string | number | undefined>) => {
      const slug = traceSlug(slugParts);
      const fileName = `${slug}.trace.json`;
      writeTraceFile(resolve(resolveTracesDir(), fileName), trace);
      return extractTraceSummary(trace, `/benchmarks/traces/${fileName}`);
    };
    const commitSha = currentCommitSha();

    const runner: BenchRunner = {
      device: benchDevice,

      async runCoinList20Hz(arms, runs) {
        if (!Number.isInteger(runs) || runs < 1) throw new Error('BENCH_COIN_RUNS must be a positive integer');
        requireAndroidApks(arms);
        const rows = [];
        for (const arm of arms) {
          const rawRuns = [];
          const trialTraces: BenchmarkTrace[] = [];
          let memBeforeHermes: number | undefined;
          for (let i = 0; i < runs; i++) {
            const waitFor: BenchMarker[] =
              arm.isBakeNative && !isAndroid
                ? ['hydrated', 'scroll', 'trace']
                : arm.isBakeNative
                  ? ['hydrated', 'scroll']
                  : ['scroll'];
            const cap = await launchArm(arm, waitFor, 30_000);
            expect(cap.scrollLine, `${arm.shortName} run ${i + 1} emitted scroll telemetry`).toBeTruthy();
            const trace = buildTraceFromLaunchCapture(cap, {
              section: 'A',
              workload: 'coinlist20hz',
              armId: arm.id,
              armName: arm.name,
              shortName: arm.shortName,
              platform: benchDevice.platform,
              deviceKey: benchDevice.deviceKey,
              deviceName: benchDevice.name,
              model: benchDevice.model,
              os: benchDevice.os,
              refreshHz: benchDevice.refreshHz,
              commitSha,
              trialIndex: i,
            });
            const derived = deriveCoinListRunFromTrace(trace);
            if (arm.isBakeNative && derived.viewsCreatedOnAdopt !== undefined) {
              expect(derived.viewsCreatedOnAdopt, `${arm.shortName} viewsCreatedOnAdopt`).toBe(0);
            }
            if (derived.memBeforeHermesMb !== undefined) memBeforeHermes = derived.memBeforeHermesMb;
            const run = {
              fps: derived.fps,
              p50Ms: derived.p50Ms,
              p95Ms: derived.p95Ms,
              p99Ms: derived.p99Ms,
              ...(derived.drops16 !== undefined ? { drops16: derived.drops16 } : {}),
              drops25: derived.drops25,
              cpuMsPerSec: derived.cpuMsPerSec,
              memEndMb: derived.memEndMb,
            };
            expect(run.fps).toBeGreaterThan(20);
            rawRuns.push(run);
            trialTraces.push(trace);
          }
          const repTrace = pickMedianTrace(trialTraces, (t) => deriveCoinListRunFromTrace(t).cpuMsPerSec);
          const traceSummary = persistTrace(repTrace, [benchDevice.deviceKey, 'a', 'coinlist20hz', arm.id]);
          const hasDrops16 = rawRuns.some((r) => r.drops16 !== undefined);
          rows.push({
            id: arm.id,
            name: arm.name,
            shortName: arm.shortName,
            fps: round2(median(rawRuns.map((r) => r.fps))),
            p50Ms: round2(median(rawRuns.map((r) => r.p50Ms))),
            p95Ms: round2(median(rawRuns.map((r) => r.p95Ms))),
            p99Ms: round2(median(rawRuns.map((r) => r.p99Ms))),
            ...(hasDrops16 ? { drops16: Math.round(median(rawRuns.map((r) => r.drops16 ?? 0))) } : {}),
            drops25: Math.round(median(rawRuns.map((r) => r.drops25))),
            cpuMsPerSec: round2(median(rawRuns.map((r) => r.cpuMsPerSec))),
            memEndMb: round2(median(rawRuns.map((r) => r.memEndMb))),
            ...(memBeforeHermes !== undefined ? { memBeforeHermesMb: round2(memBeforeHermes) } : {}),
            rawRuns,
            traceSummary,
          });
        }
        mergeBenchmarkSlice(benchDevice, 'A', 'coinlist20hz', rows);
        if (process.env.BENCH_SKIP_VIDEO !== '1') {
          await captureAndComposeSection({
            device: benchDevice,
            section: 'A',
            arms,
            renderDocs: false,
          });
        }
        return rows;
      },

      async runBallsSweep(counts, armsForCount, options = {}) {
        const sortedCounts = [...new Set(counts)].sort((a, b) => a - b);
        if (!sortedCounts.length) throw new Error('BENCH_BALL_COUNTS must contain a positive ball count');

        const defaultStep = isAndroid ? 25 : 50;
        const refineStep =
          options.refineStep ??
          (process.env.BENCH_BALL_STEP !== undefined ? Number(process.env.BENCH_BALL_STEP) : defaultStep);
        const autoExtend = options.autoExtend ?? !process.env.BENCH_BALL_COUNTS;
        const maxBalls = options.maxBalls ?? (Number(process.env.BENCH_BALL_MAX) || (isAndroid ? 8000 : 12000));
        const extendStep = options.extendStep ?? 500;
        const defaultCooldownMs = isAndroid ? 6000 : 10_000;
        const cooldownMs = Math.max(
          0,
          options.cooldownMs ??
            (process.env.BENCH_BALL_COOLDOWN_MS !== undefined
              ? Number(process.env.BENCH_BALL_COOLDOWN_MS)
              : defaultCooldownMs),
        );
        const rawConfirmRuns =
          options.confirmRuns ??
          (process.env.BENCH_BALL_CONFIRM_RUNS !== undefined ? Number(process.env.BENCH_BALL_CONFIRM_RUNS) : 3);
        const confirmRuns = Number.isInteger(rawConfirmRuns) && rawConfirmRuns >= 1 ? rawConfirmRuns : 3;
        const majority = Math.floor(confirmRuns / 2) + 1;
        const smoothFloor = benchDevice.refreshHz - 3.5;
        const borderlineMargin = 3.0;

        const readAndroidBatteryTempC = (): number | null => {
          if (!isAndroid) return null;
          try {
            const out = execFileSync('adb', ['-s', benchDevice.deviceId, 'shell', 'dumpsys', 'battery'], {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              timeout: 4000,
            });
            const m = out.match(/temperature:\s*(\d+)/);
            return m ? Number(m[1]) / 10 : null;
          } catch {
            return null;
          }
        };

        const baselineTempC = readAndroidBatteryTempC();
        const maxThermalTempC = baselineTempC != null ? Math.max(baselineTempC + 1.5, 34.0) : null;
        if (baselineTempC != null) {
          console.log(
            `[bench:balls] Android thermal baseline=${baselineTempC.toFixed(1)}°C, gate <= ${maxThermalTempC!.toFixed(1)}°C`,
          );
        }

        const rotate = <T>(list: T[], offset: number): T[] => {
          if (list.length <= 1) return [...list];
          const k = ((offset % list.length) + list.length) % list.length;
          return [...list.slice(k), ...list.slice(0, k)];
        };

        type MeasuredBallRow = {
          id: string;
          name: string;
          shortName: string;
          fps: number;
          rafPerSec?: number;
          stalledJs?: boolean;
          renderedBalls?: number;
          movedBalls?: number;
          p50Ms: number;
          p95Ms: number;
          p99Ms: number;
          drops25: number;
          cpuMsPerSec: number;
          memEndMb: number;
          sustained: boolean;
        };

        const ballsRef: Record<string, MeasuredBallRow[]> = {};
        const armEntries = new Map<string, Map<number, { row: MeasuredBallRow; confirmed: boolean }>>();
        const armTraces = new Map<string, Map<number, BenchmarkTrace>>();
        let launchCount = 0;
        let lastIosThermalState = 0;
        let roundCursor = 0;

        const waitForThermalBudget = async () => {
          if (launchCount === 0) return;
          const extraIosMs = !isAndroid
            ? lastIosThermalState >= 2
              ? 30_000
              : lastIosThermalState === 1
                ? 15_000
                : 0
            : 0;
          const totalSleep = cooldownMs + extraIosMs;
          if (extraIosMs > 0) {
            console.log(
              `[bench:balls] iOS thermalState=${lastIosThermalState}: extending cooldown to ${(totalSleep / 1000).toFixed(0)}s`,
            );
          }
          if (totalSleep > 0) {
            await new Promise((resolve) => setTimeout(resolve, totalSleep));
          }
          if (isAndroid && maxThermalTempC != null) {
            const deadline = Date.now() + 45_000;
            while (Date.now() < deadline) {
              const tempC = readAndroidBatteryTempC();
              if (tempC == null || tempC <= maxThermalTempC) break;
              console.log(
                `[bench:balls] thermal gate: ${tempC.toFixed(1)}°C > ${maxThermalTempC.toFixed(1)}°C, cooling 3s...`,
              );
              await new Promise((resolve) => setTimeout(resolve, 3000));
            }
          }
        };

        const recordRow = (count: number, row: MeasuredBallRow, confirmed: boolean) => {
          const key = String(count);
          ballsRef[key] ??= [];
          const existingIdx = ballsRef[key].findIndex((r) => r.id === row.id);
          if (existingIdx >= 0) ballsRef[key][existingIdx] = row;
          else ballsRef[key].push(row);
          if (!armEntries.has(row.id)) armEntries.set(row.id, new Map());
          armEntries.get(row.id)!.set(count, { row, confirmed });
        };

        const runSingleTrial = async (arm: BenchArmSpec, count: number): Promise<MeasuredBallRow> => {
          await waitForThermalBudget();
          launchCount += 1;
          if (isAndroid) checkAndroidApks([arm]);
          const waitFor: BenchMarker[] =
            arm.isBakeNative && !isAndroid
              ? ['hydrated', 'balls', 'trace']
              : arm.isBakeNative
                ? ['hydrated', 'balls']
                : ['balls'];
          const launch = () => launchArm(arm, waitFor, 45_000);
          let cap = await launch();
          if (!isAndroid && !cap.rawLines.length) {
            console.warn(`[bench:balls] No iOS telemetry for ${arm.shortName} @ ${count}, retrying after cooldown`);
            await waitForThermalBudget();
            cap = await launch();
          }
          expect(cap.ballsLine, `${arm.shortName} (${count} balls) emitted balls telemetry`).toBeTruthy();
          const trace = buildTraceFromLaunchCapture(cap, {
            section: 'B',
            workload: 'ballsRef',
            armId: arm.id,
            armName: arm.name,
            shortName: arm.shortName,
            platform: benchDevice.platform,
            deviceKey: benchDevice.deviceKey,
            deviceName: benchDevice.name,
            model: benchDevice.model,
            os: benchDevice.os,
            refreshHz: benchDevice.refreshHz,
            commitSha,
            ballCount: count,
          });
          if (!armTraces.has(arm.id)) armTraces.set(arm.id, new Map());
          armTraces.get(arm.id)!.set(count, trace);

          const derived = deriveBallsTrialFromTrace(trace, count, benchDevice.refreshHz, isAndroid);
          if (!isAndroid && derived.thermalState !== undefined) {
            lastIosThermalState = derived.thermalState;
          }
          if (arm.isBakeNative && count === 100 && derived.viewsCreatedOnAdopt !== undefined) {
            expect(derived.viewsCreatedOnAdopt).toBe(0);
          }
          expect(derived.fps).toBeGreaterThan(0);
          if (derived.renderedBalls !== undefined) {
            expect(
              derived.renderedBalls,
              `${arm.shortName} (${count} balls) rendered ${derived.renderedBalls}/${count} ball views (wrong screen or failed mount)`,
            ).toBeGreaterThanOrEqual(Math.floor(count * 0.5));
          }
          const { thermalState: _ts, viewsCreatedOnAdopt: _va, ...measured } = derived;
          return measured;
        };

        const isBorderline = (row: MeasuredBallRow): boolean => {
          if (row.stalledJs) return false;
          const rate = ballEffectiveRate(row);
          return (
            Math.abs(rate - smoothFloor) <= borderlineMargin || Math.abs(row.fps - smoothFloor) <= borderlineMargin
          );
        };

        const aggregateTrials = (trials: MeasuredBallRow[], count: number): MeasuredBallRow => {
          if (trials.length === 1) return trials[0]!;
          const passCount = trials.filter((t) => t.sustained).length;
          const sustained = passCount >= majority;
          const matching = trials.filter((t) => t.sustained === sustained);
          const sample = matching.length > 0 ? matching : trials;
          const rafVals = sample.map((t) => t.rafPerSec).filter((v): v is number => v !== undefined);
          const renderedVals = sample.map((t) => t.renderedBalls).filter((v): v is number => v !== undefined);
          const movedVals = sample.map((t) => t.movedBalls).filter((v): v is number => v !== undefined);
          const base = sample[0]!;
          const combined = {
            id: base.id,
            name: base.name,
            shortName: base.shortName,
            fps: round2(median(sample.map((t) => t.fps))),
            ...(rafVals.length > 0 ? { rafPerSec: Math.round(median(rafVals)) } : {}),
            ...(sample.every((t) => t.stalledJs) ? { stalledJs: true } : {}),
            ...(renderedVals.length > 0 ? { renderedBalls: Math.round(median(renderedVals)) } : {}),
            ...(movedVals.length > 0 ? { movedBalls: Math.round(median(movedVals)) } : {}),
            p50Ms: round2(median(sample.map((t) => t.p50Ms))),
            p95Ms: round2(median(sample.map((t) => t.p95Ms))),
            p99Ms: round2(median(sample.map((t) => t.p99Ms))),
            drops25: Math.round(median(sample.map((t) => t.drops25))),
            cpuMsPerSec: round2(median(sample.map((t) => t.cpuMsPerSec))),
            memEndMb: round2(median(sample.map((t) => t.memEndMb))),
          };
          // Preserve majority verdict even if rounded medians straddle the threshold.
          return {
            ...combined,
            sustained: sustained && isBallCountSustained(combined, count, benchDevice.refreshHz),
          };
        };

        /**
         * Run a batch of (arm, count) measurements with trial-level interleaving and Latin-square
         * arm rotation so NO arm ever runs consecutive hot confirmation trials back-to-back.
         */
        const measureBatchInterleaved = async (
          tasks: Array<{ arm: BenchArmSpec; count: number; confirm: boolean }>,
        ): Promise<Map<string, MeasuredBallRow>> => {
          const results = new Map<string, MeasuredBallRow>();
          const pending: Array<{
            arm: BenchArmSpec;
            count: number;
            confirm: boolean;
            trials: MeasuredBallRow[];
            needsConfirm: boolean;
          }> = [];

          for (const task of tasks) {
            const existing = armEntries.get(task.arm.id)?.get(task.count);
            if (existing && (!task.confirm || existing.confirmed)) {
              results.set(task.arm.id, existing.row);
              continue;
            }
            pending.push({
              arm: task.arm,
              count: task.count,
              confirm: task.confirm,
              trials: existing ? [existing.row] : [],
              needsConfirm: task.confirm && confirmRuns > 1,
            });
          }

          let active = pending;
          while (active.length > 0) {
            const ordered = rotate(active, roundCursor++);
            const stillPending: typeof active = [];
            for (const item of ordered) {
              const trial = await runSingleTrial(item.arm, item.count);
              item.trials.push(trial);
              if (item.trials.length === 1 && confirmRuns > 1 && isBorderline(trial)) {
                item.needsConfirm = true;
              }
              const passCount = item.trials.filter((t) => t.sustained).length;
              const failCount = item.trials.length - passCount;
              const decided =
                !item.needsConfirm ||
                passCount >= majority ||
                failCount >= majority ||
                item.trials.length >= confirmRuns;
              if (decided) {
                const row = aggregateTrials(item.trials, item.count);
                const confirmed = item.needsConfirm || confirmRuns <= 1;
                const trialTag = item.trials.length > 1 ? ` [${passCount}/${item.trials.length} trials]` : '';
                console.log(
                  `[bench:balls] ${item.arm.shortName} @ ${item.count}: ${row.sustained ? 'PASS' : 'FAIL'}${trialTag} ` +
                    `(fps=${row.fps}, rAF=${row.rafPerSec ?? '—'}, rendered=${row.renderedBalls ?? '?'}, moved=${row.movedBalls ?? '?'}, drops25=${row.drops25}, cpu=${row.cpuMsPerSec} ms/s)`,
                );
                recordRow(item.count, row, confirmed);
                results.set(item.arm.id, row);
              } else {
                stillPending.push(item);
              }
            }
            active = stillPending;
          }

          return results;
        };

        // Stage 1: shared coarse sweep across all arms with Latin-square rotation & trial interleaving
        for (const count of sortedCounts) {
          const arms = armsForCount(count);
          if (isAndroid) checkAndroidApks(arms);
          await measureBatchInterleaved(arms.map((arm) => ({ arm, count, confirm: false })));
        }

        // Stage 2: auto-extend above max coarse count while any arm still sustains (rotated & interleaved)
        if (autoExtend) {
          let currCount = sortedCounts[sortedCounts.length - 1]!;
          while (currCount < maxBalls) {
            const survivingIds = (ballsRef[String(currCount)] ?? []).filter((r) => r.sustained).map((r) => r.id);
            if (survivingIds.length === 0) break;
            currCount = Math.min(maxBalls, currCount + extendStep);
            const nextArms = armsForCount(currCount).filter((a) => survivingIds.includes(a.id));
            await measureBatchInterleaved(nextArms.map((arm) => ({ arm, count: currCount, confirm: false })));
          }
        }

        // Stage 3: trial-interleaved, Latin-square rotated binary search with majority-of-3 confirmation
        if (Number.isInteger(refineStep) && refineStep > 0) {
          const armOrder = armsForCount(sortedCounts[0]!).map((a) => a.id);
          const states = armOrder.map((armId) => {
            const entries = [...(armEntries.get(armId)?.entries() ?? [])].sort((a, b) => a[0] - b[0]);
            let lowPass = 0;
            for (const [c, entry] of entries) {
              if (entry.row.sustained) lowPass = c;
            }
            const failEntry = entries.find(([c, entry]) => c > lowPass && !entry.row.sustained);
            return { armId, lowPass, highFail: failEntry ? failEntry[0] : null };
          });

          while (true) {
            const batch: Array<{ state: (typeof states)[number]; arm: BenchArmSpec; mid: number }> = [];
            for (const state of states) {
              if (state.highFail === null || state.highFail - state.lowPass <= refineStep) continue;
              let mid = Math.floor((state.lowPass + state.highFail) / 2 / refineStep) * refineStep;
              if (mid <= state.lowPass) mid = state.lowPass + refineStep;
              if (mid >= state.highFail) continue;
              const arm = armsForCount(mid).find((a) => a.id === state.armId);
              if (!arm) continue;
              batch.push({ state, arm, mid });
            }
            if (batch.length === 0) break;
            const res = await measureBatchInterleaved(
              batch.map(({ arm, mid }) => ({ arm, count: mid, confirm: true })),
            );
            for (const { state, mid } of batch) {
              const row = res.get(state.armId);
              if (!row) continue;
              if (row.sustained) state.lowPass = mid;
              else state.highFail = mid;
            }
          }

          // Confirm final lowPass boundary for all arms in interleaved rounds so no arm heats up alone.
          const unconfirmed = new Set(states.filter((s) => s.lowPass > 0).map((s) => s.armId));
          while (unconfirmed.size > 0) {
            const batch: Array<{ state: (typeof states)[number]; arm: BenchArmSpec; count: number }> = [];
            for (const state of states) {
              if (!unconfirmed.has(state.armId)) continue;
              if (state.lowPass <= 0) {
                unconfirmed.delete(state.armId);
                continue;
              }
              const arm = armsForCount(state.lowPass).find((a) => a.id === state.armId);
              if (!arm) {
                unconfirmed.delete(state.armId);
                continue;
              }
              batch.push({ state, arm, count: state.lowPass });
            }
            if (batch.length === 0) break;
            const res = await measureBatchInterleaved(batch.map(({ arm, count }) => ({ arm, count, confirm: true })));
            for (const { state } of batch) {
              const row = res.get(state.armId);
              if (!row || row.sustained) {
                unconfirmed.delete(state.armId);
              } else {
                state.highFail = state.lowPass;
                state.lowPass = Math.max(0, state.lowPass - refineStep);
                if (state.lowPass === 0) unconfirmed.delete(state.armId);
              }
            }
          }

          for (const state of states) {
            console.log(
              `[bench:balls] ${state.armId} refined capacity: ${state.lowPass} balls (first failed: ${state.highFail ?? 'none'})`,
            );
          }
        }

        // Persist the sustained-capacity representative trace per arm
        for (const [armId, countsMap] of armTraces.entries()) {
          const entries = [...(armEntries.get(armId)?.entries() ?? [])].sort((a, b) => a[0] - b[0]);
          const bestSustained = [...entries].reverse().find(([, e]) => e.row.sustained);
          const targetCount = bestSustained?.[0] ?? entries[0]?.[0];
          const trace = targetCount !== undefined ? countsMap.get(targetCount) : undefined;
          if (trace && targetCount !== undefined) {
            const summary = persistTrace(trace, [benchDevice.deviceKey, 'b', 'balls', armId]);
            const row = (ballsRef[String(targetCount)] ?? []).find((r) => r.id === armId) as any;
            if (row) row.traceSummary = summary;
          }
        }

        const orderedBallsRef = Object.fromEntries(
          Object.keys(ballsRef)
            .map(Number)
            .sort((a, b) => a - b)
            .map((c) => [String(c), ballsRef[String(c)]]),
        );

        mergeBenchmarkSlice(benchDevice, 'B', 'ballsRef', orderedBallsRef);
        if (process.env.BENCH_SKIP_VIDEO !== '1' && sortedCounts.length > 0) {
          const videoCount =
            recommendedBallsVideoCount(orderedBallsRef, benchDevice.refreshHz) ?? Math.max(...sortedCounts);
          await captureAndComposeSection({
            device: benchDevice,
            section: 'B',
            arms: armsForCount(videoCount),
            videoCount,
            renderDocs: false,
          });
        }
        return orderedBallsRef;
      },

      async runColdStart(workloadKey, arms, { runs, minMatched }) {
        if (!Number.isInteger(runs) || runs < 1) throw new Error('BENCH_COLD_RUNS must be a positive integer');
        requireAndroidApks(arms);
        const apkSizes = new Map<string, number>();
        // 1 uncounted priming launch per arm so OS page/dyld/ART caches start identical.
        for (const arm of arms) {
          if (isAndroid) {
            apkSizes.set(arm.id, round2(ensureAndroidApkInstalled(benchDevice.deviceId, arm)));
          }
          const prime = await launchArm(arm, arm.isBakeNative ? ['cold', 'hydrated'] : ['cold'], 15_000);
          expect(prime.coldLine, `${arm.shortName} priming launch emitted cold telemetry`).toBeTruthy();
        }

        const samples = new Map<
          string,
          Array<{
            committed: number;
            jsReady?: number;
            didLoad?: number;
            amStart?: number;
            mem: number;
            matched: number;
            total: number;
            imgs: number;
            firstCommitMs?: number;
            trace: BenchmarkTrace;
          }>
        >();
        for (const arm of arms) samples.set(arm.id, []);

        for (let round = 0; round < runs; round++) {
          for (const arm of arms) {
            const waitFor: BenchMarker[] =
              arm.isBakeNative && !isAndroid
                ? ['cold', 'hydrated', 'trace']
                : arm.isBakeNative
                  ? ['cold', 'hydrated']
                  : ['cold'];
            const cap = await launchArm(arm, waitFor, 15_000);
            expect(cap.coldLine, `${arm.shortName} round ${round + 1} emitted cold telemetry`).toBeTruthy();
            const trace = buildTraceFromLaunchCapture(cap, {
              section: 'C',
              workload: workloadKey,
              armId: arm.id,
              armName: arm.name,
              shortName: arm.shortName,
              platform: benchDevice.platform,
              deviceKey: benchDevice.deviceKey,
              deviceName: benchDevice.name,
              model: benchDevice.model,
              os: benchDevice.os,
              refreshHz: benchDevice.refreshHz,
              commitSha,
              trialIndex: round,
            });
            const derived = deriveColdStartTrialFromTrace(trace);
            expect(derived.committedMs).toBeGreaterThan(0);
            expect(derived.matchedViews).toBeGreaterThanOrEqual(minMatched);
            if (arm.isBakeNative && derived.viewsCreatedOnAdopt !== undefined) {
              expect(derived.viewsCreatedOnAdopt, `${arm.shortName} viewsCreatedOnAdopt`).toBe(0);
            }
            samples.get(arm.id)!.push({
              committed: derived.committedMs,
              jsReady: derived.jsReadyMs,
              didLoad: derived.didLoadMs,
              amStart: derived.amStartMs,
              mem: derived.memMb,
              matched: derived.matchedViews,
              total: derived.totalViews,
              imgs: derived.loadedImages,
              firstCommitMs: derived.firstCommitMs,
              trace,
            });
          }
        }

        const rows = arms.map((arm) => {
          const arr = samples.get(arm.id)!;
          const runValues = arr.map((x) => round2(x.committed));
          const first = arr[0]!;
          const apkSizeMb = apkSizes.get(arm.id);
          const amVals = arr.map((x) => x.amStart).filter((v): v is number => v !== undefined);
          const didVals = arr.map((x) => x.didLoad).filter((v): v is number => v !== undefined);
          const jsReadyRuns = arr.flatMap((x) => (x.jsReady === undefined ? [] : [round2(x.jsReady)]));
          const commitVals = arr.map((x) => x.firstCommitMs).filter((v): v is number => v !== undefined);
          const repTrace = pickMedianTrace(
            arr.map((x) => x.trace),
            (t) => deriveColdStartTrialFromTrace(t).committedMs,
          );
          const traceSummary = persistTrace(repTrace, [benchDevice.deviceKey, 'c', workloadKey, arm.id]);
          const notes = arm.isBakeNative
            ? commitVals.length
              ? `Pre-Hermes \`.baked\` (\`firstCommit ${round2(median(commitVals))} ms\`, \`viewsCreatedOnAdopt = 0\`, ${first.total} views / ${first.imgs} photos)`
              : `All ${first.imgs} photos baked pre-Hermes; \`viewsCreatedOnAdopt = 0\``
            : `${first.total} views (${first.imgs}+ decoded photos)`;
          return {
            id: arm.id,
            name: arm.name,
            shortName: arm.shortName,
            firstContentMs: round2(median(runValues)),
            minMs: round2(Math.min(...runValues)),
            maxMs: round2(Math.max(...runValues)),
            ...(jsReadyRuns.length === arr.length
              ? {
                  interactiveMs: round2(median(jsReadyRuns)),
                  interactiveRuns: jsReadyRuns,
                }
              : {}),
            ...(didVals.length ? { didLoadMs: round2(median(didVals)) } : {}),
            ...(amVals.length ? { amStartMs: round2(median(amVals)) } : {}),
            memAtFirstMb: round2(median(arr.map((x) => x.mem))),
            ...(apkSizeMb !== undefined ? { apkSizeMb } : {}),
            matchedViews: first.matched,
            totalViews: first.total,
            loadedImages: first.imgs,
            runs: runValues,
            notes,
            traceSummary,
          };
        });

        mergeBenchmarkSlice(benchDevice, 'C', workloadKey, rows);
        if (process.env.BENCH_SKIP_VIDEO !== '1' && workloadKey === 'norrow') {
          await captureAndComposeSection({
            device: benchDevice,
            section: 'C',
            arms,
            renderDocs: false,
          });
        }
        return rows;
      },

      async runFirstInteraction(armsForDelay, { tapDelaysMs, runs }) {
        if (!Number.isInteger(runs) || runs < 1) throw new Error('BENCH_INTERACTION_RUNS must be a positive integer');
        if (!tapDelaysMs.length) throw new Error('BENCH_TAP_DELAYS must contain at least one delay');
        const baseArms = armsForDelay(tapDelaysMs[0]!);
        requireAndroidApks(baseArms);

        // 1 uncounted priming launch per arm
        for (const arm of baseArms) {
          const primeWait: BenchMarker[] = ['interaction', 'trace'];
          await launchArm(arm, primeWait, 20_000);
        }

        const armRows = [];
        for (const baseArm of baseArms) {
          const delayBuckets = [];
          let representativeZeroDelayTrace: BenchmarkTrace | undefined;

          for (const delayMs of tapDelaysMs) {
            const arm = armsForDelay(delayMs).find((a) => a.id === baseArm.id)!;
            const trialMetrics = [];
            const trialTraces: BenchmarkTrace[] = [];

            for (let r = 0; r < runs; r++) {
              const waitFor: BenchMarker[] = arm.isBakeNative
                ? ['cold', 'hydrated', 'interaction', 'trace']
                : ['cold', 'interaction', 'trace'];
              const cap = await launchArm(arm, waitFor, 20_000);
              expect(
                cap.interactionLine,
                `${arm.shortName} @ +${delayMs}ms run ${r + 1} emitted interaction telemetry`,
              ).toBeTruthy();
              const trace = buildTraceFromLaunchCapture(cap, {
                section: 'D',
                workload: 'firstInteraction',
                armId: arm.id,
                armName: arm.name,
                shortName: arm.shortName,
                platform: benchDevice.platform,
                deviceKey: benchDevice.deviceKey,
                deviceName: benchDevice.name,
                model: benchDevice.model,
                os: benchDevice.os,
                refreshHz: benchDevice.refreshHz,
                commitSha,
                trialIndex: r,
                tapDelayMs: delayMs,
              });
              const m = deriveFirstInteractionTrialFromTrace(trace);
              if (arm.isBakeNative && m.viewsCreatedOnAdopt !== undefined) {
                expect(m.viewsCreatedOnAdopt, `${arm.shortName} viewsCreatedOnAdopt`).toBe(0);
              }
              trialMetrics.push(m);
              trialTraces.push(trace);
            }

            const captured = trialMetrics.filter((m) => m.earlyTapCaptured);
            const queuedCount = trialMetrics.filter((m) => m.eventQueuedBeforeJs).length;
            const repTrace = pickMedianTrace(
              trialTraces,
              (t) => deriveFirstInteractionTrialFromTrace(t).firstSuccessfulInteractionMs,
            );
            const bucketTraceSummary = persistTrace(repTrace, [
              benchDevice.deviceKey,
              'd',
              'first-interaction',
              arm.id,
              `${delayMs}ms`,
            ]);
            if (delayMs === tapDelaysMs[0]) representativeZeroDelayTrace = repTrace;

            const secondLatencies = captured
              .map((m) => m.secondTapLatencyMs)
              .filter((v): v is number => v !== undefined);
            delayBuckets.push({
              tapDelayMs: delayMs,
              runs: trialMetrics.length,
              earlyTapSuccessRate: round2((captured.length / trialMetrics.length) * 100),
              preHermesQueuedRate: round2((queuedCount / trialMetrics.length) * 100),
              firstContentMs: round2(median(trialMetrics.map((m) => m.firstContentMs))),
              firstSuccessfulInteractionMs: captured.length
                ? round2(median(captured.map((m) => m.firstSuccessfulInteractionMs)))
                : null,
              firstTapLatencyMs: captured.length ? round2(median(captured.map((m) => m.firstTapLatencyMs))) : null,
              ...(secondLatencies.length ? { secondTapLatencyMs: round2(median(secondLatencies)) } : {}),
              ...(trialMetrics.some((m) => m.jsReadyMs !== undefined)
                ? {
                    jsReadyMs: round2(
                      median(trialMetrics.map((m) => m.jsReadyMs).filter((v): v is number => v !== undefined)),
                    ),
                  }
                : {}),
              traceSummary: bucketTraceSummary,
            });
          }

          const zeroBucket = delayBuckets.find((b) => b.tapDelayMs === 0) ?? delayBuckets[0]!;
          const overallSuccess = round2(
            delayBuckets.reduce((sum, b) => sum + b.earlyTapSuccessRate, 0) / delayBuckets.length,
          );
          const secondVals = delayBuckets.map((b) => b.secondTapLatencyMs).filter((v): v is number => v !== undefined);
          const traceSummary = representativeZeroDelayTrace
            ? persistTrace(representativeZeroDelayTrace, [benchDevice.deviceKey, 'd', 'first-interaction', baseArm.id])
            : zeroBucket.traceSummary;

          armRows.push({
            id: baseArm.id,
            name: baseArm.name,
            shortName: baseArm.shortName,
            firstContentMs: zeroBucket.firstContentMs,
            ...(zeroBucket.jsReadyMs !== undefined ? { jsReadyMs: zeroBucket.jsReadyMs } : {}),
            firstSuccessfulInteractionMs: zeroBucket.firstSuccessfulInteractionMs,
            firstTapLatencyMs: zeroBucket.firstTapLatencyMs,
            earlyTapSuccessRate: overallSuccess,
            ...(secondVals.length ? { secondTapLatencyMs: round2(median(secondVals)) } : {}),
            byDelay: delayBuckets,
            traceSummary,
          });
        }

        mergeBenchmarkSlice(benchDevice, 'D', 'firstInteraction', armRows);
        return armRows;
      },

      async runLarge20(arms, { runs }) {
        if (!Number.isInteger(runs) || runs < 1) throw new Error('BENCH_LARGE20_RUNS must be a positive integer');
        requireAndroidApks(arms);

        // 1 uncounted priming launch per arm so OS/dyld caches start identical
        for (const arm of arms) {
          const primeWait: BenchMarker[] = ['cold', 'interaction', 'trace'];
          await launchArm(arm, primeWait, 30_000);
        }

        const samples = new Map<
          string,
          Array<{
            cold: ReturnType<typeof deriveColdStartTrialFromTrace>;
            inter: ReturnType<typeof deriveFirstInteractionTrialFromTrace>;
            trace: BenchmarkTrace;
          }>
        >();
        for (const arm of arms) samples.set(arm.id, []);

        for (let round = 0; round < runs; round++) {
          for (const arm of arms) {
            const waitFor: BenchMarker[] = arm.isBakeNative
              ? ['cold', 'hydrated', 'interaction', 'trace']
              : ['cold', 'interaction', 'trace'];
            const cap = await launchArm(arm, waitFor, 30_000);
            expect(cap.coldLine, `${arm.shortName} large20 round ${round + 1} emitted cold telemetry`).toBeTruthy();
            expect(
              cap.interactionLine,
              `${arm.shortName} large20 round ${round + 1} emitted interaction telemetry`,
            ).toBeTruthy();
            const trace = buildTraceFromLaunchCapture(cap, {
              section: 'E',
              workload: 'large20',
              armId: arm.id,
              armName: arm.name,
              shortName: arm.shortName,
              platform: benchDevice.platform,
              deviceKey: benchDevice.deviceKey,
              deviceName: benchDevice.name,
              model: benchDevice.model,
              os: benchDevice.os,
              refreshHz: benchDevice.refreshHz,
              commitSha,
              trialIndex: round,
              tapDelayMs: 0,
            });
            const cold = deriveColdStartTrialFromTrace(trace);
            const inter = deriveFirstInteractionTrialFromTrace(trace);
            expect(cold.committedMs).toBeGreaterThan(0);
            expect(inter.earlyTapCaptured, `${arm.shortName} large20 tap must succeed`).toBe(true);
            if (arm.isBakeNative && cold.viewsCreatedOnAdopt !== undefined) {
              expect(cold.viewsCreatedOnAdopt, `${arm.shortName} viewsCreatedOnAdopt`).toBe(0);
            }
            samples.get(arm.id)!.push({ cold, inter, trace });
          }
        }

        const rows = arms.map((arm) => {
          const arr = samples.get(arm.id)!;
          const fcRuns = arr.map((x) => round2(x.cold.committedMs));
          const interRuns = arr.map((x) => round2(x.inter.firstSuccessfulInteractionMs));
          const tapLatRuns = arr.map((x) => round2(x.inter.firstTapLatencyMs));
          const secondRuns = arr
            .map((x) => x.inter.secondTapLatencyMs)
            .filter((v): v is number => v !== undefined)
            .map(round2);
          const jsReadyRuns = arr
            .map((x) => x.cold.jsReadyMs ?? x.inter.jsReadyMs)
            .filter((v): v is number => v !== undefined)
            .map(round2);
          const memAtFirstRuns = arr.map((x) => round2(x.cold.memMb));
          const memEndRuns = arr.map((x) => round2(x.inter.memMb ?? x.cold.memMb));
          const queuedCount = arr.filter((x) => x.inter.eventQueuedBeforeJs).length;
          const repTrace = pickMedianTrace(
            arr.map((x) => x.trace),
            (t) => deriveFirstInteractionTrialFromTrace(t).firstSuccessfulInteractionMs,
          );
          const traceSummary = persistTrace(repTrace, [benchDevice.deviceKey, 'e', 'large20', arm.id]);
          return {
            id: arm.id,
            name: arm.name,
            shortName: arm.shortName,
            firstContentMs: round2(median(fcRuns)),
            ...(jsReadyRuns.length === arr.length ? { jsReadyMs: round2(median(jsReadyRuns)) } : {}),
            firstSuccessfulInteractionMs: round2(median(interRuns)),
            firstTapLatencyMs: round2(median(tapLatRuns)),
            ...(secondRuns.length ? { secondTapLatencyMs: round2(median(secondRuns)) } : {}),
            earlyTapSuccessRate: round2((arr.filter((x) => x.inter.earlyTapCaptured).length / arr.length) * 100),
            preHermesQueuedRate: round2((queuedCount / arr.length) * 100),
            memAtFirstMb: round2(median(memAtFirstRuns)),
            memEndMb: round2(median(memEndRuns)),
            firstContentRuns: fcRuns,
            interactionRuns: interRuns,
            traceSummary,
          };
        });

        mergeBenchmarkSlice(benchDevice, 'E', 'large20', rows);
        if (process.env.BENCH_SKIP_VIDEO !== '1') {
          await captureAndComposeSection({ device: benchDevice, section: 'E', arms, renderDocs: false });
        }
        return rows;
      },
    };

    await use(runner);
  },
});

export { describe, expect, IOS_ARMS };
