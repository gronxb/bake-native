import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BAKED_FLAG_LIGHT_ONLY, createMockHost, decodeBaked } from '@bake-native/core/host';
import { onTestFinished, test } from 'vitest';
import { emitFrames, frameCss, framePlan, verifyFrames } from './build-frames.ts';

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

// A native build with `locales` bakes one first screen, in the first locale: the hosts render
// `locale()` as locales[0] (docs/design/first-screen-locales.md). Before, the check looked the
// frame up under manifest.frames["en"], which nothing writes, and every such build failed with
// "The manifest does not pair frame.baked with this bundle for en."
test('a native build with locales pairs its one frame.baked with the bundle', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const preview = previewWithAppSheet();
  const plan = framePlan({ preview, declaredScreens: null } as any, ['en', 'ko']);
  assert.deepEqual(plan.frameFiles, ['frame.baked']);
  const input = { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '7', hbcIdentity: 0n, bake: true, excluded: false };
  const { metadata } = emitFrames(input, { preview, vp: [390, 844] } as any, plan);
  const sha = createHash('sha256')
    .update(readFileSync(join(outDir, 'frame.baked')))
    .digest('hex');
  writeFileSync(
    join(outDir, 'manifest.json'),
    JSON.stringify({ ...metadata, locales: ['en', 'ko'], files: { 'frame.baked': sha } }),
  );
  verifyFrames(input, plan);
});

test('emitFrames refuses to bake frame.baked and emits a warning when an ErrorBoundary caught a render error', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-caught-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const preview = {
    ...previewWithAppSheet(),
    caughtErrors: [
      {
        message: 'missing initial context',
        stack: 'Error: missing initial context\n    at Widget (app.js:10:5)',
        boundary: 'AppErrorBoundary',
      },
    ],
  };
  const plan = framePlan({ preview, declaredScreens: null } as any, []);
  assert.deepEqual(plan.frameFiles, []);
  const res = emitFrames(
    { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '0', hbcIdentity: 0n, bake: false, excluded: false },
    { preview, vp: [390, 844] } as any,
    plan,
  );
  assert.equal(res.files['frame.baked'], undefined);
  assert.equal(res.metadata.frame, null);
  assert.ok(Array.isArray(res.warnings) && res.warnings.length === 1);
  assert.match(res.warnings[0], /AppErrorBoundary/);
  assert.match(res.warnings[0], /missing initial context/);
});

test('emitFrames skips only screens whose ErrorBoundary caught a render error in multi-screen apps', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-multi-caught-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const brokenHome = {
    ...previewWithAppSheet(),
    caughtErrors: [{ message: 'home crashed', stack: '', boundary: 'HomeBoundary' }],
  };
  const cleanAbout = { ...previewWithAppSheet(), caughtErrors: [] };
  const declaredScreens = {
    names: ['home', 'about'],
    defaultScreen: 'home',
    entries: [
      { name: 'home', default: true },
      { name: 'about', default: false },
    ],
    allHaveEntries: false,
  };
  const screenPreviews = new Map<string, any>([
    ['home', brokenHome],
    ['about', cleanAbout],
  ]);
  const previews = {
    preview: brokenHome,
    declaredScreens,
    screenPreviews,
    notFoundPreview: null,
    vp: [390, 844],
  } as any;
  const plan = framePlan(previews, []);
  assert.equal(plan.defaultScreenIsBaked, false);
  assert.deepEqual(plan.frameFiles, ['frames/about.baked']);
  const res = emitFrames(
    { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '0', hbcIdentity: 0n, bake: false, excluded: false },
    previews,
    plan,
  );
  assert.equal(res.files['frame.baked'], undefined);
  assert.equal(res.files['frames/home.baked'], undefined);
  assert.ok(res.files['frames/about.baked']);
  assert.equal(res.metadata.frame, null);
  assert.deepEqual(res.metadata.screens?.home, { baked: false });
  assert.equal((res.metadata.screens?.about as any)?.file, 'frames/about.baked');
  assert.ok(Array.isArray(res.warnings) && res.warnings.length === 1);
  assert.match(res.warnings[0], /home/);
  assert.match(res.warnings[0], /HomeBoundary/);
  assert.match(res.warnings[0], /home crashed/);
});

test('emitFrames still emits warning and report for single-screen unbaked preview with empty tree and caughtErrors', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-empty-caught-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const mockBn: any = createMockHost();
  const preview = {
    mockBn,
    css: '',
    caughtErrors: [{ message: 'root didCatch boom', stack: '', boundary: 'RootDidCatch' }],
  };
  const plan = framePlan({ preview, declaredScreens: null } as any, []);
  const res = emitFrames(
    { target: 'ios', outDir, appCss: '', hbcFnv: '0', hbcIdentity: 0n, bake: false, excluded: false },
    { preview, vp: [390, 844] } as any,
    plan,
  );
  assert.equal(res.files['frame.baked'], undefined);
  assert.equal(res.metadata.frame, null);
  assert.ok(res.report !== null);
  assert.match(res.report.log, /ErrorBoundary/);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /RootDidCatch/);
  assert.match(res.warnings[0], /root didCatch boom/);
});

test('emitFrames keeps bake: false screens as dynamic(bake:false) without caught-error warnings', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-optout-caught-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const optedOutPreview = {
    ...previewWithAppSheet(),
    caughtErrors: [{ message: 'should be ignored for bake:false', stack: '', boundary: 'OptOutBoundary' }],
  };
  const cleanAbout = { ...previewWithAppSheet(), caughtErrors: [] };
  const declaredScreens = {
    names: ['live', 'about'],
    defaultScreen: 'about',
    entries: [
      { name: 'live', default: false, bake: false },
      { name: 'about', default: true },
    ],
    allHaveEntries: false,
  };
  const screenPreviews = new Map<string, any>([
    ['live', optedOutPreview],
    ['about', cleanAbout],
  ]);
  const previews = {
    preview: cleanAbout,
    declaredScreens,
    screenPreviews,
    notFoundPreview: null,
    vp: [390, 844],
  } as any;
  const plan = framePlan(previews, []);
  const res = emitFrames(
    { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '0', hbcIdentity: 0n, bake: false, excluded: false },
    previews,
    plan,
  );
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.metadata.screens?.live, { baked: false });
  assert.match(res.report?.log ?? '', /live=dynamic\(bake:false\)/);
  assert.ok(res.files['frame.baked']);
});

test('a first render that read the color scheme makes a file for light mode, and the build says so', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'bake-frames-'));
  onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
  const emit = (preview: any) => {
    const previews = {
      preview,
      declaredScreens: null,
      screenPreviews: new Map(),
      notFoundPreview: null,
      vp: [390, 844],
    } as any;
    const res = emitFrames(
      { target: 'ios', outDir, appCss: APP_CSS, hbcFnv: '0', hbcIdentity: 0n, bake: true, excluded: false },
      previews,
      framePlan(previews, []),
    );
    return { notes: res.notes, flags: decodeBaked(readFileSync(join(outDir, 'frame.baked'))).header.flags };
  };
  const plain = emit(previewWithAppSheet());
  assert.equal(plain.flags, 0);
  assert.deepEqual(plain.notes, []);

  const preview = previewWithAppSheet();
  assert.equal(preview.mockBn.mediaMatches('(prefers-color-scheme: dark)'), false);
  const scheme = emit(preview);
  assert.equal(scheme.flags, BAKED_FLAG_LIGHT_ONLY);
  assert.equal(scheme.notes.length, 1);
  assert.match(scheme.notes[0], /^note: light mode only: frame\.baked\..*@media \(prefers-color-scheme: dark\)/);
});
