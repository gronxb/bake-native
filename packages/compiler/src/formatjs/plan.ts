import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { intlUses } from '../intl.ts';

// Keep the four built-in APIs and their prototype methods on the OS implementation.
export const INTL_EXTENSIONS: readonly string[] = [
  'supportedValuesOf',
  'Locale',
  'PluralRules',
  'ListFormat',
  'DisplayNames',
  'Segmenter',
  'RelativeTimeFormat',
  'DurationFormat',
];
export const sdkVersion = '2.3.3';
export const version = `${sdkVersion}-bake.1`;

export interface IntlPlan {
  version: string;
  locales: string[];
  /** What `intl` in bake.config.ts names: the binary holds these. */
  apis: string[];
  /** The named APIs that the code calls: an update runs only in a binary that has them. An older bake wrote none. */
  uses?: string[];
  /** The file name of the library that has them, for a feature package. An app's own library has a fixed name. */
  library?: string;
}

export interface IntlLink extends IntlPlan {
  sdk: string;
  packs: { kind: string; locale: string; tags: string[]; json: string }[];
}

export function formatjsEnabled(target: string, locales?: string[]): boolean {
  return !!locales?.length && ['ios', 'mac', 'android', 'windows'].includes(target);
}

export function isExtension(name: string): boolean {
  return INTL_EXTENSIONS.includes(name);
}

/** Match CLDR tags, preserving the script implied by regions such as zh-TW. */
export function localeCandidates(tag: string): string[] {
  const locale = new Intl.Locale(tag);
  const { language, script, region } = locale.maximize();
  return [
    ...new Set([
      locale.baseName,
      `${language}-${script}-${region}`,
      `${language}-${script}`,
      locale.minimize().baseName,
      language,
    ]),
  ];
}

/** `named`: `intl` of bake.config.ts. `programs`: the final chunks, also the lazy ones, without unused imports. */
export function intlPlan(programs: any[], locales: string[], named: readonly string[]): IntlPlan | undefined {
  const apis = INTL_EXTENSIONS.filter((name) => named.includes(name));
  if (!apis.length) return;
  const called = new Set(programs.flatMap((p) => intlUses(p)).map((u) => u.name));
  const uses = apis.filter((name) => called.has(name));
  return { version, locales: Intl.getCanonicalLocales(locales), apis, uses };
}

/** What a binary built with `plan` holds, whatever its own code calls. */
export function heldIntl(plan: IntlPlan | undefined): IntlPlan {
  if (!plan) return { version, locales: [], apis: [] };
  const { uses: _, ...held } = plan;
  return held;
}

export function mergeIntlPlans(plans: IntlPlan[]): IntlPlan | undefined {
  if (!plans.length) return;
  for (const p of plans) {
    if (
      p.version !== version ||
      !Array.isArray(p.apis) ||
      !p.apis.length ||
      !p.apis.every(isExtension) ||
      !Array.isArray(p.locales) ||
      !p.locales.length ||
      p.locales.some((l) => typeof l !== 'string')
    )
      throw new Error('Invalid or incompatible FormatJS requirements. Rebuild the bundle.');
  }
  const apis = INTL_EXTENSIONS.filter((name) => plans.some((p) => p.apis.includes(name)));
  return { version, locales: Intl.getCanonicalLocales(plans.flatMap((p) => p.locales)), apis };
}

// SwiftPM needs an XCFramework to distinguish the two arm64 iOS slices.
export function iosIntlArchive(link: IntlLink, out: string): string {
  const name = 'FormatJSRust.xcframework';
  const folder = `FormatJS-${link.version}-ios`;
  const dest = join(out, folder, name);
  if (!existsSync(dest)) {
    const slices = ['aarch64-apple-ios', 'aarch64-apple-ios-sim'];
    mkdirSync(join(out, folder), { recursive: true });
    const tmp = mkdtempSync(join(out, '.formatjs-'));
    try {
      const args = slices.flatMap((s) => ['-library', join(link.sdk, 'lib', s, 'libformatjs_intl_hermes.a')]);
      execFileSync('xcodebuild', ['-create-xcframework', ...args, '-output', join(tmp, name)]);
      renameSync(join(tmp, name), dest);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return `${folder}/${name}`;
}

const stem = (api: string) => (api === 'supportedValuesOf' ? 'supported_values' : api.toLowerCase());
export function intlSources(plan: IntlPlan): string[] {
  return plan.apis.map((api) => `${stem(api)}.cpp`);
}

// The resumable shell runs before any application chunk. Leave each adapter and
// its registry cold until a QRL, app-main or a lazy route actually reads the API.
export function intlBootstrap(link: IntlPlan): string {
  const args = [link.version, link.locales, link.apis, ...(link.library ? [link.library] : [])];
  return `if (!globalThis.__bnPrepareIntl) throw new Error("Rebuild the native host with FormatJS support");
globalThis.__bnPrepareIntl(${args.map((arg) => JSON.stringify(arg)).join(',')});\n`;
}
