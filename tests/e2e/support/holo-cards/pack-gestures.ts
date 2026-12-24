import { expect, type Screen } from 'e2e';
import { isMobile } from '../platform.ts';
import { atRest } from '../at-rest.ts';

/** Tears the seal and pulls the first card free with the pointer: two drags across the sealed pack. */
export async function openPack(screen: Screen) {
  const stage = await screen.getByTestId('pack-stage').boundingBox();
  if (!stage) throw new Error('The sealed pack needs a visible stage');
  const center = stage.x + stage.width / 2;
  const seam = stage.y + stage.height * 0.17;
  const middle = stage.y + stage.height * 0.5;
  const edge = stage.height * 0.21;
  await screen.swipe({ from: { x: center - edge, y: seam }, to: { x: center + edge, y: seam }, duration: 650 });
  await screen.getByRole('button', 'Draw cards').waitFor();
  await screen.swipe({ from: { x: center, y: middle }, to: { x: center, y: seam }, duration: 650 });
  await screen.getByRole('button', 'Flip ↻').waitFor();
}

// Every drag is the platform's own pointer: a finger on a phone, a mouse drag in a browser and in a
// desktop window. The standalone app and Brownfield both start on the same sealed pack.
export async function exercisePack(screen: Screen, platform: string) {
  const seal = screen.getByRole('button', 'Tear seal');
  const draw = screen.getByRole('button', 'Draw cards');
  await expect(seal).toBeVisible();
  const credit = screen.getByText('https://github.com/simeydotme');
  await expect(credit).toBeVisible();
  const stage = await screen.getByTestId('pack-stage').boundingBox();
  if (!stage) throw new Error('The sealed pack needs a visible stage');
  const center = stage.x + stage.width / 2;
  const seam = stage.y + stage.height * 0.17;
  const middle = stage.y + stage.height * 0.5;
  const edge = stage.height * 0.21;

  await screen.swipe({ from: { x: center - edge, y: middle }, to: { x: center + edge, y: middle }, duration: 520 });
  await expect(seal).toBeVisible();
  await screen.swipe({ from: { x: center - edge, y: seam }, to: { x: center + edge, y: seam }, duration: 650 });
  await expect(draw).toBeVisible();

  await screen.swipe({
    from: { x: center, y: middle },
    to: { x: center, y: middle - stage.height * 0.04 },
    duration: 320,
  });
  await expect(draw).toBeVisible();
  await screen.swipe({ from: { x: center, y: middle }, to: { x: center, y: seam }, duration: 650 });
  const flip = screen.getByRole('button', 'Flip ↻');
  await expect(flip).toBeVisible();

  const before = await flip.boundingBox();
  await screen.swipe({ from: { x: center, y: middle }, to: { x: center, y: seam }, duration: 570 });
  const after = await flip.boundingBox();
  if (!before || !after) throw new Error('The flip button must stay visible during the card drag');
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);

  await flip.tap();
  await expect(screen.getByText(/^Front(?: · \d+%)?$/)).toBeVisible();
  // The card's own name, not the HUD's "Back" text: a host's navigation bar may have a Back button.
  const cardBack = screen.getByRole('image', 'Card back');
  const across = stage.height * 0.25;
  const quickCenterDrag = { from: { x: center, y: middle }, to: { x: center + across, y: middle }, duration: 110 };
  await screen.swipe(quickCenterDrag);
  await expect(screen.getByText('Tilt')).toBeVisible();
  await expect(screen.getByText(/^Front(?: · \d+%)?$/)).toBeVisible();

  await screen.swipe({
    from: { x: center + across, y: middle },
    to: { x: center - across, y: middle },
    duration: 220,
  });
  await expect(cardBack).toBeVisible();
  await screen.swipe(quickCenterDrag);
  await expect(screen.getByText('Tilt')).toBeVisible();
  await expect(cardBack).toBeVisible();
  await screen.swipe({
    from: { x: center - across, y: middle },
    to: { x: center + across, y: middle },
    duration: 220,
  });
  await expect(screen.getByText(/^Front(?: · \d+%)?$/)).toBeVisible();
  const cardStage = screen.getByTestId('card-stage');
  const normal = await cardStage.boundingBox();
  // A tap on the middle of the card, by its point: the card passes its pointer events to the stage
  // under it, so on one platform the card hides the stage and on another the stage takes the press.
  await screen.tapAt({ x: center, y: middle });
  // The old tap recognizer deferred its layout change until the double-tap window expired.
  await new Promise((resolve) => setTimeout(resolve, 450));
  const afterTap = await cardStage.boundingBox();
  if (!normal || !afterTap) throw new Error('The card stage must stay visible after a tap');
  expect(Math.abs(afterTap.height - normal.height)).toBeLessThanOrEqual(1);
  // Below the card the page scrolls: under a finger on a phone, with the wheel elsewhere.
  const inspiration = screen.getByText('Holo effects inspired by Simon Goellner');
  if (isMobile(platform)) {
    await screen.swipe({
      from: { x: center, y: before.y + before.height / 2 },
      to: { x: center, y: middle },
      duration: 380,
    });
    await atRest(inspiration);
  } else {
    await screen.scrollUntilVisible(inspiration, { direction: 'down' });
  }
  await expect(inspiration).toBeVisible();
  await screen.getByRole('button', 'New pack ↺').tap();
  await expect(seal).toBeVisible();
}
