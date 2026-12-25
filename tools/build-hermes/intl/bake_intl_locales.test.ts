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

// PlatformIntlBake.cpp is not built for Windows hosts here: Hermes' own Windows build compiles the same header.
describe.skipIf(process.platform === 'win32')('the locales of Hermes’ Intl backend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-intl-locales-'));
  const program = join(dir, 'check');
  const ask = (names: string[], locales: string[] = []) => {
    const [list, ...answers] = execFileSync(program, {
      input: [names.join(' '), ...locales].join('\n'),
      encoding: 'utf8',
    }).split('\n');
    return { list: list.trim().split(' '), answers: answers.slice(0, locales.length) };
  };

  beforeAll(() => {
    const source = join(import.meta.dirname, 'bake_intl_locales_check.cpp');
    execFileSync('c++', ['-std=c++17', '-Wall', '-Wextra', '-Werror', source, '-o', program]);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // ECMA-402, Internal slots of Service Constructors: "each element with a language subtag and a script subtag and a region
  // subtag must be accompanied by another element consisting of only the same language subtag and region subtag".
  test('a locale with a script is there without it too, whatever the order of the list', () => {
    const wanted = ANDROID_9.map((name) => name.replace('_', '-').replace('_', '-'));
    const short = [
      ...new Set(wanted.filter((tag) => /^\w+-\w{4}-\w+$/.test(tag)).map((tag) => tag.replace(/-\w{4}-/, '-'))),
    ];
    expect(short).toEqual(
      expect.arrayContaining(['zh-CN', 'zh-TW', 'zh-HK', 'sr-RS', 'uz-UZ', 'uz-AF', 'az-AZ', 'pa-PK', 'pa-IN']),
    );
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) {
      const { list } = ask(names);
      expect(list.toSorted()).toEqual([...wanted, ...short].toSorted());
      // The device's own names stay first: no other locale is found later than before.
      expect(list.slice(0, wanted.length)).toEqual(names.map((name) => name.replaceAll('_', '-')));
    }
  });

  test('a language with its region keeps the region, as in Chromium', () => {
    const locales = [
      'zh-CN',
      'zh-TW',
      'zh-HK',
      'zh-MO',
      'zh-SG',
      'sr-RS',
      'sr-BA',
      'sr-ME',
      'uz-UZ',
      'uz-AF',
      'az-AZ',
      'pa-IN',
      'pa-PK',
      'ko-KR',
      'zh-Hant-TW',
      'zh-Hans-HK',
      'sr-Latn-RS',
    ];
    const asked = [...locales, 'zh-CN-u-nu-hanidec', 'zh-TW-u-ca-roc', 'ko-US', 'zh-Hant-US'];
    const chromium = asked.map((tag) => new Intl.NumberFormat(tag).resolvedOptions().locale.replace(/-u-.*/, ''));
    expect(chromium.slice(0, locales.length)).toEqual(locales);
    // Both sr_Cyrl_RS and sr_Latn_RS give sr-RS: it is there once, and the order of the list does not matter.
    for (const names of [ANDROID_9, ANDROID_9.toReversed()]) {
      const { list, answers } = ask(names, asked);
      expect(answers).toEqual(chromium);
      expect(list.filter((tag) => tag === 'sr-RS')).toHaveLength(1);
    }
  });

  test('a name that is no locale, a repeated name and a variant', () => {
    expect(
      ask(['en', '?', 'en', 'en_US', 'ca_ES_valencia', 'zh_CN', 'zh_Hans_CN', 'es_419', 'sl_1994_IT'], ['fr', 'es-419'])
        .list,
    ).toEqual(['en', 'en-US', 'ca-ES-valencia', 'zh-CN', 'zh-Hans-CN', 'es-419', 'sl-1994-IT']);
    expect(ask(['en'], ['fr', 'en-u-nu-arab']).answers).toEqual(['undefined', 'en']);
  });
});
