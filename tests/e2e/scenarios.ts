import { BUNDLES } from '@bake-native/testing/targets';
import type { MobileFixtures } from '@e2e-dev/mobile';
import type { WebFixtures } from '@e2e-dev/web';
import type { TestFixtures } from 'e2e';
import { load } from '../../examples/brownfield-catalog.ts';

// The selected target contributes either a device or a browser.
export type Fixtures = Pick<TestFixtures, 'app' | 'screen' | 'platform'> &
  Partial<MobileFixtures & Pick<WebFixtures, 'browser'> & Pick<TestFixtures, 'agent'>>;

export type ScenarioSpec = {
  category: string;
  /** Path under repo root served by `e2e.scenarios.config.ts`'s single web target. */
  webPath: string;
  /** Brownfield catalog screen id (`octane/<id>` or `react/<id>`). */
  screen: string;
  /** Extra iOS launch arguments (e.g. `['-AppleLanguages', '(en)']`). */
  iosArgs?: string[];
};

const catalog = load().rows.filter((row) => !row.e2e);
const english = ['-AppleLanguages', '(en)'];
const animated = [...english, '-BakeE2EAnimations', '1'];

// Use the same example directory as the native hosts. The gallery opens a route in an embedded bundle.
function scenario(screen: string, iosArgs?: string[]): ScenarioSpec {
  const row = catalog.find((entry) =>
    screen === 'gallery' ? entry.gallery : entry.renderer + '/' + entry.id === screen,
  );
  if (!row) throw new Error('Unknown Brownfield screen: ' + screen);
  return { category: row.category, screen, webPath: '/' + row.example + '/dist/web/', iosArgs };
}

/** Stable test ids for the catalog screens. Add the spec glob to e2e.scenarios.config.ts. */
export const SCENARIOS = {
  'starter-app': scenario('octane/app', english),
  showcase: scenario('octane/showcase'),
  'showcase-react': scenario('react/showcase'),
  'coin-list-react': scenario('react/coin-list'),
  norrow: scenario('octane/norrow'),
  'norrow-react': scenario('react/norrow'),
  'product-detail': scenario('react/product-detail'),
  'binary-fetch': scenario('react/binary-fetch'),
  'binary-fetch-octane': scenario('octane/binary-fetch'),
  'codex-relay': scenario('react/codex-relay'),
  websocket: scenario('react/websocket', english),
  'web-worker': scenario('react/web-worker', english),
  'streaming-chat': scenario('react/streaming-chat'),
  'streaming-chat-octane': scenario('octane/streaming-chat'),

  'universal-ui': scenario('octane/ui', english),
  'universal-ui-react': scenario('react/ui', english),
  shadcn: scenario('octane/shadcn'),
  'react-shadcn-base': scenario('react/react-shadcn-base', animated),
  'react-shadcn': scenario('react/react-shadcn', animated),
  'ui-sdk-showcase': scenario('octane/ui-sdk-showcase'),
  'ui-sdk-showcase-react': scenario('react/ui-sdk-showcase'),

  keyboard: scenario('octane/keyboard', animated),
  'keyboard-react': scenario('react/keyboard', animated),
  'text-onchange': scenario('octane/text-onchange'),
  'text-onchange-react': scenario('react/text-onchange'),
  'event-targets-react': scenario('react/event-targets'),
  'field-focus-value': scenario('octane/field-focus-value'),
  'visual-viewport': scenario('react/visual-viewport', english),

  scroll: scenario('octane/scroll'),
  'scroll-react': scenario('react/scroll'),
  sticky: scenario('octane/sticky'),
  'sticky-react': scenario('react/sticky'),
  'safe-area': scenario('octane/safe-area'),
  'safe-area-react': scenario('react/safe-area'),
  'view-defaults-react': scenario('react/view-defaults'),
  pretext: scenario('octane/pretext'),
  'pretext-react': scenario('react/pretext'),
  'enriched-markdown': scenario('react/enriched-markdown'),
  'intl-format': scenario('react/intl-format', english),

  navigation: scenario('octane/navigation'),
  'navigation-react': scenario('react/navigation', english),
  tabs: scenario('octane/tabs'),
  'tabs-react': scenario('react/tabs'),
  router: scenario('octane/router', animated),
  'router-react': scenario('react/router', animated),
  'screen-stack': scenario('react/screen-stack', animated),
  'scheme-auth': scenario('react/scheme-auth', english),

  'a11y-overlays': scenario('octane/a11y-overlays', english),
  'a11y-overlays-react': scenario('react/a11y-overlays', english),

  'element-api': scenario('octane/element-api'),
  'element-api-react': scenario('react/element-api', english),
  'native-dialogs': scenario('octane/native-dialogs', english),
  'modal-dialog': scenario('react/modal-dialog', english),
  'close-watcher-react': scenario('react/close-watcher'),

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

  'page-visibility': scenario('octane/page-visibility', english),
  'mount-listener-react': scenario('react/mount-listener'),

  'order-embed': scenario('octane/order'),
  'order-embed-react': scenario('react/order', english),
  'home-embed': scenario('octane/home', english),
  gallery: scenario('gallery'),
};

export type ScenarioId = keyof typeof SCENARIOS;

/** The runner can select a whole feature or a single renderer's screen before starting any device. */
export function scenarioTags(id: ScenarioId) {
  const { category, screen } = SCENARIOS[id];
  return [category, screen];
}

export type OpenScenarioOptions = {
  /** Explicit launch screen override (`?screen=` on web, `-BakeE2EScreen` on iOS, `--es BakeE2EScreen` on Android). */
  screen?: string;
  /** Structured frame-0 string parameters bound into baked `bakedParam(...)` slots before Hermes boots. */
  screenParams?: Record<string, string>;
  /** Clear default native KV store (`bakenative.kv.default`) / web storage before loading the screen. */
  clearScreen?: boolean;
  /** Hold Hermes hydration (`manual`) on native hosts so only frame-0 baked views render without JS. */
  holdHydration?: boolean;
};

export async function openScenario(
  { app, device, platform }: Pick<Fixtures, 'platform' | 'device'> & Partial<Pick<Fixtures, 'app'>>,
  id: ScenarioId,
  options?: OpenScenarioOptions,
) {
  const spec = SCENARIOS[id];
  if (platform === 'web') {
    if (options?.clearScreen && typeof app.clearState === 'function') {
      await app.clearState();
    }
    const qs: string[] = [];
    if (options?.screen) {
      qs.push(`screen=${encodeURIComponent(options.screen)}`);
    }
    if (options?.screenParams) {
      for (const [k, v] of Object.entries(options.screenParams)) {
        qs.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
      }
    }
    const url = qs.length ? `${spec.webPath}?${qs.join('&')}` : spec.webPath;
    return app.open(url);
  }
  const paramsJson = options?.screenParams ? JSON.stringify(options.screenParams) : undefined;
  // Escape the punctuation encodeURIComponent leaves outside the CLI’s plain-word alphabet.
  const encodedParams =
    paramsJson && encodeURIComponent(paramsJson).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
  const launchArguments =
    platform === 'ios'
      ? [
          '-BakeE2EOpen',
          spec.screen,
          ...(spec.iosArgs ?? []),
          ...(options?.clearScreen ? ['-BakeE2EClearScreen', '1'] : []),
          ...(options?.screen ? ['-BakeE2EScreen', options.screen] : []),
          ...(encodedParams ? ['-BakeE2EScreenParamsEncoded', encodedParams] : []),
          ...(options?.holdHydration ? ['-BakeHydration', 'manual'] : []),
        ]
      : [
          '-e',
          'BakeE2ENoTransitions',
          '1',
          '--es',
          'open',
          spec.screen,
          ...(options?.clearScreen ? ['-e', 'BakeE2EClearScreen', '1'] : []),
          ...(options?.screen ? ['--es', 'BakeE2EScreen', options.screen] : []),
          ...(encodedParams ? ['--es', 'BakeE2EScreenParamsEncoded', encodedParams] : []),
          ...(options?.holdHydration ? ['--es', 'BakeHydration', 'manual'] : []),
        ];
  await device.openApp(platform === 'ios' ? BUNDLES.iosBrownfield : BUNDLES.androidBrownfield, {
    relaunch: true,
    launchArguments,
  });
}
