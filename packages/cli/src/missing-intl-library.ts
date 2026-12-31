import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTL_INSTEAD } from '@bake-native/compiler';
import type { ZipEntry } from './aar-check.ts';
import type { IntlUse } from './build-checks.ts';

const LIBRARY = 'libbakeapp-intl.so';

export interface MissingIntl {
  /** The `Intl` APIs that need the library, such as `PluralRules`. */
  apis: string[];
  /** The library's file name, and the ABIs it is missing for. */
  library: string;
}

/**
 * A bundle whose app names FormatJS `Intl` APIs loads a library at the first use, and has none of them when the package
 * does not have it: `libbakeapp-intl.so` for an app, or the library that a feature package's bundle names. Says
 * which APIs need it and on which ABIs it is missing; null when nothing is.
 *
 * `libs`: where the package keeps its libraries (`jni/`, `lib/`, `base/lib/`). `abis`: the ABIs it is built for;
 * for an AAR, those it has libraries for (none: the host decides, so no ABI has it).
 */
export function missingIntlLibrary(entries: ZipEntry[], libs: string, abis?: string[]): MissingIntl | null {
  const apis = new Set<string>();
  const libraries = new Set<string>();
  for (const e of entries) {
    if (!/^(?:base\/)?assets\/bakenative\/[^/]+\/manifest\.json$/.test(e.name)) continue;
    const { intl } = JSON.parse(e.data().toString('utf8'));
    for (const api of intl?.apis ?? []) apis.add(api);
    if (intl) libraries.add(intl.library ?? LIBRARY);
  }
  if (!apis.size) return null;
  const native = entries.filter((e) => e.name.startsWith(libs) && e.name.endsWith('.so')).map((e) => e.name);
  const built = abis ?? [...new Set(native.map((name) => name.slice(libs.length).split('/')[0]))].sort();
  for (const library of libraries) {
    const missing = built.filter((abi) => !native.includes(`${libs}${abi}/${library}`));
    if (built.length && !missing.length) continue;
    return { apis: [...apis], library: missing.length ? `${library} for ${missing.join(', ')}` : library };
  }
  return null;
}

/** What to write in place of each API. */
export const intlInstead = (apis: string[]): string =>
  apis.map((api) => `Intl.${api}: ${INTL_INSTEAD[api]}`).join('. ');

/** Where the source reads `api`, in brackets: up to three places, or nothing when none is known. */
export function intlPlaces(api: string, uses: IntlUse[]): string {
  const places = [...new Set(uses.filter((u) => u.api === api).map((u) => `${u.file}:${u.line}:${u.column}`))];
  const more = places.length > 3 ? ` and ${places.length - 3} more` : '';
  return places.length ? ` (${places.slice(0, 3).join(', ')}${more})` : '';
}

/**
 * Stops a command whose iOS output links no Intl library, when the bundle's manifest names an API: it would be
 * missing on the phone. `output`: what cannot hold the APIs.
 */
export function refuseIosIntl(command: string, output: string, bundleDir: string, uses: IntlUse[] = []): void {
  const file = join(bundleDir, 'manifest.json');
  const apis: string[] = (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).intl?.apis) || [];
  if (!apis.length) return;
  const names = apis.map((api) => `Intl.${api}${intlPlaces(api, uses)}`).join(', ');
  throw new Error(
    `${command}: \`intl\` in bake.config.ts names ${names}, and ${output} cannot hold these APIs yet. ` +
      `Take the names out of \`intl\` and replace each use, or keep a fallback after a \`typeof\` check. ${intlInstead(apis)}`,
  );
}

/** The build error for the app's developer: one line per API, with where the app reads it and what to write instead. */
export function missingIntlMessage({ apis, library }: MissingIntl, uses: IntlUse[] = []): string {
  const lines = apis.map(
    (api) =>
      `Intl.${api}${intlPlaces(api, uses)} does not work in an Android package yet. Instead: ${INTL_INSTEAD[api]}.`,
  );
  return `${lines.join('\n')}\nThe API would be missing on the phone, because bake cannot add the app's Intl library to the package (${library}).`;
}
