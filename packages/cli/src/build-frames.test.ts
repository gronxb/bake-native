import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockHost } from '@bake-native/core/host';
import { onTestFinished, test } from 'vitest';
import { emitFrames, frameCss } from './build-frames.ts';

const APP_CSS = '.primary { background-color: #b64018; }';
const SCOPED_CSS = '.card[data-s-1] { padding: 4px; }';

function occurrences(haystack: string, needle: string) {
  return haystack.split(needle).length - 1;
}

// The layout preview registers the app's stylesheet as its keyed `app.css` sheet
// (host-runtime.js mountNative), so the mock host records it next to the scoped sheets.
function previewWithAppSheet() {
  const mockBn: any = createMockHost();
  mockBn.stylesheet(APP_CSS, 'app.css');
  mockBn.stylesheet(SCOPED_CSS, 'src/Card.tsrx');
  mockBn.insert(mockBn.root(), mockBn.create(0), null);
  return { mockBn, css: APP_CSS };
}

test('frameCss puts the app stylesheet first and once, then the sheets the render registered', () => {
  assert.equal(frameCss(APP_CSS, [APP_CSS, SCOPED_CSS]), `${APP_CSS}\n${SCOPED_CSS}`);
  assert.equal(frameCss(APP_CSS, [SCOPED_CSS]), `${APP_CSS}\n${SCOPED_CSS}`);
  assert.equal(frameCss('', [SCOPED_CSS]), SCOPED_CSS);
  assert.equal(frameCss(APP_CSS, []), APP_CSS);
  // The preview's copy is the text before font URLs are rewritten.
  const raw = "@font-face { font-family: A; src: url('./a.ttf'); }";
  const finished = "@font-face { font-family: A; src: url('fonts/a.ttf'); }";
  assert.equal(frameCss(finished, [raw, SCOPED_CSS], raw), `${finished}\n${SCOPED_CSS}`);
});

// A baked frame that repeats app.css after the host's keyed `app.css` sheet shadows every
// `bake dev` CSS-only update (hot update level 0): the stale copy wins the cascade.
test('a baked frame embeds app.css once, however the preview registered it', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const preview = previewWithAppSheet();
  const { files } = emitFrames(
    { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '0', hbcIdentity: 0n, bake: true, excluded: false },
    { preview, vp: [390, 844] } as any,
    { declaredScreens: null, fileFor: (n: string) => n, registeredHasNotFound: false } as any,
  );
  assert.ok(files['frame.baked']);
  const baked = readFileSync(join(outDir, 'frame.baked')).toString('latin1');
  assert.equal(occurrences(baked, APP_CSS), 1);
  assert.equal(occurrences(baked, SCOPED_CSS), 1);
});
