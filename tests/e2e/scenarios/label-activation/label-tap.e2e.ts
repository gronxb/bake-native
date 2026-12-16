import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isMobile } from '../../support/platform.ts';

// tests/label-activation: a press on a <label>'s text activates its control, as in Chromium (HTML
// label activation): a switch written as a button inside its label, a checkbox the label names
// with `for`, and a radio inside its label. On native targets the press once did nothing: the
// core used a label only for its control's accessible name, so neither `for` nor a control inside
// the label helped.

test(
  'a press on a label activates its control',
  { tags: scenarioTags('label-activation') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'label-activation');
    // The label's text, not its control. On iOS, Android and the desktop the control has the same
    // accessible name (and text), so the static text is found by its kind in the tree.
    const label = (name: string) =>
      isMobile(platform)
        ? device!.locator(`role=text label="${name}"`)
        : isDesktop(platform)
          ? screen.getByRole('text', name)
          : screen.getByText(name, { exact: true });
    await expect(screen.getByText('Airplane mode off')).toBeVisible();
    await label('Airplane Mode').tap();
    await expect(screen.getByText('Airplane mode on')).toBeVisible();

    await expect(screen.getByText('Terms not accepted')).toBeVisible();
    await label('Accept terms').tap();
    await expect(screen.getByText('Terms accepted')).toBeVisible();

    await expect(screen.getByText('Density: comfortable')).toBeVisible();
    await label('Compact').tap();
    await expect(screen.getByText('Density: compact')).toBeVisible();
  },
);
