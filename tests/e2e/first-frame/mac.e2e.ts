import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'e2e';
import { analyzeFirstFrame } from '@bake-native/testing/first-frame';
import { STALE_ROWS } from './stale-fixture.ts';

// first-frame.e2e.ts and stale-snapshot.e2e.ts on macOS (target `macos`,
// pipeline.first-frame.config.ts): FirstFrameMac (first-frame/mac) shows its catalog list; the test
// starts the window's recording (ScreenCaptureKit, the window server's pixels), sends the click
// 600 ms in (`macHost.open()`), and reads the recording as on iOS: no blank frame between the
// list and the screen, tap -> content within the budget, and for the stale pair no frame of
// another screen first. The macOS host keeps no frame cache: every open is the iOS `cold`
// state (the bundle's own frame.baked). Needs screen recording permission for the process the run
// starts from (the recorder fails the test without it).
// FIRST_FRAME_REPEAT (10), FIRST_FRAME_EXAMPLES, FIRST_FRAME_PAIRING=off,
// FIRST_FRAME_BUDGET_MS (500), FIRST_FRAME_OUT.

const REPEAT = Number(process.env.FIRST_FRAME_REPEAT ?? 10);
const WARMUP_OFF = process.env.FIRST_FRAME_WARMUP === 'off';
const PAIRING_OFF = process.env.FIRST_FRAME_PAIRING === 'off';
const OUT = process.env.FIRST_FRAME_OUT ?? '.e2e/first-frame';
const BUDGET_MS = Number(process.env.FIRST_FRAME_BUDGET_MS ?? 500);
const EXAMPLES = (process.env.FIRST_FRAME_EXAMPLES ?? 'showcase,norrow,shadcn,pretext,padded').split(',');
const ROWS: Record<string, string> = {
  showcase: 'Markets showcase',
  norrow: 'Norrow shop',
  shadcn: 'shadcn/ui',
  pretext: 'Pretext text layout',
  padded: 'Padded showcase (10 MB app.hbc)',
  stale: STALE_ROWS.stale.title,
  'stale-hbc': STALE_ROWS['stale-hbc'].title,
};
/** The stale pairs (stale-fixture.ts, first-frame/build.ts --target mac). */
const STALE = ['stale', 'stale-hbc'];
const names = [...EXAMPLES, ...STALE];
/** The window's title bar is not the page: the analyzer's content area starts below it. */
const TOP = 0.05;

function hostArgs(example: string): string[] {
  return [
    '--open',
    example,
    '--rows',
    names.join(','),
    '--titles',
    names.map((n) => ROWS[n] ?? n).join('|'),
    ...(WARMUP_OFF ? ['--warmup', '0'] : []),
    ...(PAIRING_OFF ? ['--pairing', 'off'] : []),
  ];
}

/** One run: the list at rest, the recording, the click 600 ms in, 3 s of the screen. */
async function record(app: any, macHost: any, example: string, name: string, dir: string, i: number) {
  await macHost.relaunch(hostArgs(example));
  await new Promise((r) => setTimeout(r, 1000));
  await app.startRecording({ name });
  await new Promise((r) => setTimeout(r, 600));
  await macHost.open();
  await new Promise((r) => setTimeout(r, 3000));
  const [video] = await app.stopRecording();
  if (!('path' in video)) throw new Error('first-frame needs a local recording');
  const kept = join(dir, `run-${i + 1}.mp4`);
  copyFileSync(video.path, kept);
  return {
    run: i + 1,
    video: kept,
    ...analyzeFirstFrame(kept, { afterMs: 400, top: TOP, bottom: 0, tapShows: false }),
  };
}

for (const example of EXAMPLES) {
  test(`first frame on click: ${example} (macOS)`, { platforms: ['macos'] }, async ({ app, macHost }: any) => {
    const dir = join(OUT, 'macos', `${example}-cold${WARMUP_OFF ? '-no-warmup' : ''}`);
    mkdirSync(dir, { recursive: true });
    const runs = [];
    for (let i = 0; i < REPEAT; i++) runs.push(await record(app, macHost, example, `${example}-${i + 1}`, dir, i));
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify({ example, cache: 'cold', platform: 'macos', budgetMs: BUDGET_MS, runs }, null, 2),
    );
    const ms = runs
      .map((r) => r.tapToContentMs)
      .filter((v) => v !== null)
      .sort((a, b) => a - b);
    console.log(
      `macos ${example} cold: blank runs ${runs.filter((r) => r.blankFrames > 0).length}/${runs.length}, click->content ms p50 ${ms[Math.floor(ms.length / 2)]} max ${ms[ms.length - 1]}`,
    );
    for (const r of runs) {
      assert.ok(r.tapFrame >= 0, `run ${r.run}: the click changed nothing in ${r.video}`);
      assert.ok(r.contentFrame >= 0, `run ${r.run}: no content in ${r.video}`);
      assert.equal(r.blankFrames, 0, `run ${r.run}: ${r.blankFrames} blank frames (${r.video})`);
      assert.ok(
        r.tapToContentMs <= BUDGET_MS,
        `run ${r.run}: click -> content ${r.tapToContentMs} ms > ${BUDGET_MS} (${r.video})`,
      );
    }
  });
}

for (const pair of STALE) {
  test(
    `a snapshot of another app.hbc is never shown: ${pair} (macOS)`,
    { platforms: ['macos'] },
    async ({ app, macHost }: any) => {
      const reps = Number(process.env.FIRST_FRAME_REPEAT ?? 5);
      const dir = join(OUT, 'macos', PAIRING_OFF ? `${pair}-pairing-off` : pair);
      mkdirSync(dir, { recursive: true });
      const runs = [];
      for (let i = 0; i < reps; i++) runs.push(await record(app, macHost, pair, `${pair}-${i + 1}`, dir, i));
      writeFileSync(
        join(dir, 'report.json'),
        JSON.stringify({ platform: 'macos', pair, pairing: PAIRING_OFF ? 'off' : 'on', runs }, null, 2),
      );
      console.log(
        `macos ${pair}, pairing ${PAIRING_OFF ? 'off' : 'on'}: runs with another screen first ${runs.filter((r) => r.jumpFrames > 0).length}/${runs.length} [${runs.map((r) => r.jumpFrames).join(' ')}]`,
      );
      if (PAIRING_OFF) return;
      for (const r of runs) {
        assert.ok(r.contentFrame >= 0, `run ${r.run}: no screen in ${r.video}`);
        assert.equal(
          r.jumpFrames,
          0,
          `run ${r.run}: ${r.jumpFrames} frames of another screen before the app's own (${r.video})`,
        );
      }
    },
  );
}
