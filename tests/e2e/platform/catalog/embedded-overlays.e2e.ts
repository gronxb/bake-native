import { expect, test } from 'e2e';
import { type Fixtures, openScenario, type ScenarioId, scenarioTags } from '../../scenarios.ts';
import { cssBox, cssScale } from '../../support/css-box.ts';
import { only } from '../../support/platform.ts';

// The host gives the card 280x360 CSS px at an offset, between native views.
const CARD = { width: 280, height: 360 };
const near = (actual: number, expected: number, what: string) =>
  expect(Math.abs(actual - expected), `${what}: ${actual} is ${expected}`).toBeLessThanOrEqual(0.5);

const ids: ScenarioId[] = ['embedded-overlays', 'embedded-overlays-react'];
for (const id of ids) {
  test(
    `layers opened from an offset card stay in the card or cover the window (${id})`,
    { tags: scenarioTags(id), ...only(['ios', 'android'], 'embeds a card between the native views of a mobile host') },
    async ({ device, platform, screen }: Fixtures) => {
      await openScenario({ device, platform }, id);
      const scale = await cssScale(platform, device);
      const box = async (testId: string) => {
        const node = screen.getByTestId(testId);
        await expect(node).toBeVisible();
        return cssBox(await node.boundingBox(), scale);
      };
      const press = (name: string) => screen.getByRole('button', name).tap();
      // A touch at the button's centre, where the engine sees something above it: a UIButton's own
      // label, or an Overlay that lets touches through (as in offset-card.e2e.ts).
      const touch = async (name: string) => {
        const at = await screen.getByRole('button', name).boundingBox();
        await screen.tapAt({ x: at.x + at.width / 2, y: at.y + at.height / 2 });
      };
      const card = await box('card');
      near(card.width, CARD.width, 'card width');
      near(card.height, CARD.height, 'card height');
      expect(card.x).toBeGreaterThan(24);
      expect(card.y).toBeGreaterThan(100);

      // A fixed layer fills the card and leaves the native views around it alone.
      await press('Fixed layer');
      const fixed = await box('fixed-layer');
      for (const key of ['x', 'y', 'width', 'height'] as const) near(fixed[key], card[key], `fixed layer ${key}`);
      await touch('Scroll native host');
      const scrolled = await box('fixed-layer');
      expect(card.y - scrolled.y, 'a native button beside the card still works').toBeGreaterThan(40);
      await press('Close fixed layer');
      const home = await box('card');

      // An Overlay docked to the bottom ends with the card, not with the screen.
      await press('Docked overlay');
      const docked = await box('docked-overlay');
      near(docked.x, home.x, 'docked overlay x');
      near(docked.y + docked.height, home.y + home.height, 'docked overlay bottom');
      await press('Close docked overlay');

      // A Modal covers the window. Its panel proves the origin: Android reports the Modal itself only
      // from below the status bar that it draws behind.
      await press('Modal');
      const modal = await box('window-modal');
      near(modal.x, 0, 'modal x');
      expect(modal.width).toBeGreaterThan(home.x + CARD.width);
      expect(modal.height).toBeGreaterThan(home.y + CARD.height);
      const panel = await box('modal-panel');
      near(panel.x, 24, 'modal panel x');
      near(panel.y, 120, 'modal panel y');
      await press('Close Modal');

      // An Overlay above it shares its coordinates and leaves it in the window.
      await press('Overlay above Modal');
      const under = await box('window-modal');
      for (const key of ['x', 'y', 'width', 'height'] as const) near(under[key], modal[key], `modal below ${key}`);
      near((await box('overlay-aligned')).y, (await box('modal-panel')).y, 'overlay top');
      const bottom = await box('overlay-bottom');
      near(bottom.width, modal.width, 'overlay width');
      near(bottom.y + bottom.height, modal.y + modal.height, 'overlay bottom');
      await touch('Close Modal');
      await expect(screen.getByTestId('window-modal')).toBeHidden();

      // A sheet has the window's width, before, during and after a Modal opened from it.
      await press('Sheet');
      const sheet = await box('sheet-row');
      expect(sheet.width, 'sheet content is wider than the card').toBeGreaterThan(CARD.width);
      await press('Open Modal from sheet');
      near((await box('window-modal')).width, modal.width, 'modal over a sheet');
      await press('Close Modal');
      near((await box('sheet-row')).width, sheet.width, 'sheet after its Modal closed');
    },
  );
}
