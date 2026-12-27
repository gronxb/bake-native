// An over-the-air update brings JavaScript, never a native part. `bake release check` must refuse an update that
// calls an `Intl` API, or needs a language, that the shipped binary does not have, on every native target.
import { releaseCheck, type IntlPlan } from '@bake-native/compiler';
import { describe, expect, test } from 'vitest';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';

/** `apis`: what bake.config.ts names. `uses`: what the code calls; an older bake does not write it. */
type Intl = IntlPlan & { uses?: string[] };

const version = '2.3.3-bake.1';
const shipped: Intl = { version, locales: ['ko', 'en'], apis: ['PluralRules'], uses: ['PluralRules'] };

describe.each(['ios', 'mac', 'windows', 'android'])('an update for %s', (target) => {
  const library = target === 'android' ? { library: 'libpay_intl.so' } : {};
  const pkg = resolveAppPackageConfig('/no-such-app', new Set(), { appId: 'com.acme.pay', name: 'Pay' });
  const bundle = (intl?: Intl) => ({
    target,
    hermesBytecode: 1,
    hostProtocol: 1,
    batchDigest: '',
    requires: {},
    ...(intl && { intl: { ...intl, ...library } }),
  });
  /** What the check says about `Intl` when `update` is to run in the binary that `binary` was built into. */
  const reasons = (update?: Intl, binary?: Intl): string[] =>
    releaseCheck(bundle(update), packageManifest(pkg, bundle(binary))).reasons.filter((r) => r.includes('Intl'));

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

  test('without `uses`, from an older bake, counts as one that calls every API it lists', () => {
    const { uses: _, ...older } = { ...shipped, apis: ['PluralRules', 'ListFormat'] };
    expect(reasons(older, shipped)).toEqual([expect.stringContaining('Intl.ListFormat')]);
  });

  test('runs when it names an API that the binary does not have, but does not call it', () => {
    expect(reasons({ ...shipped, apis: ['PluralRules', 'ListFormat'] }, shipped)).toEqual([]);
  });

  test('runs when the binary has everything, and when it calls no such API', () => {
    expect(reasons(shipped, shipped)).toEqual([]);
    expect(reasons(undefined, shipped)).toEqual([]);
    expect(reasons({ ...shipped, uses: [] })).toEqual([]);
  });
});
