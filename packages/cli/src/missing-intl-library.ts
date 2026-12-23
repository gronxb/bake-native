import { INTL_INSTEAD } from '@bake-native/compiler';
import type { ZipEntry } from './aar-check.ts';

const LIBRARY = 'libbakeapp-intl.so';

/**
 * A bundle that uses the FormatJS `Intl` APIs loads `libbakeapp-intl.so` at the first use, and throws there when
 * the package does not have it. Says which APIs need it and on which ABIs it is missing; null when nothing is.
 *
 * `libs`: where the package keeps its libraries (`jni/`, `lib/`, `base/lib/`). `abis`: the ABIs it is built for;
 * for an AAR, those it has libraries for (none: the host decides, so no ABI has it).
 */
export function missingIntlLibrary(
  entries: ZipEntry[],
  libs: string,
  abis?: string[],
): { message: string; fix: string } | null {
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
  const names = [...apis].map((api) => `Intl.${api}`);
  return {
    message:
      `the app uses ${names.join(', ')}, which need ${LIBRARY}, and the package does not contain it` +
      `${missing.length ? ` for ${missing.join(', ')}` : ''}. The first use would throw on the phone`,
    fix:
      'bake cannot put this library into an Android package yet, so replace each use, also in installed packages. ' +
      [...apis].map((api) => `Intl.${api}: ${INTL_INSTEAD[api]}`).join('. '),
  };
}
