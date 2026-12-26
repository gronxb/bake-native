// Which build of the brownfield app the iOS leg runs. Several lanes may share one simulator, and the
// app has one bundle id: another lane's install replaces this run's app, and every cell after it
// fails for a reason that has nothing to do with the code (the catalog app has no test variants).
// build.ts writes a stamp into the app's bundle (App/OctaneBundle) and keeps the same stamp next
// to the build; the iOS leg reads the installed app's stamp before the run and before each cell's
// launch and stops at once when they differ.
import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { simctlArgs } from '@bake-native/testing/simctl';
import { IOS_FORMS, type IosConfiguration } from '../ios-configuration.ts';
import { out } from './variants.ts';

/** The last iOS build's stamp, kept next to the build (tests/e2e/.out/parity5). */
export const IOS_APP_STAMP = join(out, 'ios-app-stamp.txt');

/** The stamp inside the app (App/OctaneBundle/<STAMP>). */
export const STAMP = 'parity5-build.txt';

/** A new stamp: when, which process, random bytes (unique per build), and how the app is built. */
export function newStamp(configuration: IosConfiguration = 'Debug') {
  return `${new Date().toISOString()} pid ${process.pid} ${randomBytes(8).toString('hex')} ${configuration}`;
}

/** How the app with this stamp was built, for the cell's report. */
export function stampedConfiguration(stamp: string): string {
  return IOS_FORMS[stamp.trim().split(' ').at(-1) as IosConfiguration] ?? 'not named';
}

/** Writes `stamp` into the app's bundle directory and to `expectedFile` (kept with the build). */
export function writeStamp(bundleDir, expectedFile, stamp = newStamp()) {
  writeFileSync(join(bundleDir, STAMP), stamp);
  writeFileSync(expectedFile, stamp);
  return stamp;
}

/** The stamp of the app installed on simulator `udid` (null: not installed, or built without one). */
export function installedStamp(
  udid: string,
  bundleId: string,
  exec: (file: string, args: string[], options: ExecFileSyncOptionsWithStringEncoding) => string = execFileSync,
) {
  let app;
  try {
    app = exec('xcrun', simctlArgs('get_app_container', udid, bundleId, 'app'), {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return null;
  }
  const f = join(app, 'OctaneBundle', STAMP);
  return existsSync(f) ? readFileSync(f, 'utf8') : null;
}

/** Throws when the installed app is not the build `expectedFile` names (its stamp differs or is missing). */
export function checkInstalled(udid, bundleId, expectedFile, read = installedStamp) {
  if (!existsSync(expectedFile))
    throw new Error(`no app stamp at ${expectedFile}: build the iOS app first (parity5/build.ts --targets ios)`);
  const want = readFileSync(expectedFile, 'utf8');
  const got = read(udid, bundleId);
  if (got !== want) {
    throw new Error(
      `the app installed on ${udid} is not this run's build (installed: ${got ?? 'no parity5 stamp'}; built: ${want}). ` +
        'Another run replaced it (the same bundle id); stopped. Install this build again (parity5/build.ts --targets ios) ' +
        'and keep the simulator to one run at a time.',
    );
  }
  return want;
}
