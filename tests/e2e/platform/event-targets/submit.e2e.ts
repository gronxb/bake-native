import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// A native `submit` is a text field's commit (Return) when it has no onChange: there is no such
// event on a field on the web, so the web build of tests/event-current-target/react has no
// "Commit" field. The other events of the app are scenarios/event-targets.

test(
  'submit: a native field is currentTarget while its onSubmit runs',
  {
    tags: scenarioTags('event-targets-react'),
    ...only(
      ['ios', 'android', 'macos', 'windows'],
      'a native text field commits with a submit event; the web has no such event, and its build has no Commit field',
    ),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'event-targets-react');
    await expect(screen.getByText(/^submit -$/)).toBeVisible();
    await screen.getByTestId('commit').fill('sent');
    await screen.getByTestId('commit').press('Enter');
    // Android's soft keyboard stays up after the commit, over the checks below the fields.
    if (platform === 'android') await device!.dismissKeyboard();
    await expect(screen.getByText(/^submit ok$/)).toBeVisible();
  },
);
