import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { withLocaleNames } from './hermes-apple.ts';

// The two places in PlatformIntlApple.mm of the pinned Hermes, with the code around them.
const APPLE = `#include "hermes/Platform/Intl/BCP47Parser.h"
#include "hermes/Platform/Intl/PlatformIntl.h"

#import <Foundation/Foundation.h>

const std::vector<std::u16string> &getAvailableLocales() {
  static const std::vector<std::u16string> *availableLocales = [] {
    auto *vec = new std::vector<std::u16string>();
    for (id str in availableLocales) {
      if (auto parsed = ParsedLocaleIdentifier::parse(u16str))
        vec->push_back(parsed->canonicalize());
    }
    return vec;
  }();
  return *availableLocales;
}
`;
const include = '#include "hermes/Platform/Intl/PlatformIntl.h"\n';
const end = '    return vec;\n  }();\n  return *availableLocales;\n';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bake-hermes-apple-'));
  mkdirSync(join(dir, 'lib/Platform/Intl'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const script = join(import.meta.dirname, 'hermes-apple.ts');
const file = (name: string) => join(dir, 'lib/Platform/Intl', name);

test('adds one include and one call, and nothing else', () => {
  const lines = withLocaleNames(APPLE).split('\n');
  const added = ['#include "bake_intl_locales.h"', '    bake_intl::addNamesWithoutScript(*vec);'];
  expect(lines.filter((line) => added.includes(line))).toEqual(added);
  expect(lines.filter((line) => !added.includes(line)).join('\n')).toBe(APPLE);
  expect(lines[lines.indexOf(added[1]) + 1]).toBe('    return vec;');
});

test('a second run changes nothing', () => {
  const once = withLocaleNames(APPLE);
  expect(withLocaleNames(once)).toBe(once);
});

test.each([
  ['no include', APPLE.replace(include, ''), 'found 0 times'],
  ['the include twice', include + APPLE, 'found 2 times'],
  ['no end of the list', APPLE.replace('return vec;', 'return list;'), 'found 0 times'],
  ['two such lists', APPLE + end, 'found 2 times'],
  ['only the include of the edit', withLocaleNames(APPLE).replace(/.*addNamesWithoutScript.*\n/, ''), 'only a part'],
  ['the call twice', withLocaleNames(APPLE).replace(/.*addNamesWithoutScript.*\n/, '$&$&'), 'only a part'],
])('stops at %s', (_, source, message) => {
  expect(() => withLocaleNames(source)).toThrow(message);
});

test('the build gets the header of the other hosts, and an edited checkout keeps its times', () => {
  writeFileSync(file('PlatformIntlApple.mm'), APPLE);
  execFileSync(process.execPath, [script, dir]);
  expect(readFileSync(file('PlatformIntlApple.mm'), 'utf8')).toBe(withLocaleNames(APPLE));
  expect(readFileSync(file('bake_intl_locales.h'), 'utf8')).toBe(
    readFileSync(join(import.meta.dirname, 'bake_intl_locales.h'), 'utf8'),
  );
  const times = () => ['PlatformIntlApple.mm', 'bake_intl_locales.h'].map((name) => statSync(file(name)).mtimeMs);
  const before = times();
  execFileSync(process.execPath, [script, dir]);
  expect(times()).toEqual(before);
});

test('the build stops, and the checkout stays as it was, when Hermes has changed', () => {
  const changed = APPLE.replace(include, '');
  writeFileSync(file('PlatformIntlApple.mm'), changed);
  const run = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('Hermes may have changed');
  expect(readFileSync(file('PlatformIntlApple.mm'), 'utf8')).toBe(changed);
});
