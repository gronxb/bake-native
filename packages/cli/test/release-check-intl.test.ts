// An over-the-air update brings JavaScript, never a native part. `bake release check` must refuse an update that
// calls an `Intl` API, or needs a language, that the shipped binary does not have, on every native target.
import { releaseCheck, REQUIRES_FORMAT, RUNTIME_PROVIDES, type IntlPlan } from '@bake-native/compiler';
import { describe, expect, test } from 'vitest';
import { buildDesktopPackageManifest } from '../src/desktop-updates.ts';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';

const version = '2.3.3-bake.1';
const shipped: IntlPlan = { version, locales: ['ko', 'en'], apis: ['PluralRules'], uses: ['PluralRules'] };

describe.each(['ios', 'mac', 'windows', 'android'])('an update for %s', (target) => {
  const library = target === 'android' ? { library: 'libpay_intl.so' } : {};
  const pkg = resolveAppPackageConfig('/no-such-app', new Set(), { appId: 'com.acme.pay', name: 'Pay' });
  const bundle = (intl?: IntlPlan) => ({
    target,
    hermesBytecode: 1,
    hostProtocol: RUNTIME_PROVIDES.hostProtocol,
    batchDigest: '',
    requires: {},
    ...(intl && { intl: { ...intl, ...library } }),
  });
  /** The manifest that a package built from this bundle holds: `bake build` writes another one for a desktop app. */
  const packaged = (bundleManifest: ReturnType<typeof bundle>) =>
    target === 'mac' || target === 'windows'
      ? buildDesktopPackageManifest({
          id: 'com.acme.pay',
          name: 'Pay',
          version: '1.0.0',
          target,
          arch: 'arm64',
          bundleManifest,
        })
      : packageManifest(pkg, bundleManifest);
  /** What the check says about `Intl` when `update` is to run in the binary that `binary` was built into. */
  const reasons = (update?: IntlPlan, binary?: IntlPlan): string[] =>
    releaseCheck(bundle(update), packaged(bundle(binary))).reasons.filter((r) => r.includes('Intl'));

  test('is refused when it calls an API that the binary does not have', () => {
    expect(reasons({ ...shipped, apis: ['PluralRules', 'ListFormat'], uses: ['ListFormat'] }, shipped)).toEqual([
      expect.stringContaining('Intl.ListFormat'),
    ]);
  });

  test('is refused when the binary has none of these APIs', () => {
    expect(reasons(shipped)).toEqual([expect.stringContaining('Intl.PluralRules')]);
  });

  test('is refused when the binary has no data for one of its languages', () => {
    expect(reasons({ ...shipped, locales: ['ko', 'fr'] }, shipped)).toEqual([expect.stringContaining('fr')]);
  });

  test('is refused when it was built for another version of the APIs', () => {
    expect(reasons({ ...shipped, version: '9' }, shipped)).toEqual([expect.stringContaining('9')]);
  });

  // The binary's installer compares version and languages before it looks for the API, so a `typeof` check throws too.
  test.each([['PluralRules'], ['ListFormat']])(
    'is refused for a language or a version when it only asks for %s',
    (api) => {
      const asks = { ...shipped, apis: [api], uses: [] };
      expect(reasons({ ...asks, locales: ['ko', 'fr'] }, shipped)).toEqual([expect.stringContaining('fr')]);
      expect(reasons({ ...asks, version: '9' }, shipped)).toEqual([expect.stringContaining('9')]);
      expect(reasons(asks, shipped)).toEqual([]);
    },
  );

  test('runs with a new language when it calls no API and the binary has no library to ask', () => {
    expect(reasons({ ...shipped, locales: ['ko', 'fr'], uses: [] })).toEqual([]);
  });

  test('without `uses`, from an older bake, counts as one that calls every API it lists', () => {
    const { uses: _, ...older } = { ...shipped, apis: ['PluralRules', 'ListFormat'] };
    expect(reasons(older, shipped)).toEqual([expect.stringContaining('Intl.ListFormat')]);
  });

  test('is refused for every API it names when the package, from an older bake, does not say what it has', () => {
    const { provides, ...pkgManifest } = packaged(bundle(shipped));
    const { intl: _, ...silent } = provides;
    const { reasons } = releaseCheck(bundle({ ...shipped, uses: [] }), { ...pkgManifest, provides: silent });
    expect(reasons.filter((r) => r.includes('Intl'))).toEqual([expect.stringContaining('Intl.PluralRules')]);
  });

  test('runs when it names an API that the binary does not have, but does not call it', () => {
    expect(reasons({ ...shipped, apis: ['PluralRules', 'ListFormat'] }, shipped)).toEqual([]);
  });

  test('is refused by a binary of 0.13.0, which throws for an API that it does not have', () => {
    const { provides, ...pkgManifest } = packaged(bundle(shipped));
    const runtime = { ...provides.runtime, globals: provides.runtime.globals.filter((g: string) => g !== 'intl-apis') };
    const update = { ...bundle(shipped), requires: { format: REQUIRES_FORMAT, globals: ['intl-apis'] } };
    const refused = releaseCheck(update, { ...pkgManifest, provides: { ...provides, runtime } });
    expect(refused.reasons.filter((r) => r.includes('intl-apis'))).toHaveLength(1);
    const runs = releaseCheck(update, { ...pkgManifest, provides });
    expect(runs.reasons.filter((r) => r.includes('intl-apis'))).toEqual([]);
  });

  test('runs when the binary has everything, and when it calls no such API', () => {
    expect(reasons(shipped, shipped)).toEqual([]);
    expect(reasons(undefined, shipped)).toEqual([]);
    expect(reasons({ ...shipped, uses: [] })).toEqual([]);
  });
});
