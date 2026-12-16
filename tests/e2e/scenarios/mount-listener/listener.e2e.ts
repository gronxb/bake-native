import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// A ref listener added in a mount effect (tests/mount-listener/react):
// `ref.current.addEventListener('click', ...)` in a `useEffect` with no dependencies, the way
// React DOM code adds one. React runs the first render's mount effects in the same JS entry as
// the render: on a native host that is before the core's first commit and, in the Brownfield app,
// before the baked first screen is adopted. The runtime used to refuse the call there
// (E_NO_LAYOUT, "not available before the first commit"); the error unmounted the React root and
// the screen went blank. A tap also never reached a click listener added with addEventListener:
// only a JSX onClick made the view clickable and got the core's click.
//
// Each launch checks that the screen keeps its content (the title, the button, the count at 0)
// and that a tap on the button reaches the listener (the count goes to 1). The button has no
// onClick: only the ref listener counts. The screen opens twice: on iOS and Android fresh (the
// baked first screen) and then relaunched (the on-device frame cache); the web is React DOM in
// Chromium, the reference, where the second open is a reload.

test(
  'a listener a mount effect adds with addEventListener counts taps on a first launch and on a relaunch',
  { tags: scenarioTags('mount-listener-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    for (const when of ['first launch (the baked first screen)', 'relaunch (the frame cache)']) {
      await openScenario({ app, device, platform }, 'mount-listener-react');
      await expect(screen.getByText('Mount listener').first(), `${when}: the screen keeps its title`).toBeVisible();
      await expect(screen.getByText('Ref listener taps: 0'), `${when}: the count is drawn`).toBeVisible();
      await screen.getByRole('button', 'Count a tap').tap();
      await expect(
        screen.getByText('Ref listener taps: 1'),
        `${when}: the mount effect's listener counts the tap`,
      ).toBeVisible();
    }
  },
);
