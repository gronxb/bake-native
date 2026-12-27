// MEASURING ONLY, never merge: the edge swipe on a page with a bar and on one without, at once and at rest.
// It judges nothing. Each swipe is one line of `.e2e/swipe-compare.jsonl`; a red case does not end the run.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

const APP = 'com.bakenative.examples.brownfield';
const NOTE = ['Write a note', 'Tried to leave 0 times', 'Close note'] as const;
const SKETCH = ['Open the sketch', 'Sketch without a bar', 'Close sketch'] as const;
const ORDER = [
  { id: 4, page: NOTE, rest: true },
  { id: 3, page: SKETCH, rest: true },
  { id: 1, page: NOTE, rest: false },
  { id: 2, page: SKETCH, rest: false },
];

test(
  'swipe compare',
  { tags: scenarioTags('screen-stack'), timeout: 420000, ...only(['ios'], 'only UIKit has this swipe') },
  async ({ app, device, platform, screen }: Fixtures) => {
    const { command, interactions } = device!.unstable_raw.client;
    const say = (line: object) => appendFileSync('.e2e/swipe-compare.jsonl', `${JSON.stringify(line)}\n`);
    const udid = process.env.E2E_IOS_DEVICE!;
    const setting = (domain: string, key: string) =>
      execFileSync('xcrun', ['simctl', 'spawn', udid, 'defaults', 'read', domain, key], { encoding: 'utf8' }).trim();
    const values = () =>
      [
        setting('com.apple.keyboard.preferences', 'AutomaticMinimizationEnabled'),
        setting('com.apple.uikitservices.userInterfaceStyleMode', 'UserInterfaceStyleMode'),
      ].join(' ');
    mkdirSync('.e2e', { recursive: true });
    await openScenario({ app, device, platform }, 'screen-stack');
    const before = values();
    // No touch goes on while a system alert is up, another app is in front, or a value changed.
    const safe = async (when: string) => {
      const alert = (await command.alert({ action: 'get' })) as { status?: string };
      const front = await command.appState();
      const now = values();
      const ok =
        alert.status === 'none' &&
        front.platform === 'ios' &&
        front.appBundleId === APP &&
        // Without an answer of the runner there is no state. Then the reads of the page below have to do.
        (front.state ?? 'runningForeground') === 'runningForeground' &&
        now === before;
      say({
        [ok ? 'safe' : 'stop']: when,
        state: front.platform === 'ios' ? front.state : undefined,
        ...(!ok && { alert, front, before, now }),
      });
      expect(ok, `STOP ${when}`).toBe(true);
    };
    await safe('start');
    await screen.getByText('Notes', { exact: true }).tap();
    const below = screen.getByTestId('bn-screen-0');
    let closed = 0;
    for (const round of [1, 2, 3]) {
      for (const { id, page, rest } of ORDER) {
        const [button, shows, close] = page;
        const open = screen.getByText(button, { exact: true });
        const opened = screen.getByText(shows, { exact: true });
        await expect(open).toBeVisible();
        await expect(opened).toBeHidden();
        const tapStart = Date.now();
        await open.tap();
        const tapEnd = Date.now();
        await expect(opened).toBeVisible();
        if (rest) await expect(below, 'SETUP: the page is at rest').toBeHidden();
        const belowBefore = await below.count();
        const swipeStart = Date.now();
        const sent = await interactions.gesture({ kind: 'swipe', preset: 'right-edge' });
        const swipeEnd = Date.now();
        let back = true;
        try {
          await expect(opened).toBeHidden({ timeout: 5000 });
        } catch {
          back = false;
        }
        const stays = await opened.count();
        say({ round, id, back, stays, belowBefore, tapStart, tapEnd, swipeStart, swipeEnd, sent });
        if (!back) await screen.getByText(close, { exact: true }).tap();
        closed += 1;
        await expect(screen.getByText(`Notes closed ${closed}`, { exact: true }), 'SETUP: closed once').toBeVisible();
        await safe(`after round ${round}, case ${id}`);
      }
    }
    say({ done: true });
  },
);
