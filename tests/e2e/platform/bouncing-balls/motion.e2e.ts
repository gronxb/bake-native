import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// examples/bouncing-balls/react: the frame loop moves every ball, and changing the count keeps the
// balls that were already there (React reuses their nodes: no remount).
test(
  'React moves the displayed balls and keeps the original balls when the count changes',
  {
    tags: scenarioTags('bouncing-balls-react'),
    ...only(['web'], "reads each ball's computed transform and its DOM node: a ball has no accessible identity"),
  },
  async ({ app, device, platform, screen, browser }: Fixtures) => {
    await openScenario({ app, device, platform }, 'bouncing-balls-react');
    const count = screen.getByTestId('ball-count');
    await expect(count).toHaveText('100');

    const motion = await browser!.evaluate(async () => {
      const pose = () => Array.from(document.querySelectorAll('.ball'), (ball) => getComputedStyle(ball).transform);
      const first = pose();
      const moved = new Set<number>();
      const deadline = performance.now() + 1000;
      while (moved.size < first.length && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        pose().forEach((value, index) => {
          if (value !== first[index]) moved.add(index);
        });
      }
      document.querySelector('.ball')?.setAttribute('data-original-ball', '');
      return { count: first.length, moved: moved.size };
    });
    expect(motion).toEqual({ count: 100, moved: 100 });

    await screen.getByRole('button', '+100').tap();
    await expect(count).toHaveText('200');
    expect(await browser!.evaluate(() => document.querySelectorAll('.ball').length)).toBe(200);
    await screen.getByRole('button', '−100').tap();
    await expect(count).toHaveText('100');
    expect(
      await browser!.evaluate(() => ({
        count: document.querySelectorAll('.ball').length,
        original: document.querySelector('.ball')?.hasAttribute('data-original-ball'),
      })),
    ).toEqual({ count: 100, original: true });
  },
);
