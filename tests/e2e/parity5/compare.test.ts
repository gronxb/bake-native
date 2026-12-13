import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { test } from 'vitest';
import { TEXT_AA, textAA } from './compare.ts';

function writeGrayPng(filePath: string, width: number, height: number, fill: (x: number, y: number) => number) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = fill(x, y);
      const i = (y * width + x) * 4;
      png.data[i] = v;
      png.data[i + 1] = v;
      png.data[i + 2] = v;
      png.data[i + 3] = 255;
    }
  }
  writeFileSync(filePath, PNG.sync.write(png));
}

test('textAA bgOff stays reflexive when backdrop-filter blur leaves a 2-level tail around glyphs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-compare-'));
  try {
    const w = 64;
    const h = 32;
    const noText = join(dir, 'notext.png');
    const web = join(dir, 'web.png');
    const faint = join(dir, 'faint.png');
    // No-text scrim background is solid 229.
    writeGrayPng(noText, w, h, () => 229);
    // Blurred text: outer border has a -2 Gaussian tail (227, below the |B-G|>2 ink threshold),
    // while inner glyph pixels are 180.
    const blurred = (x: number, y: number) => (x >= 16 && x < 48 && y >= 10 && y < 22 ? 180 : 227);
    writeGrayPng(web, w, h, blurred);
    // A genuinely lighter native glyph (195 instead of 180) must still fail inkRatio.
    writeGrayPng(faint, w, h, (x, y) => (x >= 16 && x < 48 && y >= 10 && y < 22 ? 195 : 227));

    const dump = {
      viewport: [w, h],
      scroll: [0, 0],
      nodes: [
        {
          path: '0',
          sel: 'p',
          role: 'text',
          rect: [0, 0, w, h],
          text: 'Weekly summary',
          color: '#0a0a0aff',
          background: '#00000000',
          smoothing: 'antialiased',
          overlays: ['#0000001a'],
        },
      ],
    };

    const same = textAA(web, web, noText, 1, dump, dump, TEXT_AA.ios);
    assert.equal(same.failures.length, 0);
    assert.equal(same.nodes[0].ok, true);
    assert.equal(same.nodes[0].inkRatio, 1);

    const diff = textAA(faint, web, noText, 1, dump, dump, TEXT_AA.ios);
    assert.equal(diff.nodes[0].ok, false);
    assert.ok(diff.nodes[0].why.some((msg: string) => msg.includes('ink ×')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
