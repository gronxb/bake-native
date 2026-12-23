import type { Locator, Screen } from 'e2e';
import { expect, test, vi } from 'vitest';
import { heldProblem, hold } from './hold.ts';
import { PLATFORMS } from './platform.ts';

const line = (count: number, events: number, handlers: number) =>
  `held ${count}: events ${events} ms, handlers ${handlers} ms`;

/** A page that shows a press of `ms` after the press. */
function page(ms: number) {
  let text = 'held 0: none';
  const press = async () => {
    text = line(1, ms, ms);
  };
  const longPress = vi.fn(press);
  const swipe = vi.fn(press);
  const target = { longPress, boundingBox: async () => ({ x: 10, y: 20, width: 100, height: 40 }) };
  const screen = { swipe, getByTestId: () => ({ textContent: async () => text }) };
  return { longPress, swipe, target: target as unknown as Locator, screen: screen as unknown as Screen };
}

test.each(PLATFORMS)('%s holds the press longer than asked, by 50 ms and on Windows by 150 ms', async (platform) => {
  const { longPress, swipe, target, screen } = page(350);
  await hold(screen, platform, target, 300, 'octane, page opacity');
  const duration = platform === 'windows' ? 450 : 350;
  if (platform === 'macos' || platform === 'windows') {
    expect(swipe.mock.calls).toEqual([[{ from: { x: 60, y: 40 }, to: { x: 60, y: 40 }, duration }]]);
    expect(longPress).not.toHaveBeenCalled();
  } else {
    expect(longPress.mock.calls).toEqual([[{ duration }]]);
    expect(swipe).not.toHaveBeenCalled();
  }
});

test.each(PLATFORMS)('%s fails when the page was pressed for a shorter time', async (platform) => {
  const { target, screen } = page(12);
  await expect(hold(screen, platform, target, 300, 'octane, page opacity')).rejects.toThrow(
    'octane, page opacity: Asked for a press of 300 ms, but the page was pressed for 12 ms by its events and 12 ms by its handlers',
  );
});

test('a press as long as asked is a hold, one ms less by either clock is none', () => {
  expect(heldProblem('held 0: none', line(1, 300, 300), 300)).toBeUndefined();
  expect(heldProblem(line(4, 2, 2), line(5, 350, 341), 300)).toBeUndefined();
  expect(heldProblem('held 0: none', line(1, 299, 300), 300)).toMatch(/299 ms by its events and 300 ms/);
  expect(heldProblem('held 0: none', line(1, 300, 299), 300)).toMatch(/300 ms by its events and 299 ms/);
});

test('no press, two presses and a line without a time are no hold', () => {
  expect(heldProblem(line(3, 350, 350), line(3, 350, 350), 300)).toMatch(/heard no press-out/);
  expect(heldProblem(line(3, 350, 350), line(5, 350, 350), 300)).toMatch(/heard 2 press-outs/);
  expect(heldProblem('held 0: none', 'held 1: ', 300)).toMatch(/shows "held 1: "/);
});
