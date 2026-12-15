import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Input OTP: a code typed into its field fills the slots and
// the status reads it. The host's accessibility value of the field is checked on every desktop host
// in react-shadcn/gallery.headless.test.ts.
test(
  'Input OTP takes a typed code and the status reads it',
  {
    tags: scenarioTags('react-shadcn'),
    timeout: 180000,
    ...only(
      ['ios', 'android', 'web', 'windows'],
      "macOS: AppKit tells a client's handle to the host's accessibility elements (NSObject, no unique id) by their place among their siblings, so the slot text that a fill puts before the field takes over the engine's handle and the fill reads back the slot",
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Input OTP');
    const input = screen.getByRole('textbox', 'One-time password');
    await input.fill('123');
    await expect(screen.getByText('Entered 123').first()).toBeVisible({ timeout: 15000 });
    await input.fill('123456');
    await expect(screen.getByText('Entered 123456').first()).toBeVisible({ timeout: 15000 });
  },
);
