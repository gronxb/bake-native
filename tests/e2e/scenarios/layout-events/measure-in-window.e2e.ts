import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

function parseRect(text: string | null, prefix: string): [number, number, number, number] {
  const m = new RegExp(`^${prefix} (-?[\\d.]+),(-?[\\d.]+),(-?[\\d.]+),(-?[\\d.]+)$`).exec((text ?? '').trim());
  expect(m, `${prefix} reading: ${text}`).not.toBeNull();
  return [Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4])];
}

async function readRect(screen: Screen, testId: string, prefix: string) {
  const text = await screen.getByTestId(testId).textContent();
  return parseRect(text, prefix);
}

test(
  'measureInWindow reports fresh window coordinates on mount, includes transforms and scroll, aligns with Modal within 0.5px, and returns zeros when detached',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');

    // 1. Mount-effect freshness: View, Text, and Pressable refs measure committed layout immediately.
    await expect(screen.getByTestId('miw-mount-view')).toBeVisible();
    const mountView = await readRect(screen, 'miw-mount-view', 'MountView');
    const mountText = await readRect(screen, 'miw-mount-text', 'MountText');
    const mountPress = await readRect(screen, 'miw-mount-press', 'MountPress');
    const plain = await readRect(screen, 'miw-plain-reading', 'PlainRect');

    expect(mountView[0], 'View x in window').toBeGreaterThanOrEqual(20);
    expect(mountView[1], 'View y in window').toBeGreaterThan(0);
    expect(mountView[2], 'View width').toBeCloseTo(92, 0);
    expect(mountView[3], 'View height').toBeCloseTo(26, 0);

    expect(mountText[0], 'Text x in window').toBeGreaterThanOrEqual(20);
    expect(mountText[1], 'Text y in window').toBeGreaterThan(0);
    expect(mountText[2], 'Text width').toBeGreaterThan(0);
    expect(mountText[3], 'Text height').toBeGreaterThan(0);

    // 2. Transform inclusion: target is 80px sibling + 12px gap + 18px translateX, and +12px translateY.
    expect(mountPress[0] - plain[0], 'transformed delta x').toBeCloseTo(80 + 12 + 18, 0);
    expect(mountPress[1] - plain[1], 'transformed delta y').toBeCloseTo(12, 0);
    expect(mountPress[2], 'Pressable width').toBeCloseTo(112, 0);
    expect(mountPress[3], 'Pressable height').toBeCloseTo(32, 0);

    // 3. Scroll offset inclusion: scrolling down 30px shifts the item's window y up by ~30px.
    const beforeScroll = await readRect(screen, 'miw-scroll-reading', 'ScrollItem');
    await screen.getByRole('button', 'Scroll and remeasure').tap();
    await expect(screen.getByTestId('miw-scroll-reading')).not.toHaveText(
      `ScrollItem ${beforeScroll.map((v) => v.toFixed(2)).join(',')}`,
    );
    const afterScroll = await readRect(screen, 'miw-scroll-reading', 'ScrollItem');
    expect(beforeScroll[1] - afterScroll[1], 'scroll y delta').toBeCloseTo(30, 0);

    // 4. Main test: placing a box inside <Modal> at the measured (x, y, width, height) covers the target within 0.5px.
    const target = screen.getByTestId('miw-target');
    const targetBox = await target.boundingBox();
    await target.tap();
    const cover = screen.getByTestId('miw-cover');
    await expect(cover).toBeVisible();
    const coverBox = await cover.boundingBox();
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(
        Math.abs(coverBox[key] - targetBox[key]),
        `Modal cover ${key} aligns with target within 0.5px`,
      ).toBeLessThanOrEqual(0.5);
    }

    // 5. Measuring inside <Modal> returns the same window coordinates (no ancestor offset or double root offset).
    const modalMeasured = await readRect(screen, 'miw-modal-reading', 'ModalCover');
    for (const [i, name] of ['x', 'y', 'width', 'height'].entries()) {
      expect(Math.abs(modalMeasured[i] - mountPress[i]), `Modal measureInWindow ${name}`).toBeLessThanOrEqual(0.5);
    }
    await screen.getByRole('button', 'Close overlay').tap();
    await expect(cover).toBeHidden();

    // 6. Unmounted / detached ref invokes callback(0, 0, 0, 0).
    await screen.getByRole('button', 'Unmount and measure').tap();
    await expect(screen.getByTestId('miw-detached-reading')).toHaveText('Detached 0.00,0.00,0.00,0.00');
  },
);
