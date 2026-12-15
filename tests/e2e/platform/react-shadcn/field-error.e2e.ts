import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isDesktop, isWeb, only } from '../../support/platform.ts';
import { openComponent } from '../../support/react-shadcn/gallery.ts';

// examples/react-shadcn, the gallery's Field page: a submit with a username that is too short marks
// the field invalid and ties its error to it, for assistive technology and not only for the eye
// (the visible error is in scenarios/react-shadcn/interactions.e2e.ts).
test(
  'an invalid username exposes its validation error to accessibility',
  {
    tags: [...scenarioTags('react-shadcn'), 'a11y'],
    ...only(
      ['web', 'ios', 'macos', 'windows'],
      'the Android host puts no description on a node yet, and the mobile engine reads none there (only its text, content-desc and label)',
    ),
    timeout: 120000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn');
    await openComponent(screen, platform, 'Field');
    const username = screen.getByRole('textbox', 'Username');
    await screen.getByRole('button', 'Submit').tap();
    // Each accessibility API carries the error its own way: aria-invalid and aria-errormessage in the
    // DOM; the field's description (AXHelp, UI Automation's HelpText) on the desktop; on iOS, where an
    // empty field speaks its value first, the error as that value.
    const error = 'Username must be at least 2 characters.';
    if (isWeb(platform)) {
      await expect(username).toHaveAttribute('aria-invalid', 'true');
      await expect(username).toHaveAttribute('aria-errormessage', 'form-username-error');
    } else if (isDesktop(platform)) {
      await expect(username).toHaveAttribute('hint', error);
    } else {
      await expect(username).toHaveValue(error);
    }
  },
);
