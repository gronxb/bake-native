import { readFileSync } from 'node:fs';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// A measurement for #810, on a test branch: what a <video> on iOS does when the app goes to the home
// screen and comes back. Each test prints one "video background" line before it judges anything.

const IN_BACKGROUND_MS = 3000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The share of pixels that differ between two pictures of the video, 0 to 1. */
function changedShare(before: string, after: string) {
  const [a, b] = [before, after].map((path) => PNG.sync.read(readFileSync(path)));
  if (a.width !== b.width || a.height !== b.height) throw new Error('The two pictures differ in size');
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if ([0, 1, 2].some((c) => Math.abs(a.data[i + c] - b.data[i + c]) > 12)) changed++;
  }
  return changed / (a.data.length / 4);
}

async function measure({ device, platform, screen }: Pick<Fixtures, 'device' | 'platform' | 'screen'>, paused: boolean) {
  const text = async (id: string) => (await screen.getByTestId(id).textContent()) ?? '';
  const seconds = async (id: string) => Number.parseFloat((await text(id)).replace(/^\D+/, ''));

  await openScenario({ device, platform }, 'video-react', { props: { src: 'asset' } });
  await expect(screen.getByTestId('info')).toContainText('12.0 s');
  await screen.getByTestId('play').tap();
  await expect.poll(() => seconds('time'), { timeout: 15000 }).toBeGreaterThan(1);
  if (paused) {
    await screen.getByTestId('pause').tap();
    await expect(screen.getByTestId('mark')).toContainText('pause at');
  }
  const before = await seconds(paused ? 'mark' : 'time');

  await device!.home();
  await sleep(IN_BACKGROUND_MS);
  await device!.openApp(BUNDLES.iosBrownfield);
  await expect(screen.getByTestId('toggle')).toBeVisible();

  const returned = await seconds('time');
  const first = await screen.getByTestId('video').screenshot('returned');
  await sleep(1000);
  const second = await screen.getByTestId('video').screenshot('one-second-later');
  const later = await seconds('time');
  const saysPlaying = (await text('toggle')).includes('Pause');
  const events = await text('events');

  // play() and pause() report where the player really is.
  await screen.getByTestId(paused ? 'play' : 'pause').tap();
  await expect(screen.getByTestId('mark')).toContainText(paused ? 'play at' : 'pause at');
  const result = {
    before,
    returned,
    later,
    player: await seconds('mark'),
    saysPlaying,
    pictureChanged: Number(changedShare(first, second).toFixed(3)),
    events,
  };
  console.log(`video background ${paused ? 'paused' : 'playing'} ${JSON.stringify(result)}`);
  return result;
}

const options = {
  tags: scenarioTags('video-react'),
  ...only(['ios'], 'sends the app to the home screen and reopens it (device.home, device.openApp)'),
  timeout: 120000,
};

test('a playing video goes on after the app was in the background', options, async ({ device, platform, screen }: Fixtures) => {
  const result = await measure({ device, platform, screen }, false);
  expect(result.saysPlaying).toBe(true);
  expect(result.later).toBeGreaterThan(result.returned);
  expect(result.pictureChanged).toBeGreaterThan(0);
  expect(result.player).toBeGreaterThan(result.before);
});

test('a paused video stays where it was after the app was in the background', options, async ({ device, platform, screen }: Fixtures) => {
  const result = await measure({ device, platform, screen }, true);
  expect(result.saysPlaying).toBe(false);
  expect(result.later).toBe(result.returned);
  expect(result.pictureChanged).toBe(0);
  expect(Math.abs(result.player - result.before)).toBeLessThan(0.1);
});
