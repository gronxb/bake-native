import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// A press held well past a tap still clicks when it lifts, as on the web. iOS once dropped it: its
// tap gesture failed a held press, so onPress and onClick never ran (BakePressTracker).
for (const renderer of ['octane', 'react'] as const) {
  const tabs = renderer === 'react' ? 'tabs-react' : 'tabs';
  test(
    `${renderer} a press held past a tap still runs its click`,
    {
      tags: scenarioTags(tabs),
      ...only(
        ['ios', 'android', 'web'],
        'holds a finger down past a tap: the desktop engines drive a mouse and have no long press',
      ),
    },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, tabs);
      const tab = (name: string) =>
        platform === 'android' ? screen.getByText(name, { exact: true }) : screen.getByRole('tab', name);
      await tab('Inbox').tap();
      await screen.getByRole('button', 'Mark one read').longPress({ duration: 1200 });
      await tab('Profile').tap();
      await expect(screen.getByText('2 unread in your inbox')).toBeVisible();
    },
  );
}
