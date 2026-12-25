import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// An `onLayout` that changes its own box on every call: the app goes on (#924). The box is told about once per
// frame, as a browser does with `ResizeObserver`. A hang shows as a button that does not answer.

for (const id of ['layout-loop', 'layout-loop-react'] as const)
  test(
    `${id}: frames and presses go on while onLayout never settles`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await screen.getByRole('button', 'Start').tap();
      const read = async () => {
        const text = await screen.getByText(/^\d+ calls in \d+ frames$/).textContent();
        const [, calls, frames] = /(\d+) calls in (\d+) frames/.exec(text!)!.map(Number);
        return { calls, frames };
      };
      await screen.getByRole('button', 'Tap').tap();
      await expect(screen.getByTestId('taps')).toHaveText('Taps 1');
      const first = await read();
      await screen.getByRole('button', 'Tap').tap();
      await expect(screen.getByTestId('taps')).toHaveText('Taps 2');
      const second = await read();
      const frames = second.frames - first.frames;
      const calls = second.calls - first.calls;
      expect(frames).toBeGreaterThan(1);
      expect(calls, 'the box still changes').toBeGreaterThan(1);
      // One more, as a tap may fall between a call and its frame.
      expect(calls).toBeLessThanOrEqual(frames + 1);
    },
  );
