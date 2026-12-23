// Run from formatjs-build.sh on the release runner. Only this step touches the
// complete CLDR output. Consumers pick individual objects from the shared index.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const version = '2.3.3';
const platforms = ['android', 'apple', 'windows'] as const;
type Part = (typeof platforms)[number] | 'data';
// What the packages carry (SPDX). MIT: FormatJS and most crates. Unicode-3.0: ICU4X and the CLDR
// language data. The libraries add crates with one licence only: ciborium (Apache-2.0), foldhash (Zlib).
const LIBRARY = 'MIT AND Unicode-3.0 AND Apache-2.0 AND Zlib';
const licenses: Record<Part, string> = {
  data: 'MIT AND Unicode-3.0',
  // The NDK's libc++ is inside the Android archives.
  android: LIBRARY + ' AND Apache-2.0 WITH LLVM-exception',
  apple: LIBRARY,
  windows: LIBRARY,
};
const fields = {
  PluralRules: ['cardinal', 'ordinal', 'ranges'],
  ListFormat: ['data'],
  DisplayNames: ['data'],
  NumberFormat: ['data', 'plurals'],
  RelativeTimeFormat: ['data', 'number', 'plurals'],
};
type Kind = keyof typeof fields;
const kinds = Object.keys(fields) as Kind[];
type Pack = { formatVersion: number; locale: string; aliases: string[]; [field: string]: unknown };
type Asset = { file: string; sha256: string };
const asset = (file: string, content: Buffer): Asset => ({
  file,
  sha256: createHash('sha256').update(content).digest('hex'),
});

function canonical(tag: string) {
  assert.equal(typeof tag, 'string');
  return Intl.getCanonicalLocales(tag)[0]!;
}

export function writePacks(bin: string, out: string) {
  const groups = new Map<string, Partial<Record<Kind, Pack>>>();
  const index = {} as Record<Kind, Record<string, Asset>>;
  for (const kind of kinds) {
    index[kind] = {};
    const dir = join(bin, 'crates', 'intl_' + kind.toLowerCase(), 'locale-data');
    for (const file of readdirSync(dir).sort()) {
      if (!file.endsWith('.json')) continue;
      const pack: Pack = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      assert.equal(pack.formatVersion, 1, file);
      assert(Array.isArray(pack.aliases), file);
      for (const field of fields[kind]) {
        const value = pack[field];
        assert(value && typeof value === 'object', `Missing ${kind}.${field} in ${file}`);
      }
      const locale = canonical(pack.locale);
      assert.equal(canonical(file.slice(0, -5)), locale, file);
      const group = groups.get(locale) ?? {};
      // CLDR's plural export includes both legacy and canonical spellings
      // (e.g. jw / jv). Prefer the canonical source irrespective of file order.
      if (!group[kind] || pack.locale === locale) group[kind] = pack;
      groups.set(locale, group);
    }
    assert(groups.get('en')?.[kind] && groups.get('ko')?.[kind], `Missing ${kind} export`);
  }
  for (const locale of [...groups.keys()].sort()) {
    const group = groups.get(locale)!;
    const file = `data-${locale}.json.gz`;
    for (const pack of Object.values(group)) pack.locale = locale;
    const bytes = gzipSync(JSON.stringify(group), { level: 9 });
    writeFileSync(join(out, file), bytes);
    const entry = asset(file, bytes);
    for (const kind of kinds) {
      const pack = group[kind];
      if (!pack) continue;
      index[kind][locale] = entry;
      for (const alias of pack.aliases) {
        const tag = canonical(alias);
        if (groups.get(tag)?.[kind]) continue;
        const previous = index[kind][tag];
        assert(!previous || previous.file === file, `Conflicting ${kind} alias ${tag}`);
        index[kind][tag] = entry;
      }
    }
  }
  return index;
}

/** Upstream's notices with the parts they do not mention. Each line names a licence text that must be in the file. */
export function completeNotices(html: string, part: Part) {
  const anchor = 'FormatJS adapter: MIT; see LICENSE.md.';
  assert.equal(html.split(anchor).length, 2, `The notices do not have one line "${anchor}"`);
  const add = [
    ['UNICODE LICENSE V3', 'Unicode CLDR language data (the locale files): Unicode License V3, printed below.'],
  ];
  if (part === 'android') {
    add.push([
      'LLVM Exceptions to the Apache 2.0 License',
      'LLVM libc++ (Android NDK): Apache License 2.0 with LLVM Exceptions, printed below.',
    ]);
  }
  for (const [text] of add) assert(html.includes(text), `The notices lack the text "${text}"`);
  return html.replace(anchor, [anchor, ...add.map(([, line]) => line)].join('\n      '));
}

export function preparePackages(bin: string, sdk: string, out: string) {
  mkdirSync(out);
  const parts: Part[] = [...platforms, 'data'];
  const notices = readFileSync(join(sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8');
  for (const part of parts) {
    const dir = join(out, part);
    mkdirSync(dir);
    copyFileSync(join(sdk, 'LICENSE.md'), join(dir, 'LICENSE.md'));
    writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.html'), completeNotices(notices, part));
    const manifest = {
      name: '@bake-native/formatjs-' + part,
      version: version + '-bake.1',
      description: `FormatJS Hermes Intl ${part} assets for BakeNative`,
      license: licenses[part],
      repository: { type: 'git', url: 'git+https://github.com/gronxb/bake-native.git' },
    };
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  }
  function platform(part: (typeof platforms)[number]) {
    const file = `sdk-${part}.tar.gz`;
    const bytes = readFileSync(join(sdk, file));
    writeFileSync(join(out, part, file), bytes);
    return asset(file, bytes);
  }
  const index = {
    schema: 1,
    version,
    sdk: Object.fromEntries(platforms.map((part) => [part, platform(part)])),
    packs: writePacks(bin, join(out, 'data')),
  };
  const content = JSON.stringify(index) + '\n';
  for (const part of parts) writeFileSync(join(out, part, 'index.json'), content);
}

if (import.meta.filename === process.argv[1]) {
  const [, , first, second, third] = process.argv;
  // notices <part> <file>: the copy inside an SDK archive, which apps ship.
  if (first === 'notices') writeFileSync(third, completeNotices(readFileSync(third, 'utf8'), second as Part));
  else preparePackages(first, second, third);
}
