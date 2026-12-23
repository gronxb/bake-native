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
 * A bundle that uses the FormatJS `Intl` APIs loads `libbakeapp-intl.so` at the first use, and throws there when
 * the package does not have it. Says which APIs need it and on which ABIs it is missing; null when nothing is.
 *
 * `libs`: where the package keeps its libraries (`jni/`, `lib/`, `base/lib/`). `abis`: the ABIs it is built for;
 * for an AAR, those it has libraries for (none: the host decides, so no ABI has it).
 */
export function missingIntlLibrary(entries: ZipEntry[], libs: string, abis?: string[]): MissingIntl | null {
  const apis = new Set<string>();
  for (const e of entries) {
    if (!/^(?:base\/)?assets\/bakenative\/[^/]+\/manifest\.json$/.test(e.name)) continue;
    for (const api of JSON.parse(e.data().toString('utf8')).intl?.apis ?? []) apis.add(api);
  }
  if (!apis.size) return null;
  const native = entries.filter((e) => e.name.startsWith(libs) && e.name.endsWith('.so')).map((e) => e.name);
  const built = abis ?? [...new Set(native.map((name) => name.slice(libs.length).split('/')[0]))].sort();
  const missing = built.filter((abi) => !native.includes(`${libs}${abi}/${LIBRARY}`));
  if (built.length && !missing.length) return null;
  return { apis: [...apis], library: missing.length ? `${LIBRARY} for ${missing.join(', ')}` : LIBRARY };
}

/** What to write in place of each API. */
export const intlInstead = (apis: string[]): string =>
  apis.map((api) => `Intl.${api}: ${INTL_INSTEAD[api]}`).join('. ');

/** The build error for the app's developer: one line per API, with where the app reads it and what to write instead. */
export function missingIntlMessage(
  { apis, library }: MissingIntl,
  platform: 'Android' | 'iOS',
  uses: IntlUse[] = [],
): string {
  const lines = apis.map((api) => {
    const places = [...new Set(uses.filter((u) => u.api === api).map((u) => `${u.file}:${u.line}:${u.column}`))];
    const more = places.length > 3 ? ` and ${places.length - 3} more` : '';
    const where = places.length ? ` (${places.slice(0, 3).join(', ')}${more})` : '';
    return `Intl.${api}${where} does not work in an ${platform} package yet. Instead: ${INTL_INSTEAD[api]}.`;
  });
  return `${lines.join('\n')}\nThe first use would throw on the phone, because bake cannot add the app's Intl library to the package (${library}).`;
}
