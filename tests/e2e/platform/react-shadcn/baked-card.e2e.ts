import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// examples/react-shadcn in the Brownfield host: the settings card is in the first frame, drawn from
// the bundle's baked frame before Hermes starts, and hydration adopts it where it is.
test(
  'the settings card is on screen before Hermes starts and stays where it was once hydrated',
  {
    tags: scenarioTags('react-shadcn'),
    ...only(['ios'], 'holds Hermes hydration to read the baked first frame of the iOS host'),
    timeout: 90000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn', { holdHydration: true });
    const heading = screen.getByText('Notifications', { exact: true });
    const trigger = screen.getByText('Edit summary', { exact: true });
    await expect(heading).toBeVisible();
    await expect(trigger).toBeVisible();
    const baked = { heading: await heading.boundingBox(), trigger: await trigger.boundingBox() };
    await openScenario({ app, device, platform }, 'react-shadcn');
    // Hydrated: the trigger takes a press.
    await trigger.tap();
    const cancel = screen.getByRole('button', 'Cancel');
    await expect(cancel).toBeVisible();
    await cancel.tap();
    await expect(cancel).toBeHidden();
    expect({ heading: await heading.boundingBox(), trigger: await trigger.boundingBox() }).toEqual(baked);
  },
);
