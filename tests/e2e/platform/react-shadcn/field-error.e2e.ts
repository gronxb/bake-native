import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isWeb, only } from '../../support/platform.ts';
import { openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Field page: a submit with a username that is too short marks
// the field invalid and ties its error to it, for assistive technology and not only for the eye
// (the visible error is in scenarios/react-shadcn/interactions.e2e.ts).
test(
  'an invalid username exposes its validation error to accessibility',
  {
    tags: [...scenarioTags('react-shadcn'), 'a11y'],
    ...only(
      ['web', 'ios'],
      "reads how the accessibility API carries a field's error: aria-invalid and aria-errormessage in the DOM, the error as the field's value in UIKit",
    ),
    timeout: 120000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Field');
    const username = screen.getByRole('textbox', 'Username');
    await screen.getByRole('button', 'Submit').tap();
    if (isWeb(platform)) {
      await expect(username).toHaveAttribute('aria-invalid', 'true');
      await expect(username).toHaveAttribute('aria-errormessage', 'form-username-error');
    } else {
      await expect(username).toHaveValue('Username must be at least 2 characters.');
    }
  },
);
