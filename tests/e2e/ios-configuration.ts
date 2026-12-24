// How the iOS app under test is built: E2E_IOS_CONFIGURATION. Every script that builds the Brownfield app, or
// looks for a build of it, asks here, and every result names the form (`IOS_FORMS`).
//
//   Debug      the default, with the test hooks of the app (`#if DEBUG`: layout dump, held hydration, test font)
//   Optimized  xcodebuild's Release configuration with `DEBUG` defined: the optimizer of a user's app and the
//              hooks. Not a Release app: `#if DEBUG` code of the host is in it too.
//   Release    as in a user's app. It has no hooks, so only tests that need none can run on it.
import { join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;
export type IosConfiguration = 'Debug' | 'Optimized' | 'Release';

/** What a result says about its app. */
export const IOS_FORMS: Record<IosConfiguration, string> = {
  Debug: 'Debug',
  Optimized: 'optimized, DEBUG defined',
  Release: 'Release',
};

/** The Info.plist key in which the app says how it was built (examples/ios-brownfield/project.yml). */
export const CONFIGURATION_KEY = 'BakeBuildConfiguration';

export function iosConfiguration(env: Env = process.env): IosConfiguration {
  const value = env.E2E_IOS_CONFIGURATION?.trim() || 'Debug';
  if (!Object.hasOwn(IOS_FORMS, value))
    throw new Error(`E2E_IOS_CONFIGURATION is ${JSON.stringify(value)}: use Debug, Optimized or Release`);
  return value as IosConfiguration;
}

/** For a run that needs the test hooks of the app: a Release app has none. */
export function iosHooksConfiguration(env: Env = process.env): IosConfiguration {
  const configuration = iosConfiguration(env);
  if (configuration === 'Release')
    throw new Error(
      'E2E_IOS_CONFIGURATION is Release, and this run needs the test hooks of the app (#if DEBUG). Use Optimized: ' +
        'the same optimizer, with DEBUG defined.',
    );
  return configuration;
}

// Optimized and Release are both xcodebuild's Release. In one folder each would replace the other's app.
const folder = (derived: string, configuration: IosConfiguration) =>
  configuration === 'Optimized' ? `${derived}-optimized` : derived;

/** The xcodebuild arguments for a build into `derived`. `conditions`: more Swift compilation conditions. */
export function iosBuildArguments(
  derived: string,
  configuration: IosConfiguration = iosConfiguration(),
  conditions: string[] = [],
): string[] {
  const all = configuration === 'Optimized' ? ['DEBUG', ...conditions] : conditions;
  return [
    '-configuration',
    configuration === 'Debug' ? 'Debug' : 'Release',
    '-derivedDataPath',
    folder(derived, configuration),
    ...(all.length ? [`SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) ${all.join(' ')}`] : []),
  ];
}

/** The simulator app that a build into `derived` leaves. */
export function iosAppPath(
  derived: string,
  configuration: IosConfiguration = iosConfiguration(),
  joinPath: typeof join = join,
): string {
  const products = `${configuration === 'Debug' ? 'Debug' : 'Release'}-iphonesimulator`;
  return joinPath(folder(derived, configuration), 'Build', 'Products', products, 'iOSBrownfield.app');
}

/** The form an app has, from its CONFIGURATION_KEY: xcodebuild's configuration, then the compilation conditions. */
export function installedConfiguration(value: string): IosConfiguration | undefined {
  const [configuration, ...conditions] = value.trim().split(/\s+/);
  if (configuration === 'Debug') return 'Debug';
  if (configuration === 'Release') return conditions.includes('DEBUG') ? 'Optimized' : 'Release';
  return undefined;
}

/**
 * How the installed app says it was built, for the run's `app:` line. `installed` gives the value of
 * CONFIGURATION_KEY, `undefined` when there is no app, and '' for an app that does not say it. Throws when the
 * run asks for one form by name and another one is installed: its results would carry the wrong name.
 */
export function describeInstalledApp(installed: string | undefined, env: Env = process.env): string {
  const wanted = iosConfiguration(env);
  if (installed === undefined) return `not installed yet, this run installs: ${IOS_FORMS[wanted]}`;
  const found = installedConfiguration(installed);
  if (env.E2E_IOS_CONFIGURATION?.trim() && found !== wanted)
    throw new Error(
      `has ${found ? `another build of the app (${IOS_FORMS[found]})` : 'a build of the app that does not say how it was built'}` +
        `, and E2E_IOS_CONFIGURATION asks for ${wanted}. Build with the same variable and install that app.`,
    );
  return found ? IOS_FORMS[found] : 'NOT READ, the app does not say how it was built';
}
