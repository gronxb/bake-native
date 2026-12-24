import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// PROBE, not for main: how long after a native back does the tab bar take a tap? Each round goes
// back, waits `delay` ms, taps "Notes" once, and taps again 2 s later if that did nothing.
// `uikit` is a plain UIKit app (uikit-back-probe/build.sh builds it first): a tap that UIKit itself
// ignores is no fault of ours. That app also says whether UIKit took the tab during the transition.
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

for (const id of ['uikit', 'router', 'router-react'] as const) {
  test(
    `${id} probe: a tab tapped after a native back`,
    {
      tags: scenarioTags(id === 'uikit' ? 'router' : id),
      timeout: 180000,
      ...only(['ios'], 'a probe of the UIKit back transition'),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      if (id === 'uikit') {
        await device!.installApp('platform/router/uikit-back-probe/build/BackProbe.app');
        await device!.openApp('dev.probe.back', { relaunch: true });
      } else {
        await openScenario({ app, device, platform }, id, { clearScreen: true });
        await screen.getByText('Browse tabs').tap();
      }
      const open = screen.getByRole('button', 'Go About');
      await expect(open).toBeVisible();
      const centre = async (name: string) => {
        const box = (await screen.getByRole('tab', { name, exact: true }).boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const [notes, places] = [await centre('Notes'), await centre('Places')];
      const read = screen.getByText('Read note');
      const lost: string[] = [];
      for (const delay of [0, 0, 0, 250, 500, 1000, 2000]) {
        await open.tap();
        await expect(screen.getByRole('button', 'Back to places')).toBeVisible();
        await screen.getByRole('navigation').getByRole('button').tap();
        const back = Date.now();
        await pause(delay);
        const tapped = Date.now() - back;
        await screen.tapAt(notes);
        await pause(2000);
        const first = await read.isVisible();
        if (!first) await screen.tapAt(notes);
        await expect(read, 'the second tap, 2 s later').toBeVisible();
        const during =
          id === 'uikit' && (await screen.getByText('tab taken during back').isVisible())
            ? ', during the transition'
            : '';
        const line = `${tapped} ms after back: first tap ${first ? 'works' : 'LOST, the second works'}${during}`;
        console.log(`${id}: ${line}`);
        if (!first) lost.push(line);
        await screen.tapAt(places);
        await expect(open).toBeVisible();
      }
      expect(lost, 'no tap is lost').toEqual([]);
    },
  );
}
