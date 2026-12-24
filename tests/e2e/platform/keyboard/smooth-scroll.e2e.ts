import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { recordKeyboard } from '../../support/keyboard/record.ts';
import { execFileSync } from 'node:child_process';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { openingProblem } from '../../support/keyboard/motion.ts';
import { osMajor } from '../../support/os-version.ts';
import { only } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

type Box = { x: number; y: number; width: number; height: number };

// Track the label immediately above the textbox. Unlike the placeholder and border,
// its pixels do not change when focus arrives. Use the original video frames, including
// repeated positions, so a single jump cannot turn into interpolated samples.
function positions(path: string, label: Box, width: number, travel: number) {
  const scale = 400 / width;
  const x = Math.round(label.x * scale);
  const y = Math.round(label.y * scale);
  const h = Math.round(label.height * scale);
  const w = Math.min(90, Math.round(label.width * scale));
  const range = Math.round(travel * scale) + 4;
  const bytes = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      path,
      '-vf',
      `setpts=N/TB,scale=400:-2,format=gray,crop=${w}:${h + range + 4}:${x}:${y - range}`,
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const frame = w * (h + range + 4);
  const ink = Array.from({ length: w * h }, (_, i) => i).filter((i) => bytes[range * w + i] < 170);
  expect(ink.length).toBeGreaterThan(30);
  const samples = [];
  for (let offset = 0; offset < bytes.length; offset += frame) {
    let best = Infinity;
    let shift = 0;
    for (let row = 0; row <= range + 4; row++) {
      let error = 0;
      for (const i of ink) error += Math.abs(bytes[offset + row * w + i] - bytes[range * w + i]);
      if (error < best) {
        best = error;
        shift = range - row;
      }
    }
    samples.push(best / ink.length < 50 ? shift : null);
  }
  return samples;
}

for (const id of ['keyboard', 'keyboard-react'] as const) {
  test(
    `${id}: the focused field moves continuously as the keyboard opens`,
    {
      tags: scenarioTags(id),
      ...only(['ios', 'android'], 'soft keyboard motion'),
      timeout: 120000,
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      const postal = screen.getByRole('textbox', 'Postal code');
      await scrollPageUntilVisible(screen, true, postal);
      const start = await atRest(postal);
      const { width } = await device!.viewport();
      const label = await screen.getByText('Postal code', { exact: true }).first().boundingBox();
      const {
        path,
        result: end,
        scale,
      } = await recordKeyboard(device!, async () => {
        await postal.tap();
        // Read the keyboard only once this has failed: a snapshot could disturb the recorded frames.
        await expect(screen.getByRole('button', 'Done'))
          .toBeVisible()
          .catch(async (error) => {
            await expectKeyboardWindow(device!, 'Postal code tapped', { timeout: 0 });
            throw error;
          });
        return atRest(postal);
      });
      await expectKeyboardWindow(device!, 'Postal code tapped');
      const travel = start.y - end.y;
      const distance = Math.round((travel * 400) / width);
      expect(distance).toBeGreaterThan(20);
      const samples = positions(path, label!, width, travel);
      console.log(id, { start, end, label, width, distance }, JSON.stringify(samples));
      // Android 9 and 10 tell only the keyboard's final height, so BakeNative moves the page itself, and the
      // first frame of that curve is more than half of the way. Its limit is the curve's own largest step.
      if (platform === 'android' && (await osMajor(device!.unstable_raw)) <= 10) {
        expect(samples, 'field label visible').not.toContain(null);
        expect(openingProblem(samples as number[], distance, scale)).toBeNull();
        return;
      }
      expect(samples[0]).toBe(0);
      expect(Math.abs(samples.at(-1)! - distance)).toBeLessThanOrEqual(1);
      for (let i = 1; i < samples.length; i++) {
        expect(samples[i], 'field label visible').not.toBeNull();
        const step = samples[i]! - samples[i - 1]!;
        expect(step).toBeGreaterThanOrEqual(-1);
        expect(step).toBeLessThanOrEqual(distance / 2 + 1);
      }
    },
  );
}
