// How the iOS app under test is built: E2E_IOS_CONFIGURATION, `Debug` (the default) or `Release`. Every script
// that builds the Brownfield app, or looks for a build of it, asks here.
//
// Release means optimized as in a user's app. It still has the test hooks of the app (`#if DEBUG`: the layout
// dump, held hydration, the test font), because the tests cannot measure a screen without them.
import { join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;
export type IosConfiguration = 'Debug' | 'Release';

/** The Info.plist key in which the app says how it was built (examples/ios-brownfield/project.yml). */
export const CONFIGURATION_KEY = 'BakeBuildConfiguration';

export function iosConfiguration(env: Env = process.env): IosConfiguration {
  const value = env.E2E_IOS_CONFIGURATION?.trim() || 'Debug';
  if (value !== 'Debug' && value !== 'Release')
    throw new Error(`E2E_IOS_CONFIGURATION is ${JSON.stringify(value)}: use Debug or Release`);
  return value;
}

/** The xcodebuild arguments of the configuration. `conditions`: more Swift compilation conditions. */
export function iosBuildArguments(env: Env = process.env, conditions: string[] = []): string[] {
  const configuration = iosConfiguration(env);
  const all = configuration === 'Release' ? ['DEBUG', ...conditions] : conditions;
  return [
    '-configuration',
    configuration,
    ...(all.length ? [`SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) ${all.join(' ')}`] : []),
  ];
}

/** The simulator app that a build into `derived` leaves. */
export function iosAppPath(derived: string, env: Env = process.env, joinPath: typeof join = join): string {
  return joinPath(derived, 'Build', 'Products', `${iosConfiguration(env)}-iphonesimulator`, 'iOSBrownfield.app');
}

/**
 * How the installed app says it was built, for the run's `app:` line. `installed` gives the value of
 * CONFIGURATION_KEY, `undefined` when there is no app, and '' for an app that does not say it. Throws when the
 * run asks for one configuration by name and another one is installed: its results would carry the wrong name.
 */
export function describeInstalledApp(installed: string | undefined, env: Env = process.env): string {
  const wanted = iosConfiguration(env);
  if (installed === undefined) return `not installed yet, this run installs a ${wanted} build`;
  const named = !!env.E2E_IOS_CONFIGURATION?.trim();
  if (named && installed !== wanted)
    throw new Error(
      `has ${installed ? `a ${installed} build` : 'a build that does not name its configuration'} of the app, and ` +
        `E2E_IOS_CONFIGURATION asks for ${wanted}. Build with the same variable and install that app.`,
    );
  return installed || 'NOT READ, the app does not name its configuration';
}
