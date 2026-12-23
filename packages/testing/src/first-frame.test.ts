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
    const none = analyzeFirstFrame(video(dir, 20, 0));
    assert.equal(none.blankFrames, 0, JSON.stringify(none));
    assert.equal(none.tapFrame, 20);
    assert.equal(none.contentFrame, 20);
    assert.equal(none.tapToContentMs, 0);

    const white = analyzeFirstFrame(video(dir, 20, 6));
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

test.skipIf(!ffmpeg)('a small mark in the start area starts the clock, the same mark elsewhere does not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-first-frame-'));
  try {
    const file = join(dir, 'mark.mp4');
    // A still list, a mark of 24 x 20 pixels from frame 20, a new screen from frame 26.
    const list = `smptebars=s=720x1560:r=60:d=${26 / 60},drawbox=x=0:y=0:w=iw:h=160:color=white:t=fill`;
    const mark = "drawbox=x=150:y=60:w=24:h=20:color=black:t=fill:enable='gte(n,20)'";
    const graph = `${list},${mark}[a];testsrc2=s=720x1560:r=60:d=0.5[b];[a][b]concat=n=2:v=1[v]`;
    const encode = ['-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file];
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-filter_complex', graph, ...encode]);
    const at = (x) => analyzeFirstFrame(file, { startArea: { x, y: 0, width: 2 / 7, height: 0.1 } });
    assert.equal(at(1 / 7).tapFrame, 20);
    assert.equal(at(1 / 7).tapToContentMs, 100);
    assert.equal(at(4 / 7).tapFrame, 26);
    assert.equal(analyzeFirstFrame(file).tapFrame, 26);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
