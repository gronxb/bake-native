import { cssBox, cssScale } from '../../support/css-box.ts';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { meanCenterRgb, solidPngDataUri } from '../../support/scheme-auth.ts';

// The frame the host paints before JavaScript runs: a launch that holds hydration never starts
// Hermes, so what it shows is the baked frame with the launch's parameters bound into it. What the
// same launches show once JavaScript has run is under scenarios/scheme-auth/.
const heldFirstFrame = only(
  ['ios', 'android'],
  'holds Hermes hydration to show the frame the host paints before JavaScript runs',
);

test(
  'switches groups reactively via setScreenGroup and opens the persisted group on frame 0 without JS on next launch',
  { tags: scenarioTags('scheme-auth'), ...heldFirstFrame },
  async ({ app, device, platform, screen }: Fixtures) => {
    // 1) Default cold launch opens `/login` (group: guest).
    await openScenario({ app, device, platform }, 'scheme-auth');
    // A previous demo or interrupted test may have left this fixture signed in.
    const signOut = screen.getByRole('button', 'Sign Out');
    await signOut.or(screen.getByRole('button', 'Sign In')).first().waitFor();
    if (await signOut.isVisible()) {
      await signOut.tap();
      await expect(screen.getByText('route: /login').first()).toBeVisible();
      await openScenario({ app, device, platform }, 'scheme-auth');
    }
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();
    await expect(screen.getByText('route: /login').first()).toBeVisible();

    // 2) Tapping Sign In calls setScreenGroup('auth'): re-renders immediately into `/main` AND persists 'auth'.
    await screen.getByRole('button', 'Sign In').tap();
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();

    // 3) Next cold launch (NO explicit screen!) with Hermes held off opens `frames/main.baked` on frame 0 without JS!
    await openScenario({ app, device, platform }, 'scheme-auth', { holdHydration: true });
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();
    await expect(screen.getByText('Sign in to BakeNative')).toBeHidden();

    // 4) Full hydrated cold launch in `auth` group adopts `/main`, then Sign Out resets to `guest`.
    await openScenario({ app, device, platform }, 'scheme-auth');
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await signOut.tap();
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();

    // 5) Deep linking `/main` while signed out (`guest`) is blocked by group isolation -> 404 on frame 0 without JS!
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/main',
    });
    await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
    await expect(screen.getByText('route: not-found').first()).toBeVisible();
  },
);

test(
  'supports /thread/$id path params + search split, bake: false dynamic launch, and terminal 404 without JS',
  { tags: scenarioTags('scheme-auth'), ...heldFirstFrame },
  async ({ app, device, platform, screen }: Fixtures) => {
    // 1) Dynamic path `/thread/42` + query `tab=files` renders on frame 0 without JS (params & search separated!).
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/thread/42',
      screenParams: { tab: 'files' },
    });
    await expect(screen.getByText('route: /thread/$id').first()).toBeVisible();
    await expect(screen.getByText('Thread #42').first()).toBeVisible();
    await expect(screen.getByText('tab: files').first()).toBeVisible();

    // 2) Unknown path -> terminal `frames/__notFound.baked` on frame 0 without JS.
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/does-not-exist',
    });
    await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
    await expect(screen.getByText('route: not-found').first()).toBeVisible();

    // 3) `/live` route opts out with `bake: false` -> boots Hermes directly and handles live React state.
    await openScenario({ app, device, platform }, 'scheme-auth', { screen: '/live' });
    await expect(screen.getByText('Live dynamic screen').first()).toBeVisible();
    await expect(screen.getByText('route: /live').first()).toBeVisible();
    await expect(screen.getByText('count: 0').first()).toBeVisible();
    await screen.getByText('Increment').first().tap();
    await expect(screen.getByText('count: 1').first()).toBeVisible();
  },
);

test(
  'dynamically renders first-screen image and text from structured params without JS',
  { tags: scenarioTags('scheme-auth'), ...heldFirstFrame },
  async ({ app, device, platform, screen }: Fixtures) => {
    const crimsonPng = solidPngDataUri(220, 38, 38);
    const emeraldPng = solidPngDataUri(22, 163, 74);
    const amberPng = solidPngDataUri(234, 88, 12);

    const heroLocator = () => screen.getByRole('image', 'Photo hero').first();

    // 1) Launch #1 with Hermes held off (`holdHydration: true`): crimson image + title on frame 0 without JS.
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/photo',
      screenParams: {
        title: 'Crimson Sunset',
        caption: 'First frame without JS',
        imageUrl: crimsonPng,
      },
    });

    await expect(screen.getByText('route: /photo').first()).toBeVisible();
    await expect(screen.getByText('Crimson Sunset').first()).toBeVisible();
    await expect(screen.getByText('First frame without JS').first()).toBeVisible();

    const hero1 = heroLocator();
    const box1 = cssBox((await hero1.boundingBox())!, await cssScale(platform, device));
    expect(box1.width).toBeGreaterThan(100);
    expect(box1.height).toBeGreaterThan(100);
    const [r1, g1, b1] = meanCenterRgb(await hero1.screenshot('photo-frame0-crimson'));
    expect(r1).toBeGreaterThan(170);
    expect(r1 - g1).toBeGreaterThan(90);
    expect(r1 - b1).toBeGreaterThan(90);

    // 2) Launch #2 with different structured params and Hermes still held off: image swaps to emerald without JS.
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/photo',
      screenParams: {
        title: 'Emerald Forest',
        caption: 'Swapped image without JS',
        imageUrl: emeraldPng,
      },
    });

    await expect(screen.getByText('route: /photo').first()).toBeVisible();
    await expect(screen.getByText('Emerald Forest').first()).toBeVisible();
    await expect(screen.getByText('Swapped image without JS').first()).toBeVisible();
    await expect(screen.getByText('Crimson Sunset')).toBeHidden();

    const hero2 = heroLocator();
    const [r2, g2, b2] = meanCenterRgb(await hero2.screenshot('photo-frame0-emerald'));
    expect(g2).toBeGreaterThan(120);
    expect(g2 - r2).toBeGreaterThan(70);
    expect(g2 - b2).toBeGreaterThan(40);

    // 3) Launch #3 with full hydration enabled: Hermes adopts the frame-0 param-bound image.
    await openScenario({ app, device, platform }, 'scheme-auth', {
      screen: '/photo',
      screenParams: {
        title: 'Kyoto Sunset',
        caption: 'Adopted with zero flicker',
        imageUrl: amberPng,
      },
    });

    await expect(screen.getByText('route: /photo').first()).toBeVisible();
    await expect(screen.getByText('Kyoto Sunset').first()).toBeVisible();
    await expect(screen.getByText('Adopted with zero flicker').first()).toBeVisible();

    const hero3 = heroLocator();
    const [r3, g3, b3] = meanCenterRgb(await hero3.screenshot('photo-hydrated-amber'));
    expect(r3).toBeGreaterThan(180);
    expect(g3).toBeGreaterThan(50);
    expect(r3 - b3).toBeGreaterThan(120);
  },
);

test(
  'renders the first screen of an OS deep link from its path and query without JS',
  {
    tags: scenarioTags('scheme-auth'),
    ...only(
      ['android'],
      'opens a bakebrownfield:// link as a VIEW intent, which the Android Uri parser of the Brownfield host splits into path and query',
    ),
  },
  async ({ device, screen }: Fixtures) => {
    // The link holds hydration itself (`holdHydration=manual`), so both screens are frame 0.
    const open = (link: string) => device!.openLink(link, { app: BUNDLES.androidBrownfield });

    // 1) `/photo` with its title, caption and image in the query.
    await open(
      `bakebrownfield://screen/react/scheme-auth/photo` +
        `?title=${encodeURIComponent('Deep Link Sunset')}` +
        `&caption=${encodeURIComponent('Parsed via Android Uri without JS')}` +
        `&holdHydration=manual` +
        `&imageUrl=${encodeURIComponent(solidPngDataUri(220, 38, 38))}`,
    );
    await expect(screen.getByText('route: /photo').first()).toBeVisible();
    await expect(screen.getByText('Deep Link Sunset').first()).toBeVisible();
    await expect(screen.getByText('Parsed via Android Uri without JS').first()).toBeVisible();

    const hero = screen.getByRole('image', 'Photo hero').first();
    const [r, g, b] = meanCenterRgb(await hero.screenshot('photo-deeplink-crimson'));
    expect(r).toBeGreaterThan(170);
    expect(r - g).toBeGreaterThan(90);
    expect(r - b).toBeGreaterThan(90);

    // 2) The multi-segment path `/thread/99` with `tab=files` in the query.
    await open('bakebrownfield://screen/react/scheme-auth/thread/99?tab=files&holdHydration=manual');
    await expect(screen.getByText('route: /thread/$id').first()).toBeVisible();
    await expect(screen.getByText('Thread #99').first()).toBeVisible();
    await expect(screen.getByText('tab: files').first()).toBeVisible();
  },
);
