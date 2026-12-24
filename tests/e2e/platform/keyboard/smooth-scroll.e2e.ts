import { expectKeyboardWindow } from '../../support/keyboard/frame.ts';
import { recordKeyboard } from '../../support/keyboard/record.ts';
import { execFileSync } from 'node:child_process';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { openingProblem, tooFewFrames } from '../../support/keyboard/motion.ts';
import { describePace, notMeasured } from '../../support/keyboard/pace.ts';
import { cropRawFrames, FRAME_WIDTH, labelCrop, type LabelCrop, labelPositions } from '../../support/keyboard/track.ts';
import { osMajor } from '../../support/os-version.ts';
import { only } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';

// Track the label immediately above the textbox. Unlike the placeholder and border,
// its pixels do not change when focus arrives. Use the original video frames, including
// repeated positions, so a single jump cannot turn into interpolated samples.
function videoCrops(path: string, { x, y, width, height }: LabelCrop) {
  return execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      path,
      '-vf',
      `setpts=N/TB,scale=${FRAME_WIDTH}:-2,format=gray,crop=${width}:${height}:${x}:${y}`,
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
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
        raw,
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
      const distance = Math.round((travel * FRAME_WIDTH) / width);
      expect(distance).toBeGreaterThan(20);
      const crop = labelCrop(label!, width, travel);
      const samples = labelPositions(raw ? cropRawFrames(raw.frames, crop) : videoCrops(path, crop), crop);
      const pace = raw && describePace(samples, raw.times);
      console.log(id, { start, end, label, width, distance }, JSON.stringify(samples), pace ?? '');
      // Android 9 and 10 tell only the keyboard's final height, so BakeNative moves the page itself, and the
      // first frame of that curve is more than half of the way. Its limit is the curve's own largest step.
      if (platform === 'android' && (await osMajor(device!.unstable_raw)) <= 10) {
        expect(samples, 'field label visible').not.toContain(null);
        const seen = samples as number[];
        // First whether the recording can judge the movement at all: with too few frames each step looks too large.
        const problem =
          (raw && notMeasured(seen, raw.times)) ??
          openingProblem(seen, distance, scale) ??
          (raw && tooFewFrames(seen, distance, scale));
        // The pace tells a page that jumped from a device that copied too few frames.
        expect(problem && [problem, pace].filter(Boolean).join('; ')).toBeNull();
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
