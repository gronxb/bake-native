// Shared launch and verification helpers for the all-20 first-party BakeNative modules e2e suite
// (registered in tests/e2e/scenarios.ts, collected by tests/e2e/e2e.config.ts).
import { BUNDLES } from '@bake-native/testing/targets';
import { type Fixtures, SCENARIOS } from '../../scenarios.ts';
import { ANDROID_NO_TRANSITIONS, launch, unsupportedOnDesktop } from '../launch.ts';
import { isDesktop } from '../platform.ts';

export const APP = BUNDLES.iosBrownfield;
export const SCREEN = SCENARIOS['registry-modules'].screen;

/** Expected `result-<slug>` patterns for all 20 first-party BakeNative registry modules. */
export const MODULE_PATTERNS = {
  hinge: /^hinge: pass available=(true|false)$/,
  'app-info': /^app-info: pass os=.+$/,
  clipboard: /^clipboard: pass (roundtrip=bake-e2e-clip|gated=E_(PERMISSION|UNAVAILABLE))$/,
  haptics: /^haptics: pass impact\+notification\+selection$/,
  linking: /^linking: pass canOpen=(true|false) initial=.+$/,
  share: /^share: pass empty=E_ARGUMENT$/,
  'store-review': /^store-review: pass available=(true|false)$/,
  'secure-storage': /^secure-storage: pass (unavailable=E_UNAVAILABLE|roundtrip=ok)$/,
  permissions: /^permissions: pass camera=(granted|denied|undetermined|limited|unavailable) ask=(true|false)$/,
  'activity-result': /^activity-result: pass validated=4\/4$/,
  'file-system': /^file-system: pass crud\+dir\+err=ok$/,
  lifecycle: /^lifecycle: pass state=(active|inactive|background) sub=ok$/,
  biometrics: /^biometrics: pass available=(true|false) types=\d+ arg=E_ARGUMENT$/,
  network: /^network: pass connected=(true|false) type=.+$/,
  notifications: /^notifications: pass validated=3 pending=\d+$/,
  location: /^location: pass enabled=(true|false) arg=E_ARGUMENT$/,
  audio: /^audio: pass loaded=(true|false) arg=E_ARGUMENT unload=ok$/,
  'screen-utils': /^screen-utils: pass orientation=.+ arg=E_ARGUMENT$/,
  crypto: /^crypto: pass sha256\+hmac\+rand\+uuid=ok$/,
  sqlite: /^sqlite: pass (unavailable=E_UNAVAILABLE|crud\+batch\+close=ok)$/,
} as const;

export type ModuleSlug = keyof typeof MODULE_PATTERNS;

/**
 * Opens the `tests/registry-modules` verifier app, optionally focused on a single module slug.
 *
 * - Web: opens `/tests/registry-modules/dist/web/` (+ optional `?module=<slug>`)
 * - iOS: relaunches the brownfield app with `-BakeE2EOpen octane/registry-modules` (+ optional `-BakeModule <slug>`)
 * - Android: relaunches the brownfield app with `--es open octane/registry-modules` (+ optional `--es BakeModule <slug>`)
 * - macOS, Windows: starts the desktop host on the verifier's bundle (+ optional `--params {"module":"<slug>"}`).
 *   The verifier reads its focus from the host's initial props, which the desktop host does not
 *   have: there it shows every module, and `test-<slug>` is one card of the whole list.
 */
export async function openVerifier({ app, device, platform }: Fixtures, moduleSlug?: string) {
  const spec = SCENARIOS['registry-modules'];
  return launch(
    { app, device, platform },
    {
      web: () => ({ path: moduleSlug ? `${spec.webPath}?module=${encodeURIComponent(moduleSlug)}` : spec.webPath }),
      ios: () => ['-BakeE2EOpen', spec.screen, ...(moduleSlug ? ['-BakeModule', moduleSlug] : [])],
      android: () => [
        ...ANDROID_NO_TRANSITIONS,
        '--es',
        'open',
        spec.screen,
        ...(moduleSlug ? ['--es', 'BakeModule', moduleSlug] : []),
      ],
      desktop: () => ({ example: spec.example, params: moduleSlug ? { module: moduleSlug } : undefined }),
    },
  );
}

/**
 * Opens the brownfield app directly on its 3rd `Native Modules` tab (`nm-all` + `nm-<slug>` rows).
 * On web, opens the verifier at `SCENARIOS['registry-modules'].webPath`. The desktop host has no
 * Brownfield tabs.
 */
export async function openNativeModulesTab({ app, device, platform }: Fixtures) {
  return launch(
    { app, device, platform },
    {
      web: () => ({ path: SCENARIOS['registry-modules'].webPath }),
      ios: () => ['-BakeE2ETab', 'native-modules'],
      android: () => [...ANDROID_NO_TRANSITIONS, '--es', 'BakeE2ETab', 'native-modules'],
      desktop: () => {
        throw unsupportedOnDesktop('The Brownfield Native Modules tab');
      },
    },
  );
}

/**
 * Scrolls a scrollable list until `data-testid="<testId>"` is visible on mobile (no `scrollIntoView`
 * on the mobile engine), then waits for it. Call only after a top-of-screen landmark is visible.
 */
export async function scrollToTestId(screen: any, platform: string, testId: string, maxSwipes = 12) {
  const target = screen.getByTestId(testId);
  if (platform === 'web') {
    await target.waitFor();
    return target;
  }
  for (let i = 0; i < maxSwipes && !(await target.isVisible()); i++) {
    await screen.swipe({ direction: 'down' });
  }
  await target.waitFor();
  return target;
}

/**
 * Opens the verifier focused on `slug`, taps `test-<slug>`, and waits for `result-<slug>` to match
 * the expected pass pattern.
 */
export async function verifyModule(
  f: Fixtures,
  slug: ModuleSlug,
  expected: RegExp = MODULE_PATTERNS[slug],
  timeout = 15000,
) {
  await openVerifier(f, slug);
  await f.screen.getByTestId(`test-${slug}`).tap();
  const result = f.screen.getByTestId(`result-${slug}`);
  // The desktop verifier lists every module (openVerifier): the result under its button can be
  // below the window when the button is the last thing in it.
  if (isDesktop(f.platform)) await result.scrollIntoView();
  await result.filter({ hasText: expected }).waitFor({ timeout });
}
