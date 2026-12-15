/** The five E2E targets, in the order `e2e.config.ts` lists them. A target's name is its platform label. */
export const PLATFORMS = ['ios', 'android', 'web', 'macos', 'windows'] as const;

export type Platform = (typeof PLATFORMS)[number];
export type MobilePlatform = 'ios' | 'android';
export type DesktopPlatform = 'macos' | 'windows';

export function isPlatform(value: unknown): value is Platform {
  return (PLATFORMS as readonly unknown[]).includes(value);
}

/** iOS and Android: the `device` fixture, a soft keyboard and touch input. */
export function isMobile(platform: string): platform is MobilePlatform {
  return platform === 'ios' || platform === 'android';
}

/** macOS and Windows: the desktop host window, a hardware keyboard and a pointer. */
export function isDesktop(platform: string): platform is DesktopPlatform {
  return platform === 'macos' || platform === 'windows';
}

/** Chromium: the `browser` fixture and URLs. */
export function isWeb(platform: string): platform is 'web' {
  return platform === 'web';
}

/**
 * The role to find a control by when its markup carries an ARIA role (`tab`, `switch`, `checkbox`,
 * `slider`). The web and the desktop host report that role itself (the DOM, UI Automation, AX);
 * iOS and Android report the trait of the native view that draws it, which the caller names.
 * macOS names a few ARIA roles after its own AX role, which the caller names as `macos`: an
 * option is static text (the macOS engine reads no AX role as an option):
 *
 *   screen.getByRole(ariaRole(platform, 'tab', 'button'), 'Browse')
 *   screen.getByRole(ariaRole(platform, 'option', 'button', 'text'), 'Banana')
 */
export function ariaRole<const Aria extends string, const Mobile extends string, const Mac extends string = Aria>(
  platform: string,
  aria: Aria,
  mobile: Mobile,
  macos?: Mac,
): Aria | Mobile | Mac {
  if (isMobile(platform)) return mobile;
  return platform === 'macos' && macos !== undefined ? macos : aria;
}

/**
 * Whether the target's engine taps and drags at a point of the screen (`tapAt`, `swipe({ from,
 * to })`). The macOS desktop engine does not: it acts through accessibility, and offers point input
 * only with `physicalInput`, which drives the machine's real pointer. There a step presses the
 * node under that point through its locator.
 */
export function tapsAtPoint(platform: string): boolean {
  return platform !== 'macos';
}

/**
 * Why a test that drags, swipes or taps at a point of the screen runs everywhere but macOS: its
 * `only([...], MACOS_NO_POINTER_GESTURE)` keeps it on the other four.
 */
export const MACOS_NO_POINTER_GESTURE =
  'macOS: @e2e-dev/desktop 0.1.1 has no drag or swipe gesture, and taps at a point only with physicalInput, which takes over the real pointer and keyboard';

/**
 * The option `selectOption` picks from a select, which holds both its `label` and its `value`. A
 * browser and UI Automation choose it by its value; the macOS desktop engine opens the select's
 * pop-up menu and chooses the item by its title, the option's label.
 *
 *   await screen.getByRole('combobox', 'Status').selectOption(option(platform, 'Done', 'done'));
 */
export function option(platform: string, label: string, value: string): { label: string } | { value: string } {
  return platform === 'macos' ? { label } : { value };
}

/**
 * The only way a test under `platform/` binds itself to some targets:
 *
 *   test('…', { tags, ...only(['ios', 'android'], 'drives the soft keyboard') }, async () => {});
 *
 * A test that runs everywhere declares nothing and lives under `scenarios/`, so the list must be a
 * strict, non-empty subset of the five platforms and the reason must say why.
 */
export function only<const P extends readonly Platform[]>(platforms: P, reason: string): { platforms: [...P] } {
  if (!Array.isArray(platforms) || platforms.length === 0) {
    throw new Error(`only(): name at least one platform (${PLATFORMS.join(', ')})`);
  }
  const unknown = platforms.filter((platform) => !isPlatform(platform));
  if (unknown.length) {
    throw new Error(`only(): unknown platform ${unknown.map((name) => JSON.stringify(name)).join(', ')}`);
  }
  if (PLATFORMS.every((platform) => platforms.includes(platform))) {
    throw new Error('only(): a test that runs on all five platforms declares nothing and lives under scenarios/');
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new Error(`only([${platforms.join(', ')}]): say why the test is bound to these platforms`);
  }
  return { platforms: [...platforms] as [...P] };
}
