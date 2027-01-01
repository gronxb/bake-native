// A phone is compared with Chromium for touch, a desktop with Chromium for a mouse. The comparison runs as it is,
// with the pool and Chromium. Made up are the app, the device and the screen: a picture in one color.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, test, vi } from 'vitest';
import type { NativePlatform } from './geometry.ts';

const page = vi.hoisted(() => ({ example: '', webPath: '', screen: 'test/main-pointer' }));
vi.mock('../../scenarios.ts', () => ({ SCENARIOS: { page }, openScenario: async () => {} }));
vi.mock('e2e', async () => ({
  expect: (await import('vitest')).expect,
  test: { extend: () => {}, step: (_: string, body: () => Promise<void>) => body() },
}));
const { checkVisualParity } = await import('./runner.ts');
const { ChromiumParityPool, REPO_ROOT } = await import('./chromium-pool.ts');

const SIZE = { width: 402, height: 874 };
const pool = new ChromiumParityPool();
// The page below is no example with sources to build it from.
pool.ensureWebBuild = async () => ({ commit: '', sources: '', output: '' });
let dir: string;

beforeAll(() => {
  const out = join(REPO_ROOT, 'tests/e2e/.out');
  mkdirSync(out, { recursive: true });
  dir = mkdtempSync(join(out, 'main-pointer-'));
  page.example = relative(REPO_ROOT, dir).replaceAll('\\', '/');
  page.webPath = `/${page.example}/index.html`;
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><style>body { margin: 0; background: blue } @media (pointer: coarse) and (hover: none) { body { background: red } }</style>' +
      '<body><div id="root"><div id="bar" style="height: 10px"></div></div></body>',
  );
});
afterAll(async () => {
  await pool.close();
  rmSync(dir, { recursive: true, force: true });
});

const bar = () => ({ boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 10 }) });

/** Compares the page with a screen of `platform` that is `color` all over. */
async function compare(platform: NativePlatform, color: number[]) {
  const shot = join(dir, `${platform}-${color.join('-')}`, 'shot.png');
  mkdirSync(dirname(shot), { recursive: true });
  const png = new PNG(SIZE);
  for (let i = 0; i < png.data.length; i += 4) png.data.set([...color, 255], i);
  writeFileSync(shot, PNG.sync.write(png));
  const fixtures = {
    app: { screenshot: async () => shot },
    device: { setAppearance: async () => {}, viewport: async () => SIZE },
    platform,
    screen: {},
    parityPool: pool,
  };
  const spec = {
    id: 'page',
    waitReady: async () => {},
    topLandmark: { locate: bar, webSelector: '#bar' },
    scaleProbe: { locate: bar, metric: 'width', expectedCss: 100 },
  };
  return checkVisualParity(
    fixtures as unknown as Parameters<typeof checkVisualParity>[0],
    spec as unknown as Parameters<typeof checkVisualParity>[1],
  );
}

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];

test.each<[NativePlatform, number[], number[]]>([
  ['ios', RED, BLUE],
  ['android', RED, BLUE],
  ['macos', BLUE, RED],
  ['windows', BLUE, RED],
])('%s is compared with the page for its main pointer', async (platform, same, other) => {
  assert.equal((await compare(platform, same)).ok, true);
  await assert.rejects(compare(platform, other));
});
