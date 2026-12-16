import { object } from '@optique/core/constructs';
import { message } from '@optique/core/message';
import { optional, withDefault } from '@optique/core/modifiers';
import { argument, command, constant, flag, option } from '@optique/core/primitives';
import { choice, integer, string } from '@optique/core/valueparser';
import type { MobileTarget } from '../src/mobile-selection.ts';
import { RUN_PLATFORMS } from '../src/run-options.ts';

const text = (metavar: NonNullable<Parameters<typeof string>[0]>['metavar']) => string({ metavar });
const platform = choice(['ios', 'android'] as const, { metavar: 'PLATFORM' });
const runPlatform = choice(RUN_PLATFORMS, { metavar: 'PLATFORM' });
const targetOptions = {
  platform: optional(argument(platform, { description: message`Choose ios or android.` })),
  target: optional(
    option('-t', '--target', platform, { description: message`Platform instead of a positional argument.` }),
  ),
};
const runTargetOptions = {
  platform: optional(
    argument(runPlatform, { description: message`Choose ios, android, mac (or macos), windows, or web.` }),
  ),
  target: optional(
    option('-t', '--target', runPlatform, { description: message`Platform instead of a positional argument.` }),
  ),
};
const device = withDefault(flag('--device', { description: message`Use a physical device.` }), false);
const team = optional(option('--team', text('TEAM'), { description: message`Apple development team ID for signing.` }));
const bakenative = optional(
  option('--bakenative', text('PATH'), { description: message`BakeNative source checkout.` }),
);
const release = withDefault(flag('--release', { description: message`Build in Release mode.` }), false);
export const runOptions = {
  ...runTargetOptions,
  device,
  team,
  bakenative,
  release,
  host: optional(
    option('--host', text('PATH'), {
      description: message`Desktop (mac, windows): run an existing debug host binary or .app instead of building.`,
    }),
  ),
  port: optional(
    option('--port', integer({ min: 0, max: 65535, metavar: 'PORT' }), {
      description: message`Web: port of the dev or release preview server (default: 5180; 0: any free port).`,
    }),
  ),
  session: optional(
    option('--session', text('SESSION'), {
      description: message`Install and launch once on an open agent-device simulator or emulator session.`,
    }),
  ),
  simulator: optional(option('--simulator', text('NAME'), { description: message`iOS simulator name.` })),
  emulator: optional(option('--emulator', text('AVD'), { description: message`Android virtual device name.` })),
  udid: optional(option('--udid', text('UDID'), { description: message`Exact iOS device or simulator identifier.` })),
  serial: optional(
    option('--serial', text('SERIAL'), { description: message`Exact Android device or emulator serial.` }),
  ),
  noDev: withDefault(
    flag('--no-dev', { description: message`Launch once without watching files. Implied by --release.` }),
    false,
  ),
};
const standalone = withDefault(
  flag('--standalone', { description: message`Compile a standalone app without installing it.` }),
  false,
);
const embedded = withDefault(
  flag('--embedded', { description: message`Export an embedded feature (default).` }),
  false,
);
const name = optional(option('--name', text('PRODUCT'), { description: message`Feature product name.` }));
export const featureOptions = { embedded, name };
export const iosOptions = {
  ...featureOptions,
  standalone,
  release,
  bakenative,
  device,
  team,
  simulator: withDefault(
    flag('--simulator', { description: message`Build for the iOS Simulator (default for standalone).` }),
    false,
  ),
  ipa: withDefault(flag('--ipa', { description: message`Archive and export a signed iOS app.` }), false),
  exportOptions: optional(option('--export-options', text('PLIST'))),
  authKeyPath: optional(
    option('--auth-key-path', text('PATH'), {
      description: message`App Store Connect API key (.p8) path for xcodebuild.`,
    }),
  ),
  authKeyId: optional(
    option('--auth-key-id', text('ID'), {
      description: message`App Store Connect API key ID for xcodebuild.`,
    }),
  ),
  authKeyIssuerId: optional(
    option('--auth-key-issuer-id', text('UUID'), {
      description: message`App Store Connect API issuer ID for xcodebuild.`,
    }),
  ),
  embedRuntime: withDefault(
    flag('--embed-runtime', { description: message`Build a SwiftPM package with the runtime inside the feature.` }),
    false,
  ),
};
export const androidOptions = {
  ...featureOptions,
  standalone,
  release,
  bakenative,
  apk: withDefault(flag('--apk', { description: message`Build an APK (default for standalone).` }), false),
  aab: withDefault(flag('--aab', { description: message`Build an Android App Bundle.` }), false),
};
const queryOptions = { ...targetOptions, json: withDefault(flag('--json'), false) };
export const devices = command('devices', object({ command: constant('devices'), ...queryOptions }), {
  brief: message`List iOS and Android devices, simulators and emulators.`,
});
export const doctor = command(
  'doctor',
  object({
    command: constant('doctor'),
    ...queryOptions,
    root: withDefault(option('--root', text('PATH')), '.'),
  }),
  { brief: message`Check the native build tools and mobile runtime.` },
);

export function mobileTarget(input: { platform?: MobileTarget; target?: MobileTarget }) {
  if (input.platform && input.target) throw new Error('Specify the platform once, by name or --target.');
  return input.platform ?? input.target;
}

// Keep subcommand help and validation identical for positional and -t spellings.
export function packageArgs(args: string[]): string[] {
  if (args[0] !== 'package') return args;
  const tail = args.slice(1);
  const index = tail[0] === '--standalone' ? 1 : 0;
  if (tail[index] === '--target' || tail[index] === '-t') {
    const target = tail[index + 1];
    if (!['ios', 'android', 'mac', 'windows', 'ios,android', 'android,ios'].includes(target)) return args;
    tail.splice(index, 2);
    tail.unshift(target);
  }
  if (tail[0] === 'android,ios') tail[0] = 'ios,android';
  if (['mac', 'windows'].includes(tail[0]) && tail.includes('--standalone')) {
    tail.splice(tail.indexOf('--standalone'), 1);
    tail.unshift('desktop', '--target');
  }
  return ['package', ...tail];
}
