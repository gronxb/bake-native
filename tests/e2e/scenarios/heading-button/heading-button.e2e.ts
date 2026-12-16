import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/heading-button: a button inside a heading (an accordion's trigger in an <h3>) is a button
// that assistive technology finds by its role and presses, as in Chromium. On iOS the heading was
// one static text element that took in the button, so VoiceOver and XCUITest saw no button.

test(
  'a button inside a heading is a button that takes a press',
  { tags: scenarioTags('heading-button') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'heading-button');
    const trigger = screen.getByRole('button', 'What is your return policy?');
    const answer = screen.getByText('Returns are free within 30 days.');
    await expect(trigger).toBeVisible();
    await expect(answer).toBeHidden();
    await trigger.tap();
    await expect(answer).toBeVisible();
  },
);
