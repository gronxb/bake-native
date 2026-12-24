import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, isWeb } from '../../support/platform.ts';

// Where a click goes when the pointer moves between press and release (#820). With a mouse it is
// the nearest common ancestor of the two elements, at any distance: a move inside a button still
// clicks it, and a release on its neighbour clicks neither. A finger that moves as far makes no
// tap, so there every moved press leaves the log as it was. The log holds every click in order,
// so one button too many or too few fails on every target.

test(
  'a press that moves clicks its own button only',
  { tags: scenarioTags('dialog-clicks-react') },
  async ({ app, device, browser, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'dialog-clicks-react');
    const names: string[] = [];
    const expectLog = (name: string, clicked = true) => {
      if (clicked) names.push(name);
      return expect(screen.getByText(`Log: ${names.length ? names.join(', ') : 'empty'}`)).toBeVisible();
    };
    const button = (name: string) => screen.getByRole('button', name);
    type Place = readonly [name: string, across: number];
    const pointAt = async ([name, across]: Place) => {
      const box = await button(name).boundingBox();
      return { x: box.x + box.width * across, y: box.y + box.height / 2 };
    };
    const drag = async (...places: readonly [Place, Place]) => {
      const [from, to] = [await pointAt(places[0]), await pointAt(places[1])];
      if (!isWeb(platform)) return screen.swipe({ from, to, duration: 350 });
      await browser.mouse.move(from.x, from.y);
      await browser.mouse.down();
      await browser.mouse.move((from.x + to.x) / 2, to.y);
      await browser.mouse.move(to.x, to.y);
      await browser.mouse.up();
    };
    const mouse = !isMobile(platform);

    await button('Left').tap();
    await expectLog('left');
    await drag(['Left', 0.2], ['Left', 0.7]);
    await expectLog('left', mouse);
    await drag(['Left', 0.9], ['Right', 0.1]);
    await drag(['Right', 0.5], ['Left', 0.5]);
    // The tap after them shows that neither drag clicked a button.
    await button('Right').tap();
    await expectLog('right');

    // The same inside an open Modal. The log is on the page behind it, which assistive technology must not
    // reach, so it is read after the Modal closes: it then holds every click since, in order.
    await button('Delete file').tap();
    await expect(screen.getByText('Delete the file?')).toBeVisible();
    names.push('opened');
    await drag(['Plain button', 0.2], ['Plain button', 0.7]);
    if (mouse) names.push('plain');
    await drag(['Cancel', 0.5], ['Continue', 0.5]);
    await button('Plain button').tap();
    names.push('plain');
    await button('Cancel').tap();
    names.push('cancel');
    await expect(screen.getByText('Delete the file?')).toBeHidden();
    await expectLog('closed');
    await expect(screen.getByText('Behind pressed 0')).toBeVisible();
  },
);
