import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { iosAccessibility } from '../../support/ios-accessibility.ts';
import { only } from '../../support/platform.ts';

// Android AccessibilityNodeInfo exposes only a boolean isHeading. @e2e-dev/mobile
// reports no levels in device trees. BakeA11yLogicTest.kt checks headingLevel -> isHeading.
test(
  'Shipping is a level 1 heading',
  {
    tags: scenarioTags('heading-button'),
    ...only(['web', 'macos', 'windows', 'ios'], 'Android AccessibilityNodeInfo has no numeric heading level'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'heading-button');
    if (platform === 'ios') {
      await expect(device!.locator('role=text label="Shipping"')).toBeVisible();
      const nodes = await iosAccessibility(device!);
      const headings = nodes.filter(
        (n) => n.kind === 'element' && n.label === 'Shipping' && n.traits.includes('header'),
      );
      expect(headings.map((n) => n.level)).toEqual([1]);
    } else {
      await expect(screen.getByRole('heading', 'Shipping', { level: 1 })).toBeVisible();
    }
  },
);
