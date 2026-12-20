import { cssBox, cssScale } from '../../support/css-box.ts';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { meanCenterRgb, solidPngDataUri } from '../../support/scheme-auth.ts';

// What each launch of the scheme-auth app shows once JavaScript has run: the screen of the saved
// group, of an explicit path, or the 404 screen. The frame the host paints before that (Hermes
// held off) is under platform/scheme-auth/. `clearScreen` starts a launch in the guest group.

const options = { tags: scenarioTags('scheme-auth') };

test(
  'Sign In switches to the auth group at once and Sign Out returns to the guest group',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true });
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();
    await expect(screen.getByText('route: /login').first()).toBeVisible();

    // setScreenGroup('auth') re-renders into the group's default screen without a launch.
    await screen.getByRole('button', 'Sign In').tap();
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();
    await expect(screen.getByText('Sign in to BakeNative')).toBeHidden();

    await screen.getByRole('button', 'Sign Out').tap();
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();
    await expect(screen.getByText('route: /login').first()).toBeVisible();
    await expect(screen.getByText('Welcome back')).toBeHidden();
  },
);

test(
  'the next launch opens the default screen of the group that was saved',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true });
    await screen.getByRole('button', 'Sign In').tap();
    await expect(screen.getByText('route: /main').first()).toBeVisible();

    // No explicit screen: the saved group decides.
    await openScenario({ app, device, platform }, 'scheme-auth');
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();
    await expect(screen.getByText('Sign in to BakeNative')).toBeHidden();

    await screen.getByRole('button', 'Sign Out').tap();
    await expect(screen.getByText('route: /login').first()).toBeVisible();
    await openScenario({ app, device, platform }, 'scheme-auth');
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();
    await expect(screen.getByText('route: /login').first()).toBeVisible();
  },
);

test(
  'a guest who opens /main gets the 404 screen, and a signed-in user gets /main',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    // `/main` belongs to the auth group: the guest group cannot open it.
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true, screen: '/main' });
    await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
    await expect(screen.getByText('route: not-found').first()).toBeVisible();
    await expect(screen.getByText('Welcome back')).toBeHidden();

    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true });
    await screen.getByRole('button', 'Sign In').tap();
    await expect(screen.getByText('route: /main').first()).toBeVisible();
    await openScenario({ app, device, platform }, 'scheme-auth', { screen: '/main' });
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();

    // Leave the guest group behind for whoever opens the app next.
    await screen.getByRole('button', 'Sign Out').tap();
    await expect(screen.getByText('route: /login').first()).toBeVisible();
  },
);

test(
  '/thread/$id takes its id from the path and its tab from the query',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'scheme-auth', {
      clearScreen: true,
      screen: '/thread/42',
      screenParams: { tab: 'files' },
    });
    await expect(screen.getByText('route: /thread/$id').first()).toBeVisible();
    await expect(screen.getByText('Thread #42').first()).toBeVisible();
    await expect(screen.getByText('tab: files').first()).toBeVisible();
    await expect(screen.getByText('params.id=42 · search.tab=files').first()).toBeVisible();

    // Without a query the route's default search applies.
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true, screen: '/thread/7' });
    await expect(screen.getByText('Thread #7').first()).toBeVisible();
    await expect(screen.getByText('tab: messages').first()).toBeVisible();
  },
);

test('an unknown path opens the 404 screen', options, async ({ app, device, platform, screen }: Fixtures) => {
  await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true, screen: '/does-not-exist' });
  await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
  await expect(screen.getByText('route: not-found').first()).toBeVisible();
  await expect(screen.getByText('Sign in to BakeNative')).toBeHidden();
});

test(
  '/live starts without a baked frame and keeps live state',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true, screen: '/live' });
    await expect(screen.getByText('Live dynamic screen').first()).toBeVisible();
    await expect(screen.getByText('route: /live').first()).toBeVisible();
    await expect(screen.getByText('count: 0').first()).toBeVisible();
    await screen.getByText('Increment').first().tap();
    await expect(screen.getByText('count: 1').first()).toBeVisible();
  },
);

test(
  '/photo shows the title, caption and image of its launch parameters',
  options,
  async ({ app, device, platform, screen }: Fixtures) => {
    const hero = () => screen.getByRole('image', 'Photo hero').first();

    await openScenario({ app, device, platform }, 'scheme-auth', {
      clearScreen: true,
      screen: '/photo',
      screenParams: {
        title: 'Crimson Sunset',
        caption: 'Bound from the launch parameters',
        imageUrl: solidPngDataUri(220, 38, 38),
      },
    });
    await expect(screen.getByText('route: /photo').first()).toBeVisible();
    await expect(screen.getByText('Crimson Sunset').first()).toBeVisible();
    await expect(screen.getByText('Bound from the launch parameters').first()).toBeVisible();
    const box = cssBox((await hero().boundingBox())!, await cssScale(platform, device));
    expect(box.width).toBeGreaterThan(100);
    expect(box.height).toBeGreaterThan(100);
    const [r1, g1, b1] = meanCenterRgb(await hero().screenshot('photo-crimson'));
    expect(r1).toBeGreaterThan(170);
    expect(r1 - g1).toBeGreaterThan(90);
    expect(r1 - b1).toBeGreaterThan(90);

    // Another launch, other parameters: nothing of the first one is left.
    await openScenario({ app, device, platform }, 'scheme-auth', {
      clearScreen: true,
      screen: '/photo',
      screenParams: {
        title: 'Emerald Forest',
        caption: 'Swapped by the next launch',
        imageUrl: solidPngDataUri(22, 163, 74),
      },
    });
    await expect(screen.getByText('Emerald Forest').first()).toBeVisible();
    await expect(screen.getByText('Swapped by the next launch').first()).toBeVisible();
    await expect(screen.getByText('Crimson Sunset')).toBeHidden();
    const [r2, g2, b2] = meanCenterRgb(await hero().screenshot('photo-emerald'));
    expect(g2).toBeGreaterThan(120);
    expect(g2 - r2).toBeGreaterThan(70);
    expect(g2 - b2).toBeGreaterThan(40);

    // Without parameters the route's default search applies.
    await openScenario({ app, device, platform }, 'scheme-auth', { clearScreen: true, screen: '/photo' });
    await expect(screen.getByText('Featured Photo').first()).toBeVisible();
    await expect(screen.getByText('Emerald Forest')).toBeHidden();
  },
);
