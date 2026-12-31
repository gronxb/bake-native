// How one catalog screen opens on each kind of target: a URL on the web, launch arguments of the
// Brownfield host on iOS and Android, the example's own bundle on the desktop host.
import type { OpenScenarioOptions, ScenarioSpec } from '../scenarios.ts';
import { ANDROID_NO_TRANSITIONS, type LaunchPlan, unsupportedOnDesktop } from './launch.ts';

type Launchable = Pick<ScenarioSpec, 'screen' | 'webPath' | 'example' | 'iosArgs' | 'titleBar'>;

function webPath(spec: Launchable, options: OpenScenarioOptions): string {
  const query: string[] = [];
  if (options.screen) query.push(`screen=${encodeURIComponent(options.screen)}`);
  for (const [key, value] of Object.entries({ ...options.screenParams, ...options.props })) {
    query.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return query.length ? `${spec.webPath}?${query.join('&')}` : spec.webPath;
}

/** Screen parameters or root props as one word of agent-device's CLI: percent-encoded JSON. */
function encodedParams(params: Record<string, string> | undefined): string | undefined {
  if (!params) return undefined;
  // Escape the punctuation encodeURIComponent leaves outside the CLI’s plain-word alphabet.
  return encodeURIComponent(JSON.stringify(params)).replace(
    /[!'()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16),
  );
}

export function scenarioLaunchPlan(spec: Launchable, options: OpenScenarioOptions = {}): LaunchPlan {
  return {
    web: () => ({ path: webPath(spec, options), clearState: Boolean(options.clearScreen) }),
    ios: () => {
      const params = encodedParams(options.screenParams);
      const props = encodedParams(options.props);
      return [
        '-BakeE2EOpen',
        spec.screen,
        ...(spec.iosArgs ?? []),
        ...(options.clearScreen ? ['-BakeE2EClearScreen', '1'] : []),
        ...(options.screen ? ['-BakeE2EScreen', options.screen] : []),
        ...(params ? ['-BakeE2EScreenParamsEncoded', params] : []),
        ...(options.holdHydration ? ['-BakeHydration', 'manual'] : []),
        ...(options.allowHttpPrefetch ? ['-BakeAllowHttpPrefetch', '1'] : []),
        ...(options.fontScale !== undefined ? ['-BakeE2EFontScale', String(options.fontScale)] : []),
        ...(props ? ['-BakeE2EProps', props] : []),
      ];
    },
    android: () => {
      const params = encodedParams(options.screenParams);
      const props = encodedParams(options.props);
      return [
        ...ANDROID_NO_TRANSITIONS,
        '--es',
        'open',
        spec.screen,
        ...(options.clearScreen ? ['--es', 'BakeE2EClearScreen', '1'] : []),
        ...(options.screen ? ['--es', 'BakeE2EScreen', options.screen] : []),
        ...(params ? ['--es', 'BakeE2EScreenParamsEncoded', params] : []),
        ...(options.holdHydration ? ['--es', 'BakeHydration', 'manual'] : []),
        ...(options.allowHttpPrefetch ? ['--es', 'BakeAllowHttpPrefetch', '1'] : []),
        ...(options.fontScale !== undefined ? ['--es', 'BakeE2EFontScale', String(options.fontScale)] : []),
        ...(props ? ['--es', 'BakeE2EProps', props] : []),
      ];
    },
    desktop: () => {
      if (options.holdHydration) throw unsupportedOnDesktop('holdHydration');
      return {
        example: spec.example,
        ...(spec.titleBar ? { titleBar: spec.titleBar } : {}),
        screen: options.screen,
        params: options.screenParams,
        clearState: Boolean(options.clearScreen),
        ...(options.fontScale !== undefined ? { fontScale: options.fontScale } : {}),
        ...(options.colorScheme ? { colorScheme: options.colorScheme } : {}),
      };
    },
  };
}
