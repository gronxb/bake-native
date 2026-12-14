import { readFileSync } from 'node:fs';
import { createAdb } from '@bake-native/testing/adb';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../scenarios';

/** Build a tiny valid solid-color PNG data URI so pixel assertions work identically across Web, iOS, and Android. */
function solidPngDataUri(r: number, g: number, b: number): string {
  const png = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return `data:image/png;base64,${PNG.sync.write(png).toString('base64')}`;
}

/** Mean RGB of the central 60% of a PNG screenshot (ignoring rounded borders / shadows). */
function meanCenterRgb(pngPath: string): [number, number, number] {
  const png = PNG.sync.read(readFileSync(pngPath));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  const y0 = Math.floor(png.height * 0.2);
  const y1 = Math.ceil(png.height * 0.8);
  const x0 = Math.floor(png.width * 0.2);
  const x1 = Math.ceil(png.width * 0.8);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * png.width + x) * 4;
      r += png.data[i];
      g += png.data[i + 1];
      b += png.data[i + 2];
      n++;
    }
  }
  return [r / n, g / n, b / n];
}

function getAndroidAdb(platform: string) {
  const androidSerial =
    process.env.E2E_ANDROID_SERIAL || process.env.ANDROID_SERIAL || process.env.BAKE_PC_ANDROID_SERIAL;
  return platform === 'android' && androidSerial
    ? createAdb({ serial: androidSerial, server: process.env.E2E_ADB_SERVER_SOCKET || undefined })
    : null;
}

test(
  'switches groups reactively via setScreenGroup and opens the persisted group on frame 0 without JS on next launch',
  { tags: scenarioTags('scheme-auth'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    const adb = getAndroidAdb(platform);

    // Ensure clean starting state (guest group).
    if (adb) {
      await adb.raw(['shell', 'pm', 'clear', BUNDLES.androidBrownfield]);
      await adb.raw(['logcat', '-c']);
    }

    // 1) Default cold launch opens `/login` (group: guest) and adopts with viewsCreatedOnAdopt == 0.
    await openScenario({ app, device, platform }, 'scheme-auth');
    // A previous demo or interrupted test may have left this fixture signed in.
    const signOut = screen.getByRole('button', 'Sign Out');
    await signOut.or(screen.getByRole('button', 'Sign In')).first().waitFor();
    if (!adb && (await signOut.isVisible())) {
      await signOut.tap();
      await expect(screen.getByText('route: /login').first()).toBeVisible();
      await openScenario({ app, device, platform }, 'scheme-auth');
    }
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();
    await expect(screen.getByText('route: /login').first()).toBeVisible();

    if (adb) {
      let log = '';
      for (let i = 0; i < 20; i++) {
        log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
        if (/viewsCreatedOnAdopt=/.test(log)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(log).toMatch(/first frame committed/);
      expect(log).toMatch(/viewsCreatedOnAdopt=0\b/);
    }

    // 2) Tapping Sign In calls setScreenGroup('auth'): re-renders immediately into `/main` AND persists 'auth'.
    await screen.getByRole('button', 'Sign In').tap();
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();

    // 3) Next cold launch (NO explicit screen!) with Hermes held off opens `frames/main.baked` on frame 0 without JS!
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth', { holdHydration: true });
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    await expect(screen.getByText('route: /main').first()).toBeVisible();
    await expect(screen.getByText('Sign in to BakeNative')).toBeHidden();

    if (adb) {
      const log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log).toMatch(/first frame committed/);
      expect(log).not.toMatch(/hermes: creating VM/);
    }

    // 4) Full hydrated cold launch in `auth` group adopts `/main` with viewsCreatedOnAdopt == 0, then Sign Out resets to `guest`.
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth');
    await expect(screen.getByText('Welcome back').first()).toBeVisible();
    if (adb) {
      let log = '';
      for (let i = 0; i < 20; i++) {
        log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
        if (/viewsCreatedOnAdopt=/.test(log)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(log).toMatch(/first frame committed/);
      expect(log).toMatch(/viewsCreatedOnAdopt=0\b/);
    }
    await signOut.tap();
    await expect(screen.getByText('Sign in to BakeNative').first()).toBeVisible();

    // 5) Deep linking `/main` while signed out (`guest`) is blocked by group isolation -> 404 on frame 0 without JS!
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/main',
    });
    await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
    await expect(screen.getByText('route: not-found').first()).toBeVisible();
    if (adb) {
      const log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log).toMatch(/first frame committed/);
      expect(log).not.toMatch(/hermes: creating VM/);
    }
  },
);

test(
  'supports /thread/$id path params + search split, bake: false dynamic launch, and terminal 404 without JS',
  { tags: scenarioTags('scheme-auth'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    const adb = getAndroidAdb(platform);

    // 1) Dynamic path `/thread/42` + query `tab=files` renders on frame 0 without JS (params & search separated!).
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/thread/42',
      screenParams: { tab: 'files' },
    });
    await expect(screen.getByText('route: /thread/$id').first()).toBeVisible();
    await expect(screen.getByText('Thread #42').first()).toBeVisible();
    await expect(screen.getByText('tab: files').first()).toBeVisible();
    if (adb) {
      const log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log).toMatch(/first frame committed/);
      expect(log).not.toMatch(/hermes: creating VM/);
    }

    // 2) Unknown path -> terminal `frames/__notFound.baked` on frame 0 without JS.
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth', {
      holdHydration: true,
      screen: '/does-not-exist',
    });
    await expect(screen.getByText('404 — Screen unavailable').first()).toBeVisible();
    await expect(screen.getByText('route: not-found').first()).toBeVisible();

    if (adb) {
      const log = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log).toMatch(/first frame committed/);
      expect(log).not.toMatch(/hermes: creating VM/);
    }

    // 3) `/live` route opts out with `bake: false` -> boots Hermes directly and handles live React state.
    if (adb) await adb.raw(['logcat', '-c']);
    await openScenario({ app, device, platform }, 'scheme-auth', { screen: '/live' });
    await expect(screen.getByText('Live dynamic screen').first()).toBeVisible();
    await expect(screen.getByText('route: /live').first()).toBeVisible();
    await expect(screen.getByText('count: 0').first()).toBeVisible();
    await screen.getByText('Increment').first().tap();
    await expect(screen.getByText('count: 1').first()).toBeVisible();
  },
);

test(
  'dynamically renders first-screen image and text from structured params and OS deep link without JS',
  { tags: scenarioTags('scheme-auth'), platforms: ['web', 'ios', 'android'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    const crimsonPng = solidPngDataUri(220, 38, 38);
    const emeraldPng = solidPngDataUri(22, 163, 74);
    const amberPng = solidPngDataUri(234, 88, 12);
    const adb = getAndroidAdb(platform);

    const heroLocator = () => screen.getByRole('image', 'Photo hero').first();

    // 1) Launch #1 with Hermes held off (`holdHydration: true`): crimson image + title on frame 0 without JS.
    if (adb) await adb.raw(['logcat', '-c']);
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
    const box1 = (await hero1.boundingBox())!;
    expect(box1.width).toBeGreaterThan(100);
    expect(box1.height).toBeGreaterThan(100);
    const [r1, g1, b1] = meanCenterRgb(await hero1.screenshot('photo-frame0-crimson'));
    expect(r1).toBeGreaterThan(170);
    expect(r1 - g1).toBeGreaterThan(90);
    expect(r1 - b1).toBeGreaterThan(90);

    if (adb) {
      const log1 = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log1).toMatch(/first frame committed/);
      expect(log1).not.toMatch(/hermes: creating VM/);
      expect(log1).not.toMatch(/hermesStart=/);
    }

    // 2) Launch #2 with different structured params and Hermes still held off: image swaps to emerald without JS.
    if (adb) await adb.raw(['logcat', '-c']);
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

    if (adb) {
      const log2 = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log2).toMatch(/first frame committed/);
      expect(log2).not.toMatch(/hermes: creating VM/);
      expect(log2).not.toMatch(/hermesStart=/);
    }

    // 3) Launch #3 with full hydration enabled: Hermes adopts the frame-0 param-bound image with zero new views.
    if (adb) await adb.raw(['logcat', '-c']);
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

    if (adb) {
      let log3 = '';
      for (let i = 0; i < 20; i++) {
        log3 = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
        if (/viewsCreatedOnAdopt=/.test(log3)) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      expect(log3).toMatch(/first frame committed/);
      expect(log3).toMatch(/adoptedNodes=[1-9]\d*/);
      expect(log3).toMatch(/viewsCreatedOnAdopt=0\b/);

      // 4) Real Android OS deep link (`bakebrownfield://screen/react/scheme-auth/photo?...`) parsed by Android Uri.
      await adb.raw(['shell', 'am', 'force-stop', BUNDLES.androidBrownfield]);
      await adb.raw(['logcat', '-c']);
      const deepLinkUrl =
        `bakebrownfield://screen/react/scheme-auth/photo` +
        `?title=${encodeURIComponent('Deep Link Sunset')}` +
        `&caption=${encodeURIComponent('Parsed via Android Uri without JS')}` +
        `&holdHydration=manual` +
        `&imageUrl=${encodeURIComponent(crimsonPng)}`;
      const quotedUrl = `'${deepLinkUrl.replace(/'/g, "'\\''")}'`;
      await adb.raw([
        'shell',
        'am',
        'start',
        '-W',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        quotedUrl,
        BUNDLES.androidBrownfield,
      ]);

      await expect(screen.getByText('route: /photo').first()).toBeVisible();
      await expect(screen.getByText('Deep Link Sunset').first()).toBeVisible();
      await expect(screen.getByText('Parsed via Android Uri without JS').first()).toBeVisible();

      const hero4 = heroLocator();
      const [r4, g4, b4] = meanCenterRgb(await hero4.screenshot('photo-deeplink-crimson'));
      expect(r4).toBeGreaterThan(170);
      expect(r4 - g4).toBeGreaterThan(90);
      expect(r4 - b4).toBeGreaterThan(90);

      const log4 = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log4).toMatch(/first frame committed/);
      expect(log4).not.toMatch(/hermes: creating VM/);

      // 5) Real Android OS deep link to dynamic multi-segment path `/thread/99?tab=files` without JS!
      await adb.raw(['shell', 'am', 'force-stop', BUNDLES.androidBrownfield]);
      await adb.raw(['logcat', '-c']);
      const threadUrl = `'bakebrownfield://screen/react/scheme-auth/thread/99?tab=files&holdHydration=manual'`;
      await adb.raw([
        'shell',
        'am',
        'start',
        '-W',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        threadUrl,
        BUNDLES.androidBrownfield,
      ]);
      await expect(screen.getByText('route: /thread/$id').first()).toBeVisible();
      await expect(screen.getByText('Thread #99').first()).toBeVisible();
      await expect(screen.getByText('tab: files').first()).toBeVisible();
      const log5 = (await adb.raw(['logcat', '-d', '-v', 'threadtime', '-s', 'BakeNative:V', 'bn:V'])).toString('utf8');
      expect(log5).toMatch(/first frame committed/);
      expect(log5).not.toMatch(/hermes: creating VM/);
    }
  },
);
