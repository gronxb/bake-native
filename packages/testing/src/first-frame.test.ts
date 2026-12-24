// analyzeFirstFrame on synthetic recordings (ffmpeg lavfi): a list, then flat frames, then a
// different textured screen. Skipped without ffmpeg.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { analyzeFirstFrame } from './first-frame.ts';

let ffmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
} catch {
  ffmpeg = false;
}

/** 60 fps: `list` frames of bars, `highlight` frames of them with one row's band (a fifth of the
 *  height) drawn over, `blank` white frames, then 30 frames of a different picture. */
function video(dir, list, blank, color = 'white', highlight = 0) {
  const file = join(dir, `v-${list}-${blank}-${color}-${highlight}.mp4`);
  const bars = (d) => `smptebars=s=360x780:r=60:d=${d / 60}`;
  const parts = [
    bars(list),
    ...(highlight ? [`${bars(highlight)},drawbox=y=ih*0.5:w=iw:h=ih*0.2:color=white:t=fill`] : []),
    ...(blank ? [`color=c=${color}:s=360x780:r=60:d=${blank / 60}`] : []),
    'testsrc2=s=360x780:r=60:d=0.5',
  ];
  const inputs = parts.flatMap((p) => ['-f', 'lavfi', '-i', p]);
  const concat = `${parts.map((_, i) => `[${i}:v]`).join('')}concat=n=${parts.length}:v=1:a=0[v]`;
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    ...inputs,
    '-filter_complex',
    concat,
    '-map',
    '[v]',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '10',
    file,
  ]);
  return file;
}

test.skipIf(!ffmpeg)('tap -> content with and without blank frames', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-first-frame-'));
  try {
    const none = analyzeFirstFrame(video(dir, 20, 0), { tapShows: false });
    assert.equal(none.blankFrames, 0, JSON.stringify(none));
    assert.equal(none.tapFrame, 20);
    assert.equal(none.contentFrame, 20);
    assert.equal(none.tapToContentMs, 0);

    const white = analyzeFirstFrame(video(dir, 20, 6), { tapShows: false });
    assert.equal(white.tapFrame, 20, JSON.stringify(white));
    assert.equal(white.blankFrames, 6);
    assert.ok(
      white.blankLevels.every((l) => l >= 235),
      JSON.stringify(white),
    );
    assert.equal(white.contentFrame, 26);
    assert.equal(white.tapToContentMs, 100);

    // A flat dark screen (the page's background before its content) is blank too.
    const dark = analyzeFirstFrame(video(dir, 20, 3, 'black'));
    assert.equal(dark.blankFrames, 3, JSON.stringify(dark));

    // The tapped row's highlight (a band of the list, over `content` of the area on a short
    // screen) is the tap, not the new screen: no frame of "another screen" before the content.
    const row = analyzeFirstFrame(video(dir, 20, 2, 'black', 4));
    assert.equal(row.tapFrame, 20, JSON.stringify(row));
    assert.equal(row.blankFrames, 2, JSON.stringify(row));
    assert.equal(row.contentFrame, 26, JSON.stringify(row));
    assert.equal(row.jumpFrames, 0, JSON.stringify(row));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
