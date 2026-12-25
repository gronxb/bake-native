import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

// The names Android 9 (ICU 60) lists for languages with more than one script, and three without one.
const ANDROID_9 =
  `az az_Cyrl az_Cyrl_AZ az_Latn az_Latn_AZ en en_US ko ko_KR pa pa_Arab pa_Arab_PK pa_Guru pa_Guru_IN sr sr_Cyrl
sr_Cyrl_BA sr_Cyrl_ME sr_Cyrl_RS sr_Cyrl_XK sr_Latn sr_Latn_BA sr_Latn_ME sr_Latn_RS sr_Latn_XK uz uz_Arab uz_Arab_AF uz_Cyrl uz_Cyrl_UZ
uz_Latn uz_Latn_UZ yue yue_Hans yue_Hans_CN yue_Hant yue_Hant_HK zh zh_Hans zh_Hans_CN zh_Hans_HK zh_Hans_MO zh_Hans_SG zh_Hant zh_Hant_HK
zh_Hant_MO zh_Hant_TW`.split(/\s+/);
const WITH_SCRIPT = /^(\w+)-\w{4}-(\w+)$/;
const tags = ANDROID_9.map((name) => name.replaceAll('_', '-'));
const short = [...new Set(tags.filter((tag) => WITH_SCRIPT.test(tag)).map((tag) => tag.replace(WITH_SCRIPT, '$1-$2')))];
const likely = (tag: string) => new Intl.Locale(tag).maximize().baseName;

// PlatformIntlBake.cpp is not built for Windows hosts here: Hermes' own Windows build compiles the same header.
describe.skipIf(process.platform === 'win32')('the locales of Hermes’ Intl backend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-intl-locales-'));
  const program = join(dir, 'check');
  /** The finished list, for each locale the name the app sees and the one ICU gets, and the names the system was asked for. */
  const ask = (names: string[], locales: string[] = [], likelyNames = short.map(likely), user = 'en-US') => {
    const input = [names.join(' '), likelyNames.join(' '), user, ...locales].join('\n');
    const [list, ...answers] = execFileSync(program, { input, encoding: 'utf8' }).split('\n');
    const pairs = answers.slice(0, locales.length).map((answer) => answer.split(' '));
    return {
      list: list.trim().split(' '),
      seen: pairs.map((pair) => pair[0]),
      icu: pairs.map((pair) => pair[1]),
      asked: answers[locales.length].split(' ').filter(Boolean),
    };
  };

  beforeAll(() => {
    const source = join(import.meta.dirname, 'bake_intl_locales_check.cpp');
    execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', source, '-o', program]);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // ECMA-402, Internal slots of Service Constructors: "each element with a language subtag and a script subtag and a region
  // subtag must be accompanied by another element consisting of only the same language subtag and region subtag".
  test('a locale with a script is there without it too, once, whatever the order of the list', () => {
    expect(short).toEqual(
      expect.arrayContaining(['zh-CN', 'zh-TW', 'zh-HK', 'sr-RS', 'uz-UZ', 'uz-AF', 'az-AZ', 'pa-PK', 'pa-IN']),
    );
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) {
      const { list } = ask(names);
      // The device's own names stay first: no other locale is found later than before.
      expect(list).toEqual([...names.map((name) => name.replaceAll('_', '-')), ...short.toSorted()]);
    }
  });

  test('the app sees the name it asked for, as in Chromium, and never the script we added', () => {
    const locales = [...short, 'ko-KR', 'en-US', 'zh-Hant', 'zh-Hant-TW', 'zh-Hans-HK', 'sr-Latn', 'sr-Latn-RS'];
    const asked = [...locales, 'zh-CN-u-nu-hanidec', 'zh-TW-u-nu-hanidec', 'ko-US', 'zh-Hant-US'];
    const chromium = asked.map((tag) => new Intl.NumberFormat(tag).resolvedOptions().locale);
    expect(chromium.slice(0, locales.length)).toEqual(locales);
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) expect(ask(names, asked).seen).toEqual(chromium);
  });

  test('ICU gets an added name with its likely script and with every extension, and any other name as it is', () => {
    const same = ['ko-KR', 'en-US', 'zh', 'zh-Hant', 'zh-Hans-HK', 'sr-Latn', 'sr-Latn-RS', 'zh-Hant-TW-u-co-pinyin'];
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) {
      expect(ask(names, short).icu).toEqual(short.map(likely));
      expect(ask(names, ['zh-TW', 'zh-HK', 'zh-CN', 'sr-RS', 'sr-ME', 'pa-PK', 'uz-AF']).icu).toEqual([
        'zh-Hant-TW',
        'zh-Hant-HK',
        'zh-Hans-CN',
        'sr-Cyrl-RS',
        'sr-Latn-ME',
        'pa-Arab-PK',
        'uz-Arab-AF',
      ]);
      expect(ask(names, ['zh-TW-u-co-pinyin', 'zh-TW-u-nu-hanidec', 'zh-HK-u-ca-roc-nu-latn'])).toMatchObject({
        seen: ['zh-TW-u-co-pinyin', 'zh-TW-u-nu-hanidec', 'zh-HK-u-ca-roc-nu-latn'],
        icu: ['zh-Hant-TW-u-co-pinyin', 'zh-Hant-TW-u-nu-hanidec', 'zh-Hant-HK-u-ca-roc-nu-latn'],
      });
      expect(ask(names, same).icu).toEqual(same);
    }
  });

  // The first question loads ICU's table of likely subtags, in the process of an app that formats its first price.
  test('the system is asked only for a name that it lists with more than one script, and once', () => {
    const several = short.filter((tag) => tags.filter((name) => name.replace(WITH_SCRIPT, '$1-$2') === tag).length > 1);
    expect(several.toSorted()).toEqual(['az-AZ', 'sr-BA', 'sr-ME', 'sr-RS', 'sr-XK', 'uz-UZ', 'zh-HK', 'zh-MO']);
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) {
      expect(
        ask(names, ['zh-TW', 'zh-TW-u-co-pinyin', 'zh-CN', 'pa-PK', 'uz-AF', 'ko-KR', 'zh-Hant-HK']).asked,
      ).toEqual([]);
      expect(ask(names, ['zh-HK', 'zh-HK-u-nu-latn', 'zh-HK', 'zh-TW']).asked).toEqual(['zh-HK']);
      expect(ask(names, [...short, ...short]).asked.toSorted()).toEqual(several.toSorted());
    }
  });

  // Android 13 calls sd-Arab-IN likely and lists only sd-Deva-IN.
  test('a likely name that the device does not list, and no answer of the system', () => {
    for (const names of [
      ['sd', 'sd_Deva', 'sd_Deva_IN'],
      ['sd_Deva_IN', 'sd_Deva', 'sd'],
    ])
      expect(ask(names, ['sd-IN'], ['sd_Arab_IN'])).toMatchObject({
        seen: ['sd-IN'],
        icu: ['sd-Deva-IN'],
      });
    // The first in the alphabet, not in the list.
    for (const names of [
      ['xx_Latn_IN', 'xx_Beng_IN'],
      ['xx_Beng_IN', 'xx_Latn_IN'],
    ])
      expect(ask(names, ['xx-IN'], ['xx_Arab_IN']).icu).toEqual(['xx-Beng-IN']);
    // Without an answer a name keeps its only script, and one with two scripts goes to ICU as it is.
    expect(ask(ANDROID_9, ['zh-TW', 'zh-HK'], ['en_US'])).toMatchObject({
      seen: ['zh-TW', 'zh-HK'],
      icu: ['zh-Hant-TW', 'zh-HK'],
    });
  });

  // Windows names the user's locale with a script for some languages.
  test.each([
    ['sr-Latn-RS', 'sr-RS', 'sr-Cyrl-RS', 'sr-Latn-RS'],
    // Android 9 does not list this one, so it would not reach ICU.
    ['zh-Hans-TW', 'zh-TW', 'zh-Hant-TW', 'zh-Hant-TW'],
    ['uz-Cyrl-UZ', 'uz-UZ', 'uz-Latn-UZ', 'uz-Cyrl-UZ'],
  ])('a user with %s: an app that asks for %s gets %s', (user, asked, wanted, mistaken) => {
    expect(ask(ANDROID_9, [asked], undefined, user)).toMatchObject({ seen: [asked], icu: [wanted] });
    // What ICU gets when a provider answers with the user's locale.
    expect(ask(ANDROID_9, [asked], [user], user).icu).toEqual([mistaken]);
    // Not known to the system: the only script it lists, or the name as it is, and not the user's.
    expect(ask(ANDROID_9, [asked], [], user).icu).toEqual([asked === 'zh-TW' ? wanted : asked]);
  });

  test('a name that is no locale, a repeated name and a variant', () => {
    const names = ['en', '?', 'en', 'en_US', 'ca_ES_valencia', 'zh_CN', 'zh_Hans_CN', 'es_419', 'sl_1994_IT'];
    const { list, icu } = ask(names, ['zh-CN']);
    expect(list).toEqual(['en', 'en-US', 'ca-ES-valencia', 'zh-CN', 'zh-Hans-CN', 'es-419', 'sl-1994-IT']);
    // The device has this one itself, so it is not ours to change.
    expect(icu).toEqual(['zh-CN']);
    expect(ask(['en'], ['fr', 'en-u-nu-arab']).seen).toEqual(['undefined', 'en-u-nu-arab']);
  });
});
