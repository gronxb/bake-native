import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  buildReconstructedTrace,
  buildTraceFromHeadlessRun,
  buildTraceFromLaunchCapture,
  compareTraces,
  deriveBallsTrialFromTrace,
  deriveCoinListRunFromTrace,
  deriveColdStartTrialFromTrace,
  deriveFirstInteractionTrialFromTrace,
  deriveResumabilityTrialFromTrace,
  extractTraceSummary,
  formatTraceDiffMarkdown,
  pickMedianTrace,
  traceSlug,
} from './trace.ts';

test('buildTraceFromLaunchCapture derives exact Cold Start, CoinList, Balls, and First Interaction metrics', () => {
  const coldTrace = buildTraceFromLaunchCapture(
    {
      coldLine:
        'BAKE_IOS_COLD label=bn-octane-norrow mode=cold-norrow didLoadMs=42.10 firstLaidOutMs=71.20 firstCommittedMs=77.51 matchedViews=6 totalViews=128 loadedImages=6 memMb=12.94',
      hydratedLine:
        'BAKE_IOS_HYDRATED label=bn-octane-norrow mode=cold-norrow baked=true viewsBeforeHermes=128 viewsCreatedOnAdopt=0 adoptedNodes=128 firstCommitMs=2.840 hermesCreateMs=4.120 evalMs=9.310 processHydratedMs=96.70 memBeforeHermesMb=11.40 memAfterHydrateMb=16.20',
      traceLine:
        'BAKE_IOS_TRACE {"events":[{"name":"process_start","cat":"lifecycle","ph":"i","tsUs":0},{"name":"native_init","cat":"lifecycle","ph":"X","tsUs":0,"durUs":42100},{"name":"snapshot_decode_commit","cat":"baked","ph":"X","tsUs":68360,"durUs":2840},{"name":"first_layout","cat":"render","ph":"i","tsUs":71200},{"name":"first_content","cat":"render","ph":"i","tsUs":77510},{"name":"hermes_init","cat":"hermes","ph":"X","tsUs":82000,"durUs":4120,"tid":2},{"name":"boot_eval","cat":"hermes","ph":"X","tsUs":86120,"durUs":9310,"tid":2},{"name":"js_ready","cat":"hermes","ph":"i","tsUs":96700,"tid":2}]}',
    },
    {
      section: 'C',
      workload: 'norrow',
      armId: 'bakenative-octane',
      armName: 'Bake Native (Octane, pre-baked snapshot)',
      shortName: 'Bake Native (Octane)',
      platform: 'ios',
      deviceKey: 'iphone12',
      refreshHz: 60,
    },
  );

  assert.equal(coldTrace.metadata.traceSource, 'native');
  const coldMetrics = deriveColdStartTrialFromTrace(coldTrace);
  assert.equal(coldMetrics.committedMs, 77.51);
  assert.equal(coldMetrics.jsReadyMs, 96.7);
  assert.equal(coldMetrics.didLoadMs, 42.1);
  assert.equal(coldMetrics.firstCommitMs, 2.84);
  assert.equal(coldMetrics.hermesCreateMs, 4.12);
  assert.equal(coldMetrics.evalMs, 9.31);
  assert.equal(coldMetrics.memMb, 12.94);
  assert.equal(coldMetrics.matchedViews, 6);
  assert.equal(coldMetrics.totalViews, 128);
  assert.equal(coldMetrics.loadedImages, 6);
  assert.equal(coldMetrics.viewsCreatedOnAdopt, 0);

  const summary = extractTraceSummary(coldTrace, '/benchmarks/traces/iphone12-c-bakenative-octane.trace.json');
  assert.equal(summary.traceSource, 'native');
  assert.equal(summary.milestones.first_content, 77.51);
  assert.equal(summary.milestones.js_ready, 96.7);
  assert.ok(summary.spans.some((s) => s.name === 'snapshot_decode_commit' && s.durMs === 2.84));

  const scrollTrace = buildTraceFromLaunchCapture(
    {
      scrollLine:
        'BAKE_IOS_SCROLL label=bn-octane-coin frames=480 elapsedS=8.00 fps=60.00 p50Ms=16.67 p95Ms=17.63 p99Ms=19.11 late25=0 cpuMsPerSec=237.65 memEndMb=33.45',
      hydratedLine: 'BAKE_IOS_HYDRATED viewsCreatedOnAdopt=0 memBeforeHermesMb=7.17 processHydratedMs=95.00',
    },
    {
      section: 'A',
      workload: 'coinlist20hz',
      armId: 'bakenative-octane',
      armName: 'Bake Native (Octane)',
      shortName: 'Bake Native (Octane)',
      platform: 'ios',
      refreshHz: 60,
    },
  );
  assert.equal(scrollTrace.metadata.traceSource, 'telemetry');
  const coinRun = deriveCoinListRunFromTrace(scrollTrace);
  assert.equal(coinRun.fps, 60);
  assert.equal(coinRun.cpuMsPerSec, 237.65);
  assert.equal(coinRun.memEndMb, 33.45);
  assert.equal(coinRun.memBeforeHermesMb, 7.17);
  assert.equal(coinRun.viewsCreatedOnAdopt, 0);

  const ballsTrace = buildTraceFromLaunchCapture(
    {
      ballsLine:
        'BAKE_IOS_BALLS label=bn-react-balls-10250 frames=475 elapsedS=8.00 fps=59.38 p50Ms=16.67 p95Ms=17.40 p99Ms=22.10 late25=3 cpuMsPerSec=910.90 memEndMb=174.79 renderedBalls=10250 movedBalls=10250 thermalState=0 rateText=59 rAF/s',
    },
    {
      section: 'B',
      workload: 'ballsRef',
      armId: 'bakenative-react',
      armName: 'Bake Native (React)',
      shortName: 'Bake Native (React)',
      platform: 'ios',
      refreshHz: 60,
      ballCount: 10250,
    },
  );
  const ballsMetrics = deriveBallsTrialFromTrace(ballsTrace, 10250, 60);
  assert.equal(ballsMetrics.sustained, true);
  assert.equal(ballsMetrics.renderedBalls, 10250);
  assert.equal(ballsMetrics.movedBalls, 10250);
  assert.equal(ballsMetrics.rafPerSec, 59);

  const interactionTrace = buildTraceFromLaunchCapture(
    {
      coldLine:
        'BAKE_IOS_COLD label=bn-octane-inter mode=first-interaction didLoadMs=41.00 firstLaidOutMs=70.00 firstCommittedMs=76.50 matchedViews=6 totalViews=128 loadedImages=6 memMb=12.90',
      hydratedLine:
        'BAKE_IOS_HYDRATED label=bn-octane-inter baked=true viewsCreatedOnAdopt=0 firstCommitMs=2.500 hermesCreateMs=4.000 evalMs=8.500 processHydratedMs=95.00',
      interactionLine:
        'BAKE_IOS_INTERACTION label=bn-octane-inter target=Orders tapDelayMs=0 firstContentMs=76.50 firstInputMs=76.80 firstInteractionMs=98.20 firstTapLatencyMs=21.40 earlyTapCaptured=true eventQueuedBeforeJs=true secondInputMs=348.20 secondInteractionMs=351.40 secondTapLatencyMs=3.20 memMb=17.10',
    },
    {
      section: 'D',
      workload: 'firstInteraction',
      armId: 'bakenative-octane',
      armName: 'Bake Native (Octane)',
      shortName: 'Bake Native (Octane)',
      platform: 'ios',
      tapDelayMs: 0,
    },
  );
  const interMetrics = deriveFirstInteractionTrialFromTrace(interactionTrace);
  assert.equal(interMetrics.tapDelayMs, 0);
  assert.equal(interMetrics.firstContentMs, 76.5);
  assert.equal(interMetrics.firstSuccessfulInteractionMs, 98.2);
  assert.equal(interMetrics.firstTapLatencyMs, 21.4);
  assert.equal(interMetrics.earlyTapCaptured, true);
  assert.equal(interMetrics.eventQueuedBeforeJs, true);
  assert.equal(interMetrics.secondTapLatencyMs, 3.2);
});

test('buildTraceFromHeadlessRun, pickMedianTrace, and compareTraces work end-to-end', () => {
  const beforeTrace = buildTraceFromHeadlessRun(
    {
      bakedLoaded: true,
      viewsBeforeHermes: 25,
      viewsCreatedOnAdopt: 0,
      viewsCreatedOnIdleAdopt: 0,
      bundleBytes: 3420,
      bakedCommitMs: 0.41,
      hermesInitMs: 1.5,
      evalBundleMs: 0.35,
      postCommitMs: 0.25,
      jsReadyMs: 2.1,
      idleWakeMs: 0,
      interactionMs: 4.8,
      secondInteractionMs: 0.4,
      tapHandled: true,
      chunksLoadedOnBoot: 0,
      chunksLoadedAfterIdle: 0,
      chunksLoadedAfterTap: 1,
      chunksLoaded: ['chunks/screen-home.hbc'],
    },
    {
      section: 'E',
      workload: 'resumability',
      armId: 'octane-20s-resumable-qrl',
      armName: 'Octane 20-screen Resumable QRL',
      shortName: 'Octane Resumable QRL',
      platform: 'headless',
      commitSha: 'aaaa1111',
    },
  );

  const afterTrace = buildTraceFromHeadlessRun(
    {
      bakedLoaded: true,
      viewsBeforeHermes: 25,
      viewsCreatedOnAdopt: 0,
      viewsCreatedOnIdleAdopt: 0,
      bundleBytes: 3100,
      bakedCommitMs: 0.38,
      hermesInitMs: 1.4,
      evalBundleMs: 0.3,
      postCommitMs: 0.2,
      jsReadyMs: 1.9,
      idleWakeMs: 0,
      interactionMs: 3.6,
      secondInteractionMs: 0.3,
      tapHandled: true,
      chunksLoadedOnBoot: 0,
      chunksLoadedAfterIdle: 0,
      chunksLoadedAfterTap: 1,
      chunksLoaded: ['chunks/screen-home.hbc'],
    },
    {
      section: 'E',
      workload: 'resumability',
      armId: 'octane-20s-resumable-qrl',
      armName: 'Octane 20-screen Resumable QRL',
      shortName: 'Octane Resumable QRL',
      platform: 'headless',
      commitSha: 'bbbb2222',
    },
  );

  const metrics = deriveResumabilityTrialFromTrace(afterTrace);
  assert.equal(metrics.bakedLoaded, true);
  assert.equal(metrics.viewsCreatedOnAdopt, 0);
  assert.equal(metrics.jsReadyMs, 1.9);
  assert.equal(metrics.interactionMs, 3.6);
  assert.equal(metrics.secondInteractionMs, 0.3);
  assert.equal(metrics.chunksLoadedOnBoot, 0);
  assert.equal(metrics.chunksLoadedAfterTap, 1);

  const chosen = pickMedianTrace(
    [afterTrace, beforeTrace, afterTrace],
    (t) => deriveResumabilityTrialFromTrace(t).jsReadyMs,
  );
  assert.equal(deriveResumabilityTrialFromTrace(chosen).jsReadyMs, 1.9);

  const diff = compareTraces(beforeTrace, afterTrace);
  const md = formatTraceDiffMarkdown(diff);
  assert.match(md, /Trace Diff:/);
  assert.match(md, /Handler & UI commit/);

  const recon = buildReconstructedTrace(
    { firstContentMs: 191, interactiveMs: 295, memAtFirstMb: 91.72, matchedViews: 6, totalViews: 128, loadedImages: 6 },
    {
      section: 'C',
      workload: 'norrow',
      armId: 'bakenative-octane',
      armName: 'Bake Native (Octane)',
      shortName: 'Bake Native (Octane)',
      platform: 'android',
      deviceKey: 'galaxyA18',
    },
  );
  assert.equal(recon.metadata.traceSource, 'reconstructed');
  assert.equal(deriveColdStartTrialFromTrace(recon).committedMs, 191);
  assert.equal(traceSlug(['iphone12', 'C', 'Bake Native (Octane)']), 'iphone12-c-bake-native-octane');
});

const windowFields = { fps: 60, p50Ms: 16, p95Ms: 17, p99Ms: 18, drops25: 0, cpuMsPerSec: 100, memEndMb: 30 };
const windows = [
  { section: 'A' as const, workload: 'coinlist20hz', line: 'scrollLine' as const, event: 'scroll_window' },
  { section: 'B' as const, workload: 'ballsRef', line: 'ballsLine' as const, event: 'balls_window' },
];
for (const { section, workload, line, event } of windows) {
  const ctx = {
    section,
    workload,
    armId: 'arm',
    armName: 'Arm',
    shortName: 'Arm',
    platform: 'ios' as const,
    deviceKey: 'phone',
    ...(section === 'B' ? { ballCount: 100 } : {}),
  };
  const derive = (trace: ReturnType<typeof buildReconstructedTrace>) =>
    section === 'A' ? deriveCoinListRunFromTrace(trace) : deriveBallsTrialFromTrace(trace, 100, 60);
  const capture = (fields: Record<string, unknown>) =>
    `BAKE_IOS label=arm ${Object.entries(fields)
      .map(([key, value]) => `${key}=${value}`)
      .join(' ')}`;
  test(`${event}: a measured 0 is kept`, () => {
    assert.equal(derive(buildReconstructedTrace(windowFields, ctx)).drops25, 0);
    assert.equal(derive(buildTraceFromLaunchCapture({ [line]: capture(windowFields) }, ctx)).drops25, 0);
  });
  for (const field of Object.keys(windowFields)) {
    const error = new RegExp(`Arm.*phone.*${event}\\.${field}`);
    test(`${event}: missing ${field} is an error with its field and trace`, () => {
      const { [field]: _, ...rest } = windowFields as Record<string, number>;
      assert.throws(() => buildReconstructedTrace(rest, ctx), error);
      assert.throws(() => buildTraceFromLaunchCapture({ [line]: capture(rest) }, ctx), error);
      assert.throws(() => buildTraceFromLaunchCapture({ [line]: capture({ ...rest, [field]: 'nan' }) }, ctx), error);
      const stored = buildReconstructedTrace(windowFields, ctx);
      delete stored.traceEvents.find((e) => e.name === event)!.args![field];
      assert.throws(() => derive(stored), error);
    });
  }
}

test('a launch without a first-content time or memory is an error, never 0 ms or 0 MB', () => {
  const ctx = {
    section: 'C' as const,
    workload: 'norrow',
    armId: 'arm',
    armName: 'Arm',
    shortName: 'Arm',
    platform: 'ios' as const,
  };
  assert.throws(() => buildReconstructedTrace({ memAtFirstMb: 12 }, ctx), /Arm.*first_content\.firstContentMs/);
  const noMemory = buildReconstructedTrace({ firstContentMs: 80 }, ctx);
  assert.throws(() => deriveColdStartTrialFromTrace(noMemory), /Arm.*first_content\.memAtFirstMb/);
  noMemory.traceEvents = noMemory.traceEvents.filter((e) => e.name !== 'first_content');
  assert.throws(() => deriveFirstInteractionTrialFromTrace(noMemory), /Arm.*first_content\.firstContentMs/);
});
