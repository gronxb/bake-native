import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios';

// tests/modal-dialog/react (e2e.scenarios.config.ts):
//  - showModal() presents a true full-viewport modal (:modal matches width: 100vw; height: 100dvh)
//  - close('done') closes the modal and exposes returnValue
//  - cancel event with preventDefault() keeps the modal open on close requests
//  - <dialog open> stays a content-sized sheet, distinct from showModal()

const FRAME_RE = /(\d+)x(\d+)@(-?\d+),(-?\d+)/;

type Frame = { width: number; height: number; x: number; y: number };

async function open(f: Fixtures) {
  await openScenario(f, 'modal-dialog');
}

function parseFrame(text: string | null | undefined): Frame {
  const m = FRAME_RE.exec(text ?? '');
  expect(m, `expected WxH@X,Y frame string, got: ${text}`).not.toBeNull();
  return {
    width: Number(m![1]),
    height: Number(m![2]),
    x: Number(m![3]),
    y: Number(m![4]),
  };
}

async function readFullFrame(screen: Fixtures['screen']): Promise<Frame> {
  await screen.getByRole('button', 'Measure full').tap();
  const locator = screen.getByTestId('full-rect').first();
  await expect(locator).toBeVisible();
  const text = await locator.textContent();
  return parseFrame(text);
}

async function readSheetFrame(screen: Fixtures['screen']): Promise<Frame> {
  await screen.getByRole('button', 'Measure sheet').tap();
  const locator = screen.getByTestId('sheet-rect').first();
  await expect(locator).toBeVisible();
  const text = await locator.textContent();
  return parseFrame(text);
}

test(
  'showModal() covers the full viewport and close() records returnValue',
  { tags: scenarioTags('modal-dialog'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await expect(
      platform === 'ios' ? screen.getByText('Modal dialog').last() : screen.getByRole('heading', 'Modal dialog'),
    ).toBeVisible();
    await expect(screen.getByText('modal status: closed')).toBeVisible();
    await expect(screen.getByText('modal return: none')).toBeVisible();

    await screen.getByRole('button', 'Open full modal').tap();
    await expect(screen.getByText('Full modal open')).toBeVisible();

    const frame = await readFullFrame(screen);
    expect(Math.abs(frame.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(frame.y)).toBeLessThanOrEqual(2);
    if (platform === 'web') {
      expect(Math.abs(frame.width - 402)).toBeLessThanOrEqual(2);
      expect(Math.abs(frame.height - 874)).toBeLessThanOrEqual(2);
    } else {
      expect(frame.width).toBeGreaterThanOrEqual(300);
      expect(frame.height).toBeGreaterThanOrEqual(600);
    }

    await screen.getByRole('button', 'Close full').tap();
    await expect(screen.getByText('Full modal open')).toBeHidden();
    await expect(screen.getByText('modal status: closed')).toBeVisible();
    await expect(screen.getByText('modal return: done')).toBeVisible();
  },
);

test(
  'cancel preventDefault() keeps modal open on close request, then closes cleanly',
  { tags: scenarioTags('modal-dialog'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await screen.getByRole('button', 'Block cancel: off').tap();
    await expect(screen.getByRole('button', 'Block cancel: on')).toBeVisible();

    await screen.getByRole('button', 'Open full modal').tap();
    await expect(screen.getByText('Full modal open')).toBeVisible();

    // Send a close request while cancel is blocked.
    if (platform === 'android') {
      await device.back();
    } else if (platform === 'web') {
      await screen.getByText('Full modal open').first().press('Escape');
    } else {
      await screen.getByRole('button', 'Request close').tap();
    }

    await expect(screen.getByTestId('modal-cancels')).toHaveText('modal cancels: 1');
    await expect(screen.getByText('Full modal open')).toBeVisible();

    // Unblock cancel inside the modal and request close again -> closes cleanly with returnValue.
    await screen.getByRole('button', 'Modal block cancel: on').tap();
    await expect(screen.getByRole('button', 'Modal block cancel: off')).toBeVisible();
    await screen.getByRole('button', 'Request close').tap();

    await expect(screen.getByText('Full modal open')).toBeHidden();
    await expect(screen.getByText('modal status: closed')).toBeVisible();
    await expect(screen.getByText('modal return: requested')).toBeVisible();
  },
);

test(
  '<dialog open> remains a content-sized sheet distinct from showModal()',
  { tags: scenarioTags('modal-dialog'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });

    // Measure full modal height first as reference.
    await screen.getByRole('button', 'Open full modal').tap();
    await expect(screen.getByText('Full modal open')).toBeVisible();
    const fullFrame = await readFullFrame(screen);
    await screen.getByRole('button', 'Close full').tap();
    await expect(screen.getByText('modal status: closed')).toBeVisible();

    // Open <dialog open> sheet and verify it stays content-sized.
    await screen.getByRole('button', 'Open sheet').tap();
    await expect(screen.getByText('Sheet dialog open')).toBeVisible();
    const sheetFrame = await readSheetFrame(screen);
    expect(sheetFrame.height).toBeGreaterThan(0);
    expect(sheetFrame.height).toBeLessThan(fullFrame.height - 40);

    await screen.getByRole('button', 'Close sheet').tap();
    await expect(screen.getByText('Sheet dialog open')).toBeHidden();
    await expect(screen.getByText('sheet status: closed')).toBeVisible();
  },
);

test(
  'a full modal accepts keyboard input on each open and dismisses the keyboard on close',
  { tags: [...scenarioTags('modal-dialog'), 'input'], platforms: ['web', 'ios', 'android'], timeout: 150000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const trigger = screen.getByRole('button', 'Open full modal');
    const note = screen.getByRole('textbox', 'Modal note');
    const close = screen.getByRole('button', 'Close full');
    await expect(trigger).toBeVisible();
    const initial = await trigger.boundingBox();
    for (const value of ['First', 'Second']) {
      await trigger.tap();
      await expect(note).toBeVisible();
      if (value === 'Second') await expect(note).toHaveValue('First');
      await note.tap();
      if (platform !== 'web') await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(true);
      await note.fill(value);
      await expect(note).toHaveValue(value);
      // Tapping the real close button with the IME still up also checks it isn't covered.
      await close.tap();
      await expect(note).toBeHidden();
      if (platform !== 'web') await expect.poll(() => device!.isKeyboardShown(), { timeout: 15000 }).toBe(false);
      await expect(screen.getByText('Saved note: ' + value)).toBeVisible();
      expect(await trigger.boundingBox()).toEqual(initial);
    }
  },
);

test(
  "Android's back reaches a React Native Modal's onRequestClose until the app hides it",
  { tags: scenarioTags('modal-dialog'), platforms: ['android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await screen.getByRole('button', 'Open RN modal').tap();
    await expect(screen.getByText('RN modal open')).toBeVisible();

    // The first request is kept open by the app: the modal stays, and back does not leave the screen.
    await device!.back();
    await expect(screen.getByTestId('rn-requests')).toHaveText('rn modal requests: 1');
    await expect(screen.getByText('RN modal open')).toBeVisible();

    // The second request hides it.
    await device!.back();
    await expect(screen.getByText('RN modal open')).not.toBeVisible();
    await expect(screen.getByText('rn modal requests: 2')).toBeVisible();
  },
);
