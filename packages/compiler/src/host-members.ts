// The members of the built-in native modules, by target. An over-the-air update brings JavaScript only, so
// `bake release check` compares the members that an update calls with those that the installed app has.

/** By module, the names of its members, sorted. */
export type ModuleMembers = Readonly<Record<string, readonly string[]>>;

const CLIPBOARD = ['getString', 'readText', 'setString', 'writeText'];
const CRYPTO = ['aesGcmDecrypt', 'aesGcmDecryptAsync', 'aesGcmEncrypt', 'aesGcmEncryptAsync'];
const DIALOGS = ['alert', 'canPresentAlert', 'confirm', 'dismissAlert', 'prompt', 'showAlert'];
const PLATFORM = ['delay', 'getOS', 'info'];
const STORAGE = [
  'get',
  'getItem',
  'getItemSync',
  'remove',
  'removeItem',
  'removeItemSync',
  'set',
  'setItem',
  'setItemSync',
];

const PHONE = {
  BakeDialogs: DIALOGS,
  BakeViews: ['isRegistered'],
  Clipboard: CLIPBOARD,
  Crypto: CRYPTO,
  Haptics: ['impact', 'notification', 'selection'],
  HttpStream: ['abort', 'open'],
  Keyboard: ['dismiss', 'getHeight', 'isVisible'],
  Platform: PLATFORM,
  Share: ['share'],
  WebSocket: ['cancel', 'close', 'open', 'send'],
};

const DESKTOP: ModuleMembers = {
  BakeDialogs: ['alert', 'canPresentAlert', 'confirm', 'dismissAlert', 'pickImages', 'prompt', 'showAlert'],
  Clipboard: CLIPBOARD,
  HttpStream: ['abort', 'open'],
  Linking: ['canOpenURL', 'getInitialURL', 'getInitialURLSync', 'openURL'],
  Platform: PLATFORM,
  Share: ['share'],
  Storage: ['get', 'getItem', 'keys', 'set', 'setItem'],
};

/**
 * What an app from 0.13.0 has. Such a package does not list its members. NEVER change this list: those apps are
 * installed. Read from the hosts at tag v0.13.0:
 * - ios: native/uikit/Sources/BakeUIKitHostModules.swift, `invokeModule`
 * - android: native/android/bakenative/src/main/kotlin/com/bakenative/BakeViewHostModules.kt
 * - mac, windows: native/rust/crates/bake-host-gpui/src/host/runtime/hermes.rs, `DESKTOP_BUILTIN_MODULES`
 */
export const MEMBERS_0_13_0: Readonly<Record<string, ModuleMembers>> = {
  ios: { ...PHONE, Linking: ['canOpenURL', 'getInitialURL', 'openSettings', 'openURL'], Storage: STORAGE },
  android: {
    ...PHONE,
    BakeCloseRequest: ['exitApp', 'setHasTargets'],
    Linking: [
      'canOpenURL',
      'getInitialURL',
      'getInitialURLSync',
      'openNotificationSettings',
      'openSettings',
      'openURL',
    ],
    Storage: ['clear', ...STORAGE.slice(0, 3), 'keys', ...STORAGE.slice(3)],
  },
  mac: DESKTOP,
  windows: DESKTOP,
};

/** Members that a host got after 0.13.0. Add a new member here; packages/cli/test/host-members.test.ts reads the hosts. */
export const MEMBERS_SINCE_0_13_0: Readonly<Record<string, ModuleMembers>> = {};

/** `a` and `b` together. */
export function joinMembers(a: ModuleMembers, b: ModuleMembers = {}): Record<string, string[]> {
  const names = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return Object.fromEntries(names.map((name) => [name, [...new Set([...(a[name] ?? []), ...(b[name] ?? [])])].sort()]));
}

/** What the hosts of this toolchain have on `target`: `provides.moduleMembers` of a package. */
export const hostMembers = (target: string): Record<string, string[]> =>
  joinMembers(MEMBERS_0_13_0[target] ?? {}, MEMBERS_SINCE_0_13_0[target]);

/**
 * What `target` got after 0.13.0, for a bundle that can run in such an app (`__BAKE_NEW_MEMBERS__`). `brings`: whether
 * the app has the member of its own. Its copy of `Linking` can have one that ours got later.
 */
export function newMembers(
  target: string,
  brings: (module: string, member: string) => boolean,
  since: Readonly<Record<string, ModuleMembers>> = MEMBERS_SINCE_0_13_0,
): ModuleMembers {
  const later = Object.entries(since[target] ?? {}).map(([module, members]) => {
    return [module, members.filter((member) => !brings(module, member))] as const;
  });
  return Object.fromEntries(later.filter(([, members]) => members.length));
}

/** A place whose call does not name the member. `requires.moduleMembers` then holds all members of the module. */
export interface UnclearMember {
  module: string;
  file: string;
  line: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Why a bundle for `target` that needs `requires` cannot run in a package that has `provided`, one line per member. */
export function missingMembers(
  target: unknown,
  requires: { moduleMembers?: unknown; unclearMembers?: unknown },
  provided: unknown,
): string[] {
  const have = isObject(provided) ? provided : MEMBERS_0_13_0[String(target)];
  if (!have || !isObject(requires.moduleMembers)) return [];
  const unclear = Array.isArray(requires.unclearMembers) ? (requires.unclearMembers as UnclearMember[]) : [];
  return Object.entries(requires.moduleMembers).flatMap(([module, wanted]) => {
    const missing = names(wanted).filter((member) => !names(have[module]).includes(member));
    if (!missing.length) return [];
    return [
      ...missing.map((member) => `\`${module}.${member}\`: the package does not have it`),
      ...unclear
        .filter((place) => place.module === module)
        .map(
          ({ file, line }) =>
            `${file}:${line} does not say which member of \`${module}\` it calls, so every member counts. ` +
            `Write the member's name there, for example \`${module}.${names(have[module])[0] ?? missing[0]}\``,
        ),
    ];
  });
}
