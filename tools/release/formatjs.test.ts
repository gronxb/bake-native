import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { completeNotices, preparePackages, writePacks } from './formatjs.ts';

/** The start of upstream's notices, and the two texts ours refer to. */
const NOTICES = `<h1>Third-party notices</h1>
    <p>
      FormatJS adapter: MIT; see LICENSE.md. Hermes and JSI supplied separately.
    </p>
<pre>UNICODE LICENSE V3</pre><pre>---- LLVM Exceptions to the Apache 2.0 License ----</pre>`;
let root: string;
let out: string;
function pack(kind: string, locale: string, aliases: string[] = [], extra = {}) {
  const dir = join(root, 'crates', 'intl_' + kind, 'locale-data');
  mkdirSync(dir, { recursive: true });
  const payload =
    kind === 'pluralrules' ? { cardinal: {}, ordinal: {}, ranges: {} } : { data: {}, plurals: {}, number: {} };
  writeFileSync(
    join(dir, locale + '.json'),
    JSON.stringify({ formatVersion: 1, locale, aliases, ...payload, ...extra }),
  );
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'formatjs-release-'));
  out = join(root, 'packages');
  for (const kind of ['pluralrules', 'listformat', 'displaynames', 'numberformat', 'relativetimeformat']) {
    pack(kind, 'en', ['en-US']);
    pack(kind, 'ko', ['ko-KR']);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('the four flat packages share an index of exact compressed bytes and upstream objects', () => {
  for (const name of [
    'LICENSE.md',
    'THIRD_PARTY_NOTICES.html',
    'sdk-android.tar.gz',
    'sdk-apple.tar.gz',
    'sdk-windows.tar.gz',
  ]) {
    writeFileSync(join(root, name), name === 'THIRD_PARTY_NOTICES.html' ? NOTICES : name);
  }
  const nested = { number: { data: { symbols: ['.', ','] } }, plurals: { cardinal: {} } };
  pack('relativetimeformat', 'ko', ['ko-KR'], nested);
  pack('pluralrules', 'jv', [], { cardinal: { one: 'n = 1' } });
  pack('pluralrules', 'jw');
  pack('pluralrules', 'sh');
  pack('listformat', 'en-US');
  preparePackages(root, root, out);
  const read = (part: string, file: string) => readFileSync(join(out, part, file));
  const bytes = read('data', 'index.json');
  const index = JSON.parse(bytes.toString());
  expect(index).toMatchObject({ schema: 1, version: '2.3.3' });
  expect(Object.keys(index.sdk).sort()).toEqual(['android', 'apple', 'windows']);
  for (const part of ['data', 'android', 'apple', 'windows']) {
    expect(read(part, 'index.json')).toEqual(bytes);
    expect(JSON.parse(read(part, 'package.json').toString())).toMatchObject({
      name: '@bake-native/formatjs-' + part,
      version: '2.3.3-bake.1',
    });
    expect(read(part, 'LICENSE.md').toString()).toBe('LICENSE.md');
    expect(read(part, 'THIRD_PARTY_NOTICES.html').toString()).toBe(completeNotices(NOTICES, part as 'data'));
    if (part !== 'data') {
      const file = 'sdk-' + part + '.tar.gz';
      expect(read(part, file).toString()).toBe(file);
      expect(index.sdk[part]).toEqual({ file, sha256: createHash('sha256').update(read(part, file)).digest('hex') });
      expect(readdirSync(join(out, part))).toHaveLength(5);
    }
  }
  const { ListFormat, PluralRules, RelativeTimeFormat } = index.packs;
  expect(ListFormat['en-US'].file).toBe('data-en-US.json.gz');
  expect(PluralRules['en-US']).toEqual(PluralRules.en);
  expect(RelativeTimeFormat['ko-KR']).toEqual(PluralRules.ko);
  const data = read('data', 'data-ko.json.gz');
  expect(PluralRules.ko.sha256).toBe(createHash('sha256').update(data).digest('hex'));
  expect(JSON.parse(gunzipSync(data).toString()).RelativeTimeFormat).toMatchObject(nested);
  const decode = (tag: string) => JSON.parse(gunzipSync(read('data', PluralRules[tag].file)).toString());
  expect(decode('jv').PluralRules.cardinal).toEqual({ one: 'n = 1' });
  expect(decode('sr-Latn').PluralRules.locale).toBe('sr-Latn');
  expect(
    readdirSync(join(out, 'data'))
      .filter((file) => file.endsWith('.gz'))
      .sort(),
  ).toEqual(['data-en-US.json.gz', 'data-en.json.gz', 'data-jv.json.gz', 'data-ko.json.gz', 'data-sr-Latn.json.gz']);
});

test('rejects invalid CLDR metadata and ambiguous index entries', () => {
  mkdirSync(out);
  pack('pluralrules', 'zh', [], { formatVersion: 2 });
  expect(() => writePacks(root, out)).toThrow('zh.json');
  pack('pluralrules', 'zh', [], { cardinal: null });
  expect(() => writePacks(root, out)).toThrow('Missing PluralRules.cardinal in zh.json');
  pack('pluralrules', 'zh', ['zh-TW']);
  pack('pluralrules', 'zh-Hant', ['zh-TW']);
  expect(() => writePacks(root, out)).toThrow('Conflicting PluralRules alias zh-TW');
});

test('every package names the licences of what it carries, not only MIT', () => {
  for (const file of ['LICENSE.md', 'sdk-android.tar.gz', 'sdk-apple.tar.gz', 'sdk-windows.tar.gz'])
    writeFileSync(join(root, file), file);
  writeFileSync(join(root, 'THIRD_PARTY_NOTICES.html'), NOTICES);
  preparePackages(root, root, out);
  const license = (part: string) => JSON.parse(readFileSync(join(out, part, 'package.json'), 'utf8')).license;
  expect(license('data')).toBe('MIT AND Unicode-3.0');
  expect(license('apple')).toBe('MIT AND Unicode-3.0 AND Apache-2.0 AND Zlib');
  expect(license('windows')).toBe('MIT AND Unicode-3.0 AND Apache-2.0 AND Zlib');
  // The NDK's libc++ is inside the Android archives.
  expect(license('android')).toBe('MIT AND Unicode-3.0 AND Apache-2.0 AND Zlib AND Apache-2.0 WITH LLVM-exception');
});

test('the notices say that the language data falls under the Unicode licence', () => {
  const note = 'Unicode CLDR language data (the locale files): Unicode License V3';
  for (const part of ['data', 'android', 'apple', 'windows'] as const) {
    const html = completeNotices(NOTICES, part);
    expect(html).toContain(note);
    expect(html).toContain('FormatJS adapter: MIT; see LICENSE.md.');
    expect(html.includes('LLVM libc++')).toBe(part === 'android');
  }
});

test('notices that lack the anchor or a licence text they refer to stop the release', () => {
  expect(() => completeNotices(NOTICES.replace('FormatJS adapter', 'Adapter'), 'data')).toThrow('FormatJS adapter');
  expect(() => completeNotices(NOTICES.replace('UNICODE LICENSE V3', ''), 'data')).toThrow('UNICODE LICENSE V3');
  expect(() => completeNotices(NOTICES.replace('LLVM Exceptions', ''), 'android')).toThrow('LLVM Exceptions');
  expect(completeNotices(NOTICES.replace('LLVM Exceptions', ''), 'apple')).toContain('CLDR');
});
