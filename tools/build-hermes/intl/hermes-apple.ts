#!/usr/bin/env node
// node tools/build-hermes/intl/hermes-apple.ts [--restore] <hermes source>
//
// Gives Hermes' own Apple Intl backend the names of locales without their script (#1137), as on Android and Windows:
// one include and one call in getAvailableLocales() of the pinned checkout's PlatformIntlApple.mm, and
// bake_intl_locales.h beside it. Foundation finds the script of such a name itself, so nothing else changes.
// Idempotent. Stops when Hermes has changed one of the two places, or has it more than once.
//
// --restore takes the edit out again. Several worktrees may share the checkout, so it has the edit only while the plugin
// builds the VMs. Other local changes of the file stay.
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INCLUDE = '#include "bake_intl_locales.h"\n';
const CALL = '    bake_intl::addNamesWithoutScript(*vec);\n';
const AFTER_INCLUDE = '#include "hermes/Platform/Intl/PlatformIntl.h"\n';
const BEFORE_CALL = '    return vec;\n  }();\n  return *availableLocales;\n';

/** `source` of PlatformIntlApple.mm without the include and the call. */
export function withoutLocaleNames(source: string): string {
  return source.replaceAll(INCLUDE, '').replaceAll(CALL, '');
}

/** `source` of PlatformIntlApple.mm with the include and the call. The same text when it has both. */
export function withLocaleNames(source: string): string {
  const plain = withoutLocaleNames(source);
  for (const place of [AFTER_INCLUDE, BEFORE_CALL]) {
    const found = plain.split(place).length - 1;
    if (found !== 1) throw new Error(`found ${found} times, not once: ${JSON.stringify(place)}`);
  }
  const result = plain.replace(AFTER_INCLUDE, AFTER_INCLUDE + INCLUDE).replace(BEFORE_CALL, CALL + BEFORE_CALL);
  if (source !== plain && source !== result)
    throw new Error('it has only a part of the edit, or has it in another place');
  return result;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const restore = args[0] === '--restore';
  if (restore) args.shift();
  if (args.length !== 1 || args[0].startsWith('--')) {
    console.error('usage: hermes-apple.ts [--restore] <hermes source>');
    process.exit(2);
  }
  const dir = join(args[0], 'lib/Platform/Intl');
  const file = join(dir, 'PlatformIntlApple.mm');
  const header = join(import.meta.dirname, 'bake_intl_locales.h');
  const copy = join(dir, 'bake_intl_locales.h');
  if (restore) {
    rmSync(copy, { force: true });
    // A new checkout has no files yet.
    const source = existsSync(file) ? readFileSync(file, 'utf8') : '';
    // The file gets a new time, so that the next build does not take the object with the edit.
    if (withoutLocaleNames(source) !== source) writeFileSync(file, withoutLocaleNames(source));
    process.exit(0);
  }
  try {
    const source = readFileSync(file, 'utf8');
    const result = withLocaleNames(source);
    // An untouched file keeps its time, so that CMake builds nothing again.
    if (!existsSync(copy) || readFileSync(copy, 'utf8') !== readFileSync(header, 'utf8')) copyFileSync(header, copy);
    if (result !== source) writeFileSync(file, result);
  } catch (error) {
    console.error(`hermes-apple.ts: ${file}: ${(error as Error).message}. Hermes may have changed; update this edit`);
    process.exit(1);
  }
  console.log(`==> ${file}: locales without their script`);
}
