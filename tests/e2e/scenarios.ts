import type { WindowsDesktopFixtures } from '@bake-native/testing/windows-engine';
import type { MobileFixtures } from '@e2e-dev/mobile';
import type { WebFixtures } from '@e2e-dev/web';
import type { TestFixtures } from 'e2e';
import { load } from '../../examples/brownfield-catalog.ts';
import type { DesktopLaunchRequest } from './support/desktop-launch.ts';
import { launch } from './support/launch.ts';
import { type Platform, isPlatform } from './support/platform.ts';
import { scenarioLaunchPlan } from './support/scenario-launch.ts';

// The selected target contributes a device, a browser or a desktop. macOS has more on `desktop` than Windows; this is what both have.
export type Fixtures = Pick<TestFixtures, 'app' | 'screen' | 'platform'> &
  Partial<MobileFixtures & WindowsDesktopFixtures & Pick<WebFixtures, 'browser'> & Pick<TestFixtures, 'agent'>>;

export type ScenarioSpec = {
  category: string;
  /** Path under the repo root, which the web target of `e2e.config.ts` serves. */
  webPath: string;
  /** Catalog example directory from the repo root (`examples/router`): the desktop host opens its bundle. */
  example: string;
  /** Brownfield catalog screen id (`octane/<id>` or `react/<id>`). */
  screen: string;
  /** Extra iOS launch arguments (e.g. `['-AppleLanguages', '(en)']`). */
  iosArgs?: string[];
  /** Match the standalone app's window when running its bundle in the desktop host. */
  titleBar?: DesktopLaunchRequest['titleBar'];
  /**
   * Where the screen cannot exist, and why. Only for a screen that is bound to some platforms by
   * nature: a missing test is a coverage gap, never a reason to list a platform here.
   */
  unavailable?: Partial<Record<Platform, string>>;
};

type ScenarioOptions = Pick<ScenarioSpec, 'iosArgs' | 'titleBar' | 'unavailable'>;

const catalog = load().rows.filter((row) => !row.e2e);
const englishArgs = ['-AppleLanguages', '(en)'];
const english: ScenarioOptions = { iosArgs: englishArgs };
const animated: ScenarioOptions = { iosArgs: [...englishArgs, '-BakeE2EAnimations', '1'] };
// An embedded row is a section inside a native screen of the Brownfield host (UIKit, SwiftUI,
// Views or Compose around a BakeNative view). Only the two mobile hosts have those screens.
const embeddedOnly = 'the screen is native Brownfield host UI around an embedded view: iOS and Android only';
const embedded: ScenarioOptions = {
  unavailable: { web: embeddedOnly, macos: embeddedOnly, windows: embeddedOnly },
};

// Use the same example directory as the native hosts. The gallery opens a route in an embedded bundle.
function scenario(screen: string, options: ScenarioOptions = {}): ScenarioSpec {
  const row = catalog.find((entry) =>
    screen === 'gallery' ? entry.gallery : entry.renderer + '/' + entry.id === screen,
  );
  if (!row) throw new Error('Unknown Brownfield screen: ' + screen);
  return {
    category: row.category,
    screen,
    webPath: '/' + row.example + '/dist/web/',
    example: row.example,
    ...options,
  };
}

/** Stable test ids for the catalog screens. A spec under scenarios/ or platform/ is collected by e2e.config.ts. */
export const SCENARIOS = {
  'starter-app': scenario('octane/app', english),
  showcase: scenario('octane/showcase'),
  'showcase-react': scenario('react/showcase'),
  'rn-migration': scenario('react/rn-migration'),
  'coin-list-react': scenario('react/coin-list'),
  norrow: scenario('octane/norrow'),
  'norrow-react': scenario('react/norrow'),
  'product-detail': scenario('react/product-detail'),
  'binary-fetch': scenario('react/binary-fetch'),
  'binary-fetch-octane': scenario('octane/binary-fetch'),
  'codex-relay': scenario('react/codex-relay'),
  websocket: scenario('react/websocket', english),
  'fetch-redirect': scenario('react/fetch-redirect'),
  'web-worker': scenario('react/web-worker', english),
  'streaming-chat': scenario('react/streaming-chat', { titleBar: 'overlay' }),
  'streaming-chat-octane': scenario('octane/streaming-chat', { titleBar: 'overlay' }),

  'universal-ui': scenario('octane/ui', english),
  'universal-ui-react': scenario('react/ui', english),
  shadcn: scenario('octane/shadcn'),
  'react-shadcn-base': scenario('react/react-shadcn-base', animated),
  'ui-sdk-showcase': scenario('octane/ui-sdk-showcase'),
  'ui-sdk-showcase-react': scenario('react/ui-sdk-showcase'),
  'native-controls': scenario('octane/native-controls', english),

  keyboard: scenario('octane/keyboard', animated),
  'keyboard-react': scenario('react/keyboard', animated),
  'text-onchange': scenario('octane/text-onchange'),
  'text-onchange-react': scenario('react/text-onchange'),
  'list-insert': scenario('octane/list-insert'),
  'list-insert-react': scenario('react/list-insert'),
  'list-modal': scenario('octane/list-modal'),
  'list-modal-react': scenario('react/list-modal'),
  'list-place': scenario('octane/list-place'),
  'list-place-react': scenario('react/list-place'),
  'list-sections': scenario('octane/list-sections'),
  'list-sections-react': scenario('react/list-sections'),
  'masonry-list': scenario('octane/masonry-list'),
  'masonry-list-react': scenario('react/masonry-list'),
  'view-swap': scenario('octane/view-swap'),
  'view-swap-react': scenario('react/view-swap'),
  'keyed-move': scenario('octane/keyed-move'),
  'keyed-move-react': scenario('react/keyed-move'),
  'keyed-list': scenario('octane/keyed-list'),
  'keyed-list-react': scenario('react/keyed-list'),
  'focus-loop': scenario('react/focus-loop'),
  'press-target': scenario('octane/press-target'),
  'press-target-react': scenario('react/press-target'),
  'nested-press': scenario('octane/nested-press'),
  'nested-press-react': scenario('react/nested-press'),
  'effect-focus': scenario('octane/effect-focus'),
  'effect-focus-react': scenario('react/effect-focus'),
  'layer-focus': scenario('octane/layer-focus'),
  'layer-focus-react': scenario('react/layer-focus'),
  'focus-ring': scenario('octane/focus-ring'),
  'focus-ring-react': scenario('react/focus-ring'),
  'event-targets-react': scenario('react/event-targets'),
  'field-focus-value': scenario('octane/field-focus-value'),
  'field-font': scenario('octane/field-font'),
  'visual-viewport': scenario('react/visual-viewport', english),
  'keyboard-chat': scenario('octane/keyboard-chat', animated),
  'keyboard-chat-react': scenario('react/keyboard-chat', animated),
  'keyboard-focus': scenario('octane/keyboard-focus', english),

  'offer-carousel': scenario('octane/offer-carousel', animated),
  'offer-carousel-react': scenario('react/offer-carousel', animated),
  scroll: scenario('octane/scroll'),
  'scroll-react': scenario('react/scroll'),
  sticky: scenario('octane/sticky'),
  'sticky-react': scenario('react/sticky'),
  'safe-area': scenario('octane/safe-area'),
  'safe-area-react': scenario('react/safe-area'),
  'view-defaults-react': scenario('react/view-defaults'),
  'layout-events-react': scenario('react/layout-events', english),
  'host-layout': scenario('octane/host-layout', english),
  'host-layout-react': scenario('react/host-layout', english),
  'layout-loop': scenario('octane/layout-loop'),
  'layout-loop-react': scenario('react/layout-loop'),
  'page-root': scenario('octane/page-root'),
  'page-root-react': scenario('react/page-root'),
  'font-scale-react': scenario('react/font-scale', english),
  pretext: scenario('octane/pretext'),
  'pretext-react': scenario('react/pretext'),
  'enriched-markdown': scenario('react/enriched-markdown'),
  'intl-format': scenario('react/intl-format', english),

  navigation: scenario('octane/navigation'),
  'navigation-react': scenario('react/navigation', english),
  'header-viewport-react': scenario('react/header-viewport', english),
  tabs: scenario('octane/tabs'),
  'tabs-react': scenario('react/tabs'),
  router: scenario('octane/router', animated),
  'router-react': scenario('react/router', animated),
  'screen-stack': scenario('react/screen-stack', animated),
  'scheme-auth': scenario('react/scheme-auth', english),

  'a11y-overlays': scenario('octane/a11y-overlays', english),
  'a11y-overlays-react': scenario('react/a11y-overlays', english),
  'heading-button': scenario('octane/heading-button', english),

  'element-api': scenario('octane/element-api'),
  'element-api-react': scenario('react/element-api', english),
  'native-dialogs': scenario('octane/native-dialogs', english),
  'modal-dialog': scenario('react/modal-dialog', english),
  'close-watcher-react': scenario('react/close-watcher'),
  'dialog-clicks-react': scenario('react/dialog-clicks', english),

  images: scenario('octane/images'),
  'images-react': scenario('react/images'),
  video: scenario('octane/video'),
  'video-react': scenario('react/video'),

  'drag-card': scenario('octane/drag-card'),
  'drag-card-react': scenario('react/drag-card'),
  'bouncing-balls': scenario('octane/bouncing-balls'),
  'bouncing-balls-react': scenario('react/bouncing-balls'),
  webgpu: scenario('react/webgpu', animated),
  'holo-cards': scenario('react/holo-cards'),
  'stress-views': scenario('octane/stress-views'),
  'stress-views-react': scenario('react/stress-views'),

  'registry-modules': scenario('octane/registry-modules'),
  'registry-modules-react': scenario('react/registry-modules', english),
  'system-modules': scenario('octane/system', english),
  'system-modules-react': scenario('react/system', english),
  'web-crypto': scenario('octane/web-crypto', english),
  'web-standards': scenario('react/web-standards', english),

  'page-visibility': scenario('octane/page-visibility', english),
  'color-scheme': scenario('octane/color-scheme', english),
  'color-scheme-react': scenario('react/color-scheme', english),
  'pressed-look': scenario('octane/pressed-look', english),
  'pressed-look-react': scenario('react/pressed-look', english),
  'mount-listener-react': scenario('react/mount-listener'),
  'frame-prefetch': scenario('react/frame-prefetch'),

  'order-embed': scenario('octane/order', embedded),
  'order-embed-react': scenario('react/order', { ...english, ...embedded }),
  'home-embed': scenario('octane/home', { ...english, ...embedded }),
  // Outside the mobile hosts the same card runs without a native scrolling parent.
  'offset-card-react': scenario('react/offset-card', english),
  gallery: scenario('gallery', embedded),
};

export type ScenarioId = keyof typeof SCENARIOS;

/** The runner can select a whole feature or a single renderer's screen before starting any device. */
export function scenarioTags(id: ScenarioId) {
  const { category, screen } = SCENARIOS[id];
  return [category, screen];
}

export type OpenScenarioOptions = {
  /**
   * Explicit launch screen override (`?screen=` on web, `-BakeE2EScreen` on iOS, `--es BakeE2EScreen`
   * on Android, `--screen` on the desktop host).
   */
  screen?: string;
  /** Structured frame-0 string parameters bound into baked `bakedParam(...)` slots before Hermes boots. */
  screenParams?: Record<string, string>;
  /** Clear what earlier launches saved (native KV store `bakenative.kv.default`, web storage) before loading the screen. */
  clearScreen?: boolean;
  /**
   * Hold Hermes hydration (`manual`) on the mobile hosts so only frame-0 baked views render without JS.
   * The desktop host has no such switch: opening with it there is an error.
   */
  holdHydration?: boolean;
  /**
   * Allow cleartext `http://` Frame-0 prefetches for non-loopback LAN hosts during E2E tests
   * (`-BakeAllowHttpPrefetch 1` on iOS, `--es BakeAllowHttpPrefetch 1` on Android).
   */
  allowHttpPrefetch?: boolean;
  /**
   * Explicit system text-size multiplier override for font-scaling tests
   * (`-BakeE2EFontScale` on iOS, `--es BakeE2EFontScale` on Android, `--font-scale` on desktop).
   */
  fontScale?: number;
  /** The color scheme of the desktop window. The other hosts take theirs from the device or the browser. */
  colorScheme?: 'light' | 'dark';
  /**
   * Root props of the example: a test's knob the example reads at launch (examples/webgpu's `clock`).
   * The web passes them in the page's query, the Brownfield host as `-BakeE2EProps` (iOS) and
   * `--es BakeE2EProps` (Android), percent-encoded JSON. The desktop host gives the root no props:
   * there the example opens as it does without them.
   */
  props?: Record<string, string>;
};

/** Opens a catalog screen on the running target. A platform this does not know is an error. */
export async function openScenario(
  { app, device, platform }: Pick<Fixtures, 'platform' | 'device'> & Partial<Pick<Fixtures, 'app'>>,
  id: ScenarioId,
  options?: OpenScenarioOptions,
) {
  const spec: ScenarioSpec = SCENARIOS[id];
  const unavailable = isPlatform(platform) ? spec.unavailable?.[platform] : undefined;
  if (unavailable) throw new Error(`Scenario ${id} does not exist on ${platform}: ${unavailable}`);
  return launch({ app, device, platform }, scenarioLaunchPlan(spec, options));
}
