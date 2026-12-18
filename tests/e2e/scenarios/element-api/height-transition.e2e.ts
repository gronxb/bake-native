import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

const tags = scenarioTags('element-api-react');

async function box(screen: Screen, testid: string, unit: number) {
  const b = await screen.getByTestId(testid).boundingBox();
  return { x: b.x / unit, y: b.y / unit, width: b.width / unit, height: b.height / unit };
}

test(
  'CSS height transition animates smoothly through intermediate heights, shifts siblings, and fires transitionend',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'element-api-react');
    await expect(screen.getByTestId('open-dialog')).toBeVisible();

    await screen.getByRole('button', 'Height transition').tap();
    const toggle = screen.getByRole('button', 'Toggle height');
    await expect(toggle).toBeVisible();
    await expect(screen.getByTestId('height-sibling')).toHaveText('idle');

    // Derive CSS px scale from the 160px-wide panel so physical-pixel targets (Android) normalize cleanly.
    const rawPanel = await screen.getByTestId('height-panel').boundingBox();
    const unit = rawPanel.width / 160;

    const beforePanel = await box(screen, 'height-panel', unit);
    const beforeSibling = await box(screen, 'height-sibling', unit);
    expect(Math.abs(beforePanel.height - 40), `initial height should be ~40px, got ${beforePanel.height}`).toBeLessThan(
      2.5,
    );

    await toggle.tap();

    // In-app requestAnimationFrame sampling records intermediate heights strictly between 44px and
    // 156px without depending on host IPC round-trip latency; onTransitionEnd confirms propertyName.
    await expect(screen.getByTestId('height-sibling')).toHaveText('ended:height:expanded:mid=yes');

    const afterPanel = await box(screen, 'height-panel', unit);
    const afterSibling = await box(screen, 'height-sibling', unit);
    expect(Math.abs(afterPanel.height - 160), `final height should be ~160px, got ${afterPanel.height}`).toBeLessThan(
      2.5,
    );
    const siblingDelta = afterSibling.y - beforeSibling.y;
    expect(Math.abs(siblingDelta - 120), `sibling below must shift down by ~120px (got ${siblingDelta})`).toBeLessThan(
      3.5,
    );
  },
);
